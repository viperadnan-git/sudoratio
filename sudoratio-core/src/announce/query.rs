//! Build the announce query string by substituting placeholders in the active profile's
//! `query` template (`{infohash}`, `{peerid}`, `{port}`, `{uploaded}`, `{downloaded}`, `{left}`,
//! `{numwant}`, `{event}`, `{key}`, `{trackerid}`, `{ip}`, `{ipv6}`).

use std::net::IpAddr;
use std::sync::OnceLock;

use regex::Regex;

use crate::error::SudoratioError;
use crate::profile::codec::url_encode;
use crate::profile::{ClientProfileSpec, PeerId};
use crate::torrent::{AnnounceEvent, AnnounceRequestParams};

/// Inputs to [`build_announce_query`]. Grouping these into one struct keeps the function
/// signature small and gives callers a clear shape to pass through tracing / serialization layers.
pub struct AnnounceQueryInput<'a> {
    pub client: &'a ClientProfileSpec,
    pub info_hash: &'a [u8; 20],
    pub peer_id: &'a PeerId,
    pub tracker_key: Option<&'a str>,
    /// What this tracker sent as `tracker id`, if anything.
    pub tracker_id: Option<&'a [u8]>,
    pub params: AnnounceRequestParams,
    pub public_ip: Option<std::net::IpAddr>,
}

fn re_amp_dupes() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"&{2,}").expect("AMP_DUPES"))
}

/// Match `&*<word>={placeholder}` for the placeholders that can go unfilled.
fn re_unfilled_q() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(r"(?-u)&*[A-Za-z0-9_]+=\{(?:ip|ipv6|event|trackerid)\}")
            .expect("UNFILLED_Q_PTRN")
    })
}

/// Match `{...}` placeholders (no nested `}` allowed inside).
fn re_placeholder() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"\{[^}]*\}").expect("PLACEHOLDER_PTRN"))
}

pub fn join_announce_url(base: &str, query: &str) -> String {
    if query.is_empty() {
        return base.to_string();
    }
    let base = base.trim_end_matches('?');
    if base.contains('?') {
        format!("{}&{}", base, query)
    } else {
        format!("{}?{}", base, query)
    }
}

/// Build the `…?…&…` query suffix (no leading `?`).
pub fn build_announce_query(input: &AnnounceQueryInput<'_>) -> Result<String, SudoratioError> {
    let client = input.client;
    let info_hash = input.info_hash;
    let peer_id = input.peer_id;
    let tracker_key = input.tracker_key;
    let params = &input.params;
    let public_ip = input.public_ip;
    let event = params.event;
    let ih_enc = url_encode(info_hash, &client.url_encoding);
    let peer_enc = url_encode(peer_id, &client.url_encoding);
    let numwant = match event {
        AnnounceEvent::Stopped => client.numwant_on_stop,
        _ if params.left == 0 => client.numwant_seeding,
        _ => client.numwant,
    };

    // Collapse runs of `&` (e.g. `&&foo` → `&foo`) before substitution.
    let mut q = re_amp_dupes().replace_all(&client.query, "&").into_owned();

    // Substitution order: infohash, stats, port, numwant, peerid, ip, event, key, tracker ID.
    q = q.replace("{infohash}", &ih_enc);
    q = q.replace("{uploaded}", &params.uploaded.to_string());
    q = q.replace("{downloaded}", &params.downloaded.to_string());
    q = q.replace("{left}", &params.left.to_string());
    q = q.replace("{port}", &params.port.to_string());
    q = q.replace("{numwant}", &numwant.to_string());
    q = q.replace("{peerid}", &peer_enc);

    match public_ip {
        Some(IpAddr::V4(a)) if q.contains("{ip}") => {
            q = q.replace("{ip}", &a.to_string());
        }
        Some(IpAddr::V6(a)) if q.contains("{ipv6}") => {
            let enc = url_encode(a.to_string().as_bytes(), &client.url_encoding);
            q = q.replace("{ipv6}", &enc);
        }
        _ => {}
    }
    match event {
        AnnounceEvent::None => {}
        AnnounceEvent::Started => {
            q = q.replace("{event}", "started");
        }
        AnnounceEvent::Stopped => {
            q = q.replace("{event}", "stopped");
        }
        AnnounceEvent::Completed => {
            q = q.replace("{event}", "completed");
        }
    }

    if q.contains("{key}") {
        let Some(k) = tracker_key else {
            return Err(SudoratioError::PlaceholderBuild(
                "`query` uses {key}, but `key` is missing".into(),
            ));
        };
        q = q.replace("{key}", &url_encode(k.as_bytes(), &client.url_encoding));
    }

    if let Some(id) = input.tracker_id {
        q = q.replace("{trackerid}", &url_encode(id, &client.url_encoding));
    }
    q = re_unfilled_q().replace_all(&q, "").into_owned();

    // Strip kv-pairs whose values weren't substituted (e.g. `event={event}` for None) leaves
    // adjacent `&&` runs and possibly a leading/trailing `&`. Re-collapse and trim.
    q = re_amp_dupes().replace_all(&q, "&").into_owned();
    while q.starts_with('&') {
        q.remove(0);
    }
    while q.ends_with('&') {
        q.pop();
    }

    if let Some(m) = re_placeholder().find(&q) {
        return Err(SudoratioError::PlaceholderBuild(format!(
            "`query` has an unknown placeholder: {}",
            m.as_str()
        )));
    }
    Ok(q)
}

#[cfg(test)]
mod tests {
    use std::net::IpAddr;

    use super::*;
    use crate::profile::{Case, PeerIdRandom, PeerIdSpec, Renew, Scrape, UrlEncoding};

    fn client_with_query(query: &str) -> ClientProfileSpec {
        ClientProfileSpec {
            id: "test@1".into(),
            name: "Test".into(),
            version: "1".into(),
            query: query.into(),
            numwant: 10,
            numwant_seeding: 20,
            numwant_on_stop: 50,
            headers: Vec::new(),
            peer_id: PeerIdSpec {
                prefix: b"-UT1000-".into(),
                random: PeerIdRandom::Alphanumeric,
                renew: Renew::Never,
                shared: false,
            },
            key: None,
            url_encoding: UrlEncoding {
                unreserved: "-:".into(),
                hex: Case::Lower,
            },
            scrape: Scrape::Never,
            handshake_reserved: [0; 8],
        }
    }

    fn run_query(query: &str, left: u64, event: AnnounceEvent, ip: Option<IpAddr>) -> String {
        build_announce_query(&AnnounceQueryInput {
            client: &client_with_query(query),
            info_hash: &[0u8; 20],
            peer_id: b"-UT1000-abcdefghijkl",
            tracker_key: None,
            tracker_id: None,
            params: AnnounceRequestParams {
                port: 1,
                uploaded: 0,
                downloaded: 0,
                left,
                event,
            },
            public_ip: ip,
        })
        .unwrap()
    }

    #[test]
    fn parameters_without_a_value_are_left_out() {
        use AnnounceEvent::{None as Regular, Started};
        let (v4, v6) = (Some("203.0.113.7"), Some("2001:db8::1"));
        for (query, event, ip, want) in [
            (
                "&&port={port}&&&left={left}&&",
                Started,
                None,
                "port=1&left=0",
            ),
            ("a={ip}&b={ipv6}&event={event}", Regular, None, ""),
            ("a={ip}&b={ipv6}", Started, v4, "a=203.0.113.7"),
            ("a={ip}&b={ipv6}", Started, v6, "b=2001:db8::1"),
        ] {
            let ip = ip.map(|ip: &str| ip.parse().unwrap());
            assert_eq!(run_query(query, 0, event, ip), want);
        }
    }

    #[test]
    fn numwant_depends_on_what_the_torrent_does() {
        use AnnounceEvent::{Started, Stopped};
        for (left, event, want) in [(1, Started, 10), (0, Started, 20), (0, Stopped, 50)] {
            let query = run_query("numwant={numwant}", left, event, None);
            assert_eq!(query, format!("numwant={want}"));
        }
    }
}

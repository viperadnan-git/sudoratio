//! Scrape requests: timed and grouped as Transmission does (`announcer.cc`), or once per launch.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use rand::RngExt;
use serde_bencode::value::Value as BValue;

use super::headers::build_request_headers;
use super::query::join_announce_url;
use super::request::{request_error, send_announce_get};
use super::response::{as_int, dict_get, parse_tracker_dict};
use super::unix_millis_now;
use crate::error::SudoratioError;
use crate::preset::PresetPolicy;
use crate::profile::codec::url_encode;
use crate::profile::{ClientProfileSpec, Scrape};
use crate::state::Engine;
use crate::torrent::TorrentId;

/// Due scrapes are sent on multiples of this, so that several torrents can share a request.
pub(crate) const TICK: Duration = Duration::from_secs(10);
const INTERVAL_SECS: u64 = 30 * 60;
const TIMEOUT: Duration = Duration::from_secs(30);
/// shortcut: Transmission lowers this when a tracker says the URL is too long; add that if a
/// tracker refuses 60.
const MAX_HASHES: usize = 60;

/// When a torrent is scraped next. All times are Unix seconds.
#[derive(Debug, Clone, Default)]
pub(crate) struct ScrapeTimer {
    due: Option<u64>,
    last: Option<u64>,
    /// What the tracker asked for, if it did.
    min_interval: u64,
    fails: u32,
}

impl ScrapeTimer {
    /// `has_counts`: the response had everything that a scrape would tell.
    pub(crate) fn after_announce(&mut self, now: u64, has_counts: bool) {
        self.fails = 0;
        if has_counts {
            self.done(now);
        } else if self.last.is_none_or(|last| last + self.interval() <= now) {
            self.due = Some(now);
        }
    }

    fn interval(&self) -> u64 {
        self.min_interval.max(INTERVAL_SECS)
    }

    fn done(&mut self, now: u64) {
        self.fails = 0;
        self.last = Some(now);
        self.due = Some(now + self.interval());
    }

    fn failed(&mut self, now: u64) {
        self.fails = self.fails.saturating_add(1);
        let minutes = match self.fails {
            1 => {
                self.due = Some(now + 20);
                return;
            }
            2 => 5,
            3 => 15,
            4 => 30,
            5 => 60,
            _ => 120,
        };
        self.due = Some(now + minutes * 60 + rand::rng().random_range(0..60));
    }

    fn take_due(&mut self, now: u64) -> bool {
        self.due.take_if(|due| *due <= now).is_some()
    }
}

fn unix_secs_now() -> u64 {
    unix_millis_now() / 1000
}

/// Time until the next multiple of [`TICK`].
pub(crate) fn until_next_tick() -> Duration {
    let tick = TICK.as_millis() as u64;
    Duration::from_millis(tick - unix_millis_now() % tick)
}

/// BEP 48: only a URL whose last path part starts with `announce` has a scrape URL.
fn scrape_url(announce_url: &str) -> Option<String> {
    let (base, last) = announce_url.rsplit_once('/')?;
    Some(format!("{base}/scrape{}", last.strip_prefix("announce")?))
}

#[derive(Debug, Default, PartialEq)]
struct ScrapeResponse {
    min_interval: u64,
    /// Seeders and leechers.
    counts: HashMap<TorrentId, (Option<u32>, Option<u32>)>,
}

fn parse_scrape(body: &[u8]) -> Result<ScrapeResponse, SudoratioError> {
    let top = parse_tracker_dict(body)?;
    let int = |dict: &HashMap<Vec<u8>, BValue>, key: &str| {
        let n = dict_get(dict, key).and_then(as_int)?;
        u32::try_from(n).ok()
    };
    let mut out = ScrapeResponse::default();
    if let Some(BValue::Dict(flags)) = dict_get(&top, "flags") {
        out.min_interval = int(flags, "min_request_interval").unwrap_or(0).into();
    }
    if let Some(BValue::Dict(files)) = dict_get(&top, "files") {
        for (hash, row) in files {
            if let (Ok(hash), BValue::Dict(row)) = (hash.as_slice().try_into(), row) {
                let counts = (int(row, "complete"), int(row, "incomplete"));
                out.counts.insert(TorrentId(hash), counts);
            }
        }
    }
    Ok(out)
}

impl Engine {
    /// Send every scrape that is due, without waiting for the answers.
    pub(crate) fn send_due_scrapes(self: &Arc<Self>) {
        let now = unix_secs_now();
        let mut groups: HashMap<_, (_, _, Vec<(TorrentId, u32)>)> = HashMap::new();
        for e in self.torrents.iter() {
            let (client, session) = {
                let mut s = e.state.lock();
                let timed = s.client.as_ref();
                let timed = timed.is_some_and(|c| c.scrape == Scrape::Transmission);
                if !timed || !s.state.is_active() || !s.scrape.take_due(now) {
                    continue;
                }
                (s.client.clone(), s.session)
            };
            let url = e.current_tracker().as_deref().and_then(scrape_url);
            let (Some(url), Some(client)) = (url, client) else {
                continue;
            };
            let policy = e.policy_snapshot();
            let group = (url, Arc::as_ptr(&client), policy.proxy.clone());
            let (_, _, ids) = groups.entry(group).or_insert((client, policy, Vec::new()));
            ids.push((*e.key(), session));
        }
        for ((url, _, _), (client, policy, ids)) in groups {
            for ids in ids.chunks(MAX_HASHES) {
                let (engine, url, ids) = (self.clone(), url.clone(), ids.to_vec());
                let (client, policy) = (client.clone(), policy.clone());
                tokio::spawn(async move {
                    let _permit = match &engine.announce_concurrency {
                        Some(sem) => sem.acquire().await.ok(),
                        None => None,
                    };
                    engine.scrape(&url, &client, &policy, &ids).await
                });
            }
        }
    }

    /// Scrapes a torrent that this client has not scraped yet. Waits a second at most, so a
    /// slow tracker can't hold up the announce, whose permit covers this too.
    pub(super) async fn scrape_on_load(
        &self,
        id: TorrentId,
        announce_url: &str,
        client: &ClientProfileSpec,
        session: u32,
    ) {
        let Some(policy) = self.torrents.get(&id).and_then(|e| {
            let first = e.with_state(|s| s.scrape.last.replace(unix_secs_now()).is_none());
            first.then(|| e.policy_snapshot())
        }) else {
            return;
        };
        let Some(url) = scrape_url(announce_url) else {
            return;
        };
        let ids = [(id, session)];
        let scrape = self.scrape(&url, client, &policy, &ids);
        let _ = tokio::time::timeout(Duration::from_secs(1), scrape).await;
    }

    async fn scrape(
        &self,
        url: &str,
        client: &ClientProfileSpec,
        policy: &PresetPolicy,
        ids: &[(TorrentId, u32)],
    ) {
        let result = self.fetch_scrape(url, client, policy, ids).await;
        if let Err(error) = &result {
            tracing::debug!(%error, torrents = ids.len(), "scrape failed");
        }
        let now = unix_secs_now();
        for (id, session) in ids {
            let Some(e) = self.torrents.get(id) else {
                continue;
            };
            let counts = e.with_state(|s| match &result {
                _ if !s.same_identity(*session, client) => None,
                Ok(response) => {
                    s.scrape.min_interval = response.min_interval;
                    s.scrape.done(now);
                    let (seeders, leechers) = response.counts.get(id).copied().unwrap_or_default();
                    s.last_seeders = seeders.or(s.last_seeders);
                    if leechers.is_some() {
                        s.last_leechers = leechers;
                        s.note_leechers(leechers);
                    }
                    Some((s.last_seeders.unwrap_or(0), s.last_leechers.unwrap_or(0)))
                }
                Err(_) => {
                    s.scrape.failed(now);
                    None
                }
            });
            drop(e);
            if let Some((seeders, leechers)) = counts {
                self.bandwidth.on_swarm_counts(
                    *id,
                    seeders.into(),
                    leechers.into(),
                    &self.torrents,
                );
            }
        }
    }

    async fn fetch_scrape(
        &self,
        url: &str,
        client: &ClientProfileSpec,
        policy: &PresetPolicy,
        ids: &[(TorrentId, u32)],
    ) -> Result<ScrapeResponse, SudoratioError> {
        let hashes: Vec<String> = ids
            .iter()
            .map(|(id, _)| format!("info_hash={}", url_encode(&id.0, &client.url_encoding)))
            .collect();
        let url = join_announce_url(url, &hashes.join("&"));
        let headers = build_request_headers(client);
        let redirects = self.config.load().http_tracker.redirect_limit();
        let resp =
            send_announce_get(&*self.route(policy)?, &url, &headers, TIMEOUT, redirects).await?;
        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            return Err(SudoratioError::AnnounceHttp(format!("HTTP {status}")));
        }
        let body = resp.bytes().await.map_err(|e| request_error(&e))?;
        parse_scrape(&body)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrape_url_follows_the_convention() {
        for (announce, scrape) in [
            ("http://t/announce", Some("http://t/scrape")),
            ("http://t/x/announce?key=1", Some("http://t/x/scrape?key=1")),
            ("http://t/announce.php", Some("http://t/scrape.php")),
            ("http://t/a", None),
            ("http://t/announce/x", None),
        ] {
            assert_eq!(scrape_url(announce).as_deref(), scrape);
        }
    }

    #[test]
    fn timing_follows_transmission() {
        let mut t = ScrapeTimer::default();
        assert!(!t.take_due(1000));
        // Only an announce without the counts is followed by a scrape, and only every 30 minutes.
        t.after_announce(1000, false);
        assert!(t.take_due(1000) && !t.take_due(1000));
        t.done(1005);
        t.after_announce(1100, false);
        assert!(!t.take_due(2804) && t.take_due(2805));
        t.after_announce(3000, true);
        assert!(!t.take_due(4799) && t.take_due(4800));

        t.failed(5000);
        assert!(!t.take_due(5019) && t.take_due(5020));
        t.failed(6000);
        assert!(!t.take_due(6299) && t.take_due(6360));
    }

    #[test]
    fn responses_are_parsed() {
        let mut body = b"d5:filesd20:".to_vec();
        body.extend([1; 20]);
        body.extend(b"d8:completei3e10:downloadedi9e10:incompletei4eee");
        body.extend(b"5:flagsd20:min_request_intervali3600eee");
        let got = parse_scrape(&body).unwrap();
        assert_eq!(got.min_interval, 3600);
        assert_eq!(got.counts[&TorrentId([1; 20])], (Some(3), Some(4)));
        assert!(parse_scrape(b"d14:failure reason2:noe").is_err());
        assert!(parse_scrape(b"<html>").is_err());
    }
}

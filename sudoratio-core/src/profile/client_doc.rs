//! Client files. Each `[version."x"]` table is one version, which can inherit from another and
//! then holds only what differs. Tables merge and everything else is replaced.

use std::collections::BTreeMap;

use reqwest::header::{HeaderName, HeaderValue};
use serde::Deserialize;

use super::peer_id::{generate_peer_id, PEER_ID_LEN};
use super::schema::{
    Case, ClientProfileSpec, KeyRandom, KeySpec, PeerIdRandom, PeerIdSpec, Renew, Scrape,
    UrlEncoding,
};
use crate::announce::headers::HEADER_PLACEHOLDERS;
use crate::announce::query::{build_announce_query, AnnounceQueryInput};
use crate::error::SudoratioError;
use crate::torrent::{AnnounceEvent, AnnounceRequestParams};
use crate::wire::handshake::DEFAULT_RESERVED;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClientDoc {
    pub client: String,
    /// Shown in the UI. Defaults to the built-in client's name, then to `client`.
    pub name: Option<String>,
    #[serde(default, rename = "version")]
    pub versions: BTreeMap<String, VersionSettings>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct VersionSettings {
    pub inherits: Option<String>,
    /// Never inherited.
    pub user_agent: Option<String>,
    pub query: Option<String>,
    pub numwant: Option<i64>,
    /// Defaults to `numwant`.
    pub numwant_seeding: Option<i64>,
    pub numwant_on_stop: Option<i64>,
    pub headers: Option<Vec<String>>,
    pub peer_id: PeerIdSettings,
    pub key: Option<KeySettings>,
    pub url_encoding: UrlEncodingSettings,
    pub scrape: Option<Scrape>,
    /// 16 hex digits.
    pub handshake_reserved: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct PeerIdSettings {
    /// Never inherited.
    pub prefix: Option<String>,
    pub random: Option<PeerIdRandom>,
    pub renew: Option<Renew>,
    pub shared: Option<bool>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct KeySettings {
    pub random: Option<KeyRandom>,
    pub case: Option<Case>,
    pub renew: Option<Renew>,
    pub keep_on_restart: Option<bool>,
    pub shared: Option<bool>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct UrlEncodingSettings {
    pub unreserved: Option<String>,
    pub hex: Option<Case>,
}

pub fn parse_client_doc(toml_str: &str) -> Result<ClientDoc, SudoratioError> {
    let doc: ClientDoc = from_toml(toml_str)?;
    let problem = if doc.client.is_empty() {
        "`client` can't be empty"
    } else if doc.versions.is_empty() {
        "Add at least one version, like [version.\"1.0\"]"
    } else if doc.versions.contains_key("") {
        "A version number can't be empty"
    } else {
        return Ok(doc);
    };
    Err(SudoratioError::ClientProfileParse(problem.into()))
}

/// Check the settings of one version, written without its `[version."x"]` header.
pub(crate) fn check_version_settings(toml_str: &str) -> Result<(), SudoratioError> {
    from_toml::<VersionSettings>(toml_str).map(|_| ())
}

fn from_toml<T: serde::de::DeserializeOwned>(toml_str: &str) -> Result<T, SudoratioError> {
    toml::from_str(toml_str).map_err(|e| syntax_error(e.message(), e.span(), toml_str))
}

pub(crate) fn syntax_error(
    message: &str,
    span: Option<std::ops::Range<usize>>,
    toml_str: &str,
) -> SudoratioError {
    // The parser lists alternatives on separate lines.
    let mut message = message
        .replace('\n', ", ")
        .replace("expected i64", "expected a whole number")
        .replace("unknown field", "unknown setting")
        .replace("unknown variant", "unknown value");
    // [version.2.2.0] is a table `2` inside a table `2` to TOML.
    if message
        .strip_prefix("unknown setting `")
        .is_some_and(|m| m.starts_with(|c: char| c.is_ascii_digit()))
    {
        message = "put the version number in quotes, like [version.\"2.2.0\"]".into();
    }
    SudoratioError::ClientProfileParse(match span {
        // Errors in top-level values can point at the start of the file, not at their line.
        Some(span) if span.start > 0 => {
            let line = toml_str[..span.start].matches('\n').count() + 1;
            format!("Line {line}: {message}")
        }
        _ => message,
    })
}

impl VersionSettings {
    /// Take what is not set here from `parent`, except its identity.
    fn inherit(&mut self, parent: &VersionSettings) {
        fn fill<T: Clone>(slot: &mut Option<T>, from: &Option<T>) {
            if slot.is_none() {
                slot.clone_from(from);
            }
        }
        fill(&mut self.query, &parent.query);
        fill(&mut self.numwant, &parent.numwant);
        fill(&mut self.numwant_seeding, &parent.numwant_seeding);
        fill(&mut self.numwant_on_stop, &parent.numwant_on_stop);
        fill(&mut self.headers, &parent.headers);
        fill(&mut self.scrape, &parent.scrape);
        fill(&mut self.handshake_reserved, &parent.handshake_reserved);
        fill(&mut self.peer_id.random, &parent.peer_id.random);
        fill(&mut self.peer_id.renew, &parent.peer_id.renew);
        fill(&mut self.peer_id.shared, &parent.peer_id.shared);
        fill(
            &mut self.url_encoding.unreserved,
            &parent.url_encoding.unreserved,
        );
        fill(&mut self.url_encoding.hex, &parent.url_encoding.hex);
        if let Some(from) = &parent.key {
            let key = self.key.get_or_insert_default();
            fill(&mut key.random, &from.random);
            fill(&mut key.case, &from.case);
            fill(&mut key.renew, &from.renew);
            fill(&mut key.keep_on_restart, &from.keep_on_restart);
            fill(&mut key.shared, &from.shared);
        }
        self.inherits.clone_from(&parent.inherits);
    }
}

fn parse_header(line: &str, user_agent: &str) -> Result<(String, String), String> {
    let (name, value) = line
        .split_once(':')
        .map(|(n, v)| (n, v.trim()))
        .filter(|(n, _)| HeaderName::from_bytes(n.as_bytes()).is_ok())
        .ok_or_else(|| format!("the header {line:?} must look like \"Name: value\""))?;
    let value = value.replace("{user_agent}", user_agent);
    let mut rest = value.clone();
    for placeholder in HEADER_PLACEHOLDERS {
        rest = rest.replace(placeholder, "");
    }
    if rest.contains(['{', '}']) || HeaderValue::from_str(&rest).is_err() {
        return Err(format!(
            "the header {line:?} has an unknown placeholder or an invalid character"
        ));
    }
    Ok((name.to_string(), value))
}

fn parse_prefix(prefix: &str) -> Result<Vec<u8>, String> {
    let bytes: Result<Vec<u8>, _> = prefix.chars().map(u8::try_from).collect();
    let bytes = bytes.map_err(|_| "`peer_id.prefix` can't have characters above \\u00ff")?;
    if !(1..PEER_ID_LEN).contains(&bytes.len()) {
        return Err(format!(
            "`peer_id.prefix` must have 1 to {} characters, but this one has {}",
            PEER_ID_LEN - 1,
            bytes.len()
        ));
    }
    Ok(bytes)
}

fn parse_reserved(hex: &str) -> Result<[u8; 8], String> {
    let mut bytes = [0; 8];
    hex::decode_to_slice(hex, &mut bytes)
        .map_err(|_| format!("`handshake_reserved` must be 16 hex digits, not {hex:?}"))?;
    Ok(bytes)
}

impl ClientDoc {
    /// Resolve one version. It can also inherit from the versions of `built_in`.
    pub fn resolve(
        &self,
        version: &str,
        built_in: Option<&ClientDoc>,
    ) -> Result<ClientProfileSpec, SudoratioError> {
        let id = format!("{}@{version}", self.client);
        self.resolve_inner(&id, version, built_in)
            .map_err(|e| SudoratioError::ClientProfileParse(format!("In {id}: {e}")))
    }

    fn resolve_inner(
        &self,
        id: &str,
        version: &str,
        built_in: Option<&ClientDoc>,
    ) -> Result<ClientProfileSpec, String> {
        let find = |v: &str| {
            // Built-in versions first: those they inherit from must not be replaced.
            let built_in = built_in.and_then(|b| b.versions.get(v));
            built_in
                .or_else(|| self.versions.get(v))
                .ok_or_else(|| format!("it inherits from {v}, which doesn't exist"))
        };
        let mut s = find(version)?.clone();
        let mut seen = vec![version.to_string()];
        while let Some(parent) = s.inherits.take() {
            let again = seen.contains(&parent);
            seen.push(parent);
            if again {
                return Err(format!("`inherits` goes in a circle: {}", seen.join(", ")));
            }
            s.inherit(find(&seen[seen.len() - 1])?);
        }

        let missing = |field: &str| format!("`{field}` is missing");
        let user_agent = s.user_agent.ok_or_else(|| missing("user_agent"))?;
        let headers = s.headers.ok_or_else(|| missing("headers"))?;
        if !headers.iter().any(|h| h.contains("{user_agent}")) {
            return Err("`headers` needs \"User-Agent: {user_agent}\"".into());
        }
        let unreserved = s
            .url_encoding
            .unreserved
            .ok_or_else(|| missing("url_encoding.unreserved"))?;
        // These would change the meaning of the URL.
        let unsafe_char =
            |c: char| !c.is_ascii_graphic() || matches!(c, '&' | '=' | '#' | '%' | '+' | '"');
        if let Some(c) = unreserved.chars().find(|c| unsafe_char(*c)) {
            return Err(format!("`url_encoding.unreserved` can't have {c:?}"));
        }
        let key = match s.key {
            Some(k) => Some(KeySpec {
                random: k.random.ok_or_else(|| missing("key.random"))?,
                case: k.case,
                renew: k.renew.ok_or_else(|| missing("key.renew"))?,
                keep_on_restart: k.keep_on_restart.unwrap_or(false),
                shared: k.shared.unwrap_or(false),
            }),
            None => None,
        };
        if key
            .as_ref()
            .is_some_and(|k| k.keep_on_restart && k.renew != Renew::Never)
        {
            return Err("`key.keep_on_restart` needs `key.renew = \"never\"`".into());
        }
        let numwant = s.numwant.ok_or_else(|| missing("numwant"))?;
        let name = self.name.as_ref();
        let name = name.or_else(|| built_in.and_then(|b| b.name.as_ref()));
        let spec = ClientProfileSpec {
            id: id.to_string(),
            name: name.unwrap_or(&self.client).clone(),
            version: version.to_string(),
            query: s.query.ok_or_else(|| missing("query"))?,
            numwant,
            numwant_seeding: s.numwant_seeding.unwrap_or(numwant),
            numwant_on_stop: s.numwant_on_stop.unwrap_or(0),
            headers: headers
                .iter()
                .map(|h| parse_header(h, &user_agent))
                .collect::<Result<_, _>>()?,
            peer_id: PeerIdSpec {
                prefix: parse_prefix(&s.peer_id.prefix.ok_or_else(|| missing("peer_id.prefix"))?)?,
                random: s.peer_id.random.ok_or_else(|| missing("peer_id.random"))?,
                renew: s.peer_id.renew.ok_or_else(|| missing("peer_id.renew"))?,
                shared: s.peer_id.shared.unwrap_or(false),
            },
            key,
            url_encoding: UrlEncoding {
                unreserved,
                hex: s
                    .url_encoding
                    .hex
                    .ok_or_else(|| missing("url_encoding.hex"))?,
            },
            scrape: s.scrape.unwrap_or(Scrape::Never),
            handshake_reserved: match &s.handshake_reserved {
                Some(hex) => parse_reserved(hex)?,
                None => DEFAULT_RESERVED,
            },
        };
        let shared_key = spec.key.as_ref().filter(|k| k.shared);
        if (spec.peer_id.shared && spec.peer_id.renew != Renew::Never)
            || shared_key.is_some_and(|k| k.renew != Renew::Never || k.keep_on_restart)
        {
            return Err("`shared` needs `renew = \"never\"`, without `keep_on_restart`".into());
        }
        try_query(&spec).map_err(|e| e.to_string())?;
        Ok(spec)
    }
}

/// Build the queries once, so mistakes in the template show when it is saved, not on announce.
fn try_query(spec: &ClientProfileSpec) -> Result<(), SudoratioError> {
    for event in [AnnounceEvent::None, AnnounceEvent::Started] {
        build_announce_query(&AnnounceQueryInput {
            client: spec,
            info_hash: &[0; 20],
            peer_id: &generate_peer_id(&spec.peer_id),
            tracker_key: spec.key.as_ref().map(|_| "0"),
            tracker_id: None,
            params: AnnounceRequestParams {
                port: 1,
                uploaded: 0,
                downloaded: 0,
                left: 0,
                event,
            },
            public_ip: None,
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = r#"client = "x"

[version."1.0"]
user_agent = "x/1.0"
query = "info_hash={infohash}&peer_id={peerid}&key={key}"
numwant = 50
headers = ["User-Agent: {user_agent}", "Accept: */*"]
peer_id = { prefix = "-X10-", random = "url_safe", renew = "never" }
key = { random = "hex8", case = "upper", renew = "on_start" }
url_encoding = { unreserved = "-", hex = "lower" }

[version."1.1"]
inherits = "1.0"
user_agent = "x/1.1"
peer_id.prefix = "-X11-"

[version."2.0"]
inherits = "1.1"
user_agent = "x/2.0"
headers = ["User-Agent: {user_agent}"]
numwant_on_stop = 9
numwant_seeding = 7
handshake_reserved = "8000000000130005"
peer_id.prefix = "-X20-"
key.random = "hex_int31"
"#;

    fn resolve(toml: &str, version: &str) -> Result<ClientProfileSpec, String> {
        parse_client_doc(toml)
            .and_then(|d| d.resolve(version, None))
            .map_err(|e| e.to_string())
    }

    #[test]
    fn versions_inherit_what_they_leave_out() {
        let v = resolve(FILE, "2.0").unwrap();
        assert_eq!((v.id.as_str(), v.name.as_str()), ("x@2.0", "x"));
        assert_eq!(
            (v.numwant, v.numwant_seeding, v.numwant_on_stop),
            (50, 7, 9)
        );
        assert_eq!(v.handshake_reserved, [0x80, 0, 0, 0, 0, 0x13, 0, 5]);
        let old = resolve(FILE, "1.1").unwrap();
        assert_eq!(old.numwant_seeding, 50);
        assert_eq!(old.handshake_reserved, DEFAULT_RESERVED);
        assert_eq!(v.headers, [("User-Agent".into(), "x/2.0".into())]);
        assert_eq!(v.peer_id.prefix, b"-X20-");
        assert_eq!(v.peer_id.random, PeerIdRandom::UrlSafe);
        let key = v.key.unwrap();
        assert_eq!(
            (key.random, key.case),
            (KeyRandom::HexInt31, Some(Case::Upper))
        );
        assert_eq!(resolve(FILE, "1.1").unwrap().headers.len(), 2);
    }

    #[test]
    fn a_users_file_can_inherit_from_built_in_versions() {
        let built_in = parse_client_doc(FILE).unwrap();
        let own = "client = \"x\"\n[version.\"3\"]\ninherits = \"2.0\"\nuser_agent = \"x/3\"\n\
                   peer_id.prefix = \"-X30-\"\n";
        let own = parse_client_doc(own).unwrap();
        assert_eq!(own.resolve("3", Some(&built_in)).unwrap().numwant, 50);
        assert!(own.resolve("3", None).is_err());
    }

    #[test]
    fn mistakes_are_refused_and_explained() {
        for (from, to, want) in [
            (
                "numwant = 50",
                "numwnat = 50",
                "Line 6: unknown setting `numwnat`",
            ),
            (
                "numwant = 50",
                "numwant = \"50\"",
                "Line 6: invalid type: string \"50\", expected a whole number",
            ),
            ("numwant = 50", "numwant = = 5", "Line 6: "),
            ("numwant = 50\n", "", "In x@2.0: `numwant` is missing"),
            (
                "case = \"upper\"",
                "case = \"UPPR\"",
                "Line 9: unknown value `UPPR`, expected `lower` or `upper`",
            ),
            (
                "renew = \"never\"",
                "renw = \"never\"",
                "Line 8: unknown setting `renw`",
            ),
            (
                "&key={key}",
                "&key={kye}",
                "In x@2.0: `query` has an unknown placeholder: {kye}",
            ),
            (
                "[version.\"1.1\"]",
                "[version.1.1]",
                "put the version number in quotes",
            ),
            ("[version.\"1.1\"]", "[version.\"1.0\"]", "duplicate key"),
            (
                "inherits = \"1.1\"",
                "inherits = \"1.7\"",
                "In x@2.0: it inherits from 1.7, which doesn't exist",
            ),
            (
                "inherits = \"1.0\"",
                "inherits = \"2.0\"",
                "goes in a circle: 2.0, 1.1, 2.0",
            ),
            (
                "user_agent = \"x/2.0\"\n",
                "",
                "In x@2.0: `user_agent` is missing",
            ),
            (
                "peer_id.prefix = \"-X20-\"\n",
                "",
                "In x@2.0: `peer_id.prefix` is missing",
            ),
            (
                "-X20-",
                "-X20-890123456789012",
                "must have 1 to 19 characters",
            ),
            ("-X20-", "-Ā-", "above \\u00ff"),
            (
                "renew = \"on_start\"",
                "renew = \"on_start\", keep_on_restart = true",
                "needs `key.renew = \"never\"`",
            ),
            (
                "[\"User-Agent: {user_agent}\"]",
                "[\"Accept: */*\"]",
                "`headers` needs",
            ),
            (
                "[\"User-Agent: {user_agent}\"]",
                "[\"User-Agent: {user_agent} {oss}\"]",
                "unknown placeholder",
            ),
            (
                "[\"User-Agent: {user_agent}\"]",
                "[\"User-Agent {user_agent}\"]",
                "\"Name: value\"",
            ),
            (
                "renew = \"on_start\"",
                "renew = \"on_start\", shared = true",
                "`shared` needs `renew = \"never\"`",
            ),
            ("0000130005", "130005", "must be 16 hex digits"),
            (
                "unreserved = \"-\"",
                "unreserved = \"-&\"",
                "can't have '&'",
            ),
        ] {
            assert!(FILE.contains(from), "{from}");
            let err = resolve(&FILE.replacen(from, to, 1), "2.0").unwrap_err();
            assert!(err.contains(want), "{to}: {err}");
        }
        let empty = resolve("client = \"x\"\n", "1").unwrap_err();
        assert!(empty.contains("at least one version"), "{empty}");
    }
}

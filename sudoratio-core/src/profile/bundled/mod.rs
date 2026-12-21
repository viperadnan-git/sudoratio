//! Bundled client docs, embedded at compile time via [`include_str!`].
//!
//! Each entry is the client name and its TOML file.

#[rustfmt::skip]
pub const BUNDLED_CLIENTS: &[(&str, &str)] = &[
    ("biglybt",      include_str!("files/biglybt.toml")),
    ("bittorrent",   include_str!("files/bittorrent.toml")),
    ("deluge",       include_str!("files/deluge.toml")),
    ("qbittorrent",  include_str!("files/qbittorrent.toml")),
    ("rtorrent",     include_str!("files/rtorrent.toml")),
    ("transmission", include_str!("files/transmission.toml")),
    ("utorrent",     include_str!("files/utorrent.toml")),
];

#[cfg(test)]
mod tests {
    use super::BUNDLED_CLIENTS;
    use crate::profile::codec::url_encode;
    use crate::profile::{parse_client_doc, Case, KeyRandom};

    #[test]
    fn every_bundled_version_resolves() {
        for (client, toml) in BUNDLED_CLIENTS {
            let doc = parse_client_doc(toml).unwrap_or_else(|e| panic!("{client}: {e}"));
            assert_eq!(&doc.client, client, "doc.client must match registry name");
            assert!(doc.name.is_some(), "{client} has no name");
            for version in doc.versions.keys() {
                doc.resolve(version, None).unwrap_or_else(|e| panic!("{e}"));
            }
        }
    }

    #[test]
    fn bundled_versions_are_oldest_first() {
        for (client, toml) in BUNDLED_CLIENTS {
            let versions: Vec<Vec<u64>> = toml
                .lines()
                .filter_map(|l| l.strip_prefix("[version.\""))
                .map(|v| {
                    v.split(|c: char| !c.is_ascii_digit())
                        .filter_map(|n| n.parse().ok())
                        .collect()
                })
                .collect();
            assert!(!versions.is_empty(), "{client} has no versions");
            assert!(versions.is_sorted(), "{client}: list versions oldest first");
        }
    }

    /// Clients changed how they write these; each version must have the way of its time.
    #[test]
    fn key_and_encoding_formats_change_at_the_right_version() {
        for (client, toml) in BUNDLED_CLIENTS {
            let doc = parse_client_doc(toml).unwrap();
            for version in doc.versions.keys() {
                let s = doc.resolve(version, None).unwrap();
                let old = version.starts_with(['2', '3']);
                let (random, hex) = match *client {
                    "transmission" if old => (KeyRandom::HexInt31, Case::Lower),
                    "transmission" => (KeyRandom::Hex8, Case::Upper),
                    "deluge" if version == "1.3.15" => (KeyRandom::Hex8Trimmed, Case::Lower),
                    "qbittorrent" if version == "3.3.16" => (KeyRandom::Hex8Trimmed, Case::Lower),
                    "deluge" | "qbittorrent" => (KeyRandom::Hex8, Case::Lower),
                    _ => continue,
                };
                let key = s.key.unwrap();
                let got = (key.random, s.url_encoding.hex);
                assert_eq!(got, (random, hex), "{}", s.id);
                if *client == "transmission" {
                    assert_eq!(key.case, Some(hex), "{}", s.id);
                    assert_eq!(url_encode(b"a.b_c~d-(", &s.url_encoding), "a.b_c~d-%28");
                }
            }
        }
    }
}

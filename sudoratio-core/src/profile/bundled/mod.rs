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
    use crate::profile::parse_client_doc;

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

    #[test]
    fn bundled_client_names_are_unique() {
        let mut names: Vec<&str> = BUNDLED_CLIENTS.iter().map(|(n, _)| *n).collect();
        names.sort_unstable();
        let len = names.len();
        names.dedup();
        assert_eq!(names.len(), len, "duplicate names in BUNDLED_CLIENTS");
    }
}

//! What a client file can say, and the resolved profile an announce is built from.

use serde::Deserialize;

/// When a client makes up a new peer ID or key for a torrent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Renew {
    Never,
    /// On every `started` announce.
    OnStart,
    /// After a `stopped` announce.
    OnStop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Case {
    Lower,
    Upper,
}

/// How the rest of the 20 bytes after the peer ID prefix is made.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PeerIdRandom {
    /// Letters and digits.
    Alphanumeric,
    /// libtorrent-rasterbar's alphabet: letters, digits and `_~()!.*-`.
    UrlSafe,
    /// Any byte except zero.
    Bytes,
    /// Base-36 digits whose sum is a multiple of 36, as Transmission does.
    TransmissionChecksum,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeyRandom {
    /// 8 hex digits.
    Hex8,
    /// 8 hex digits without the leading zeros.
    Hex8Trimmed,
    /// A number from 1 to 2^31 - 1 in hex, without leading zeros.
    HexInt31,
    /// A number from 1 to 2^31 - 1 as 8 hex digits, as rTorrent does.
    Hex8Int31,
    /// 8 letters and digits.
    Alphanumeric8,
}

/// When a client asks trackers for swarm counts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scrape {
    Never,
    /// Every 30 minutes, unless announce responses have the counts.
    Transmission,
    /// Once per torrent after a launch, before its first announce, as µTorrent does.
    OnLoad,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ClientProfileSpec {
    /// `client@version`.
    pub id: String,
    pub name: String,
    pub version: String,
    /// See [`crate::announce::query`] for the placeholders.
    pub query: String,
    pub numwant: i64,
    /// Used instead of `numwant` when nothing is left to download.
    pub numwant_seeding: i64,
    pub numwant_on_stop: i64,
    /// Name and value, in the order they are sent.
    pub headers: Vec<(String, String)>,
    pub peer_id: PeerIdSpec,
    pub key: Option<KeySpec>,
    pub url_encoding: UrlEncoding,
    pub scrape: Scrape,
    /// Reserved bytes of the peer handshake.
    pub handshake_reserved: [u8; 8],
}

impl ClientProfileSpec {
    /// Whether trackers and peers cannot tell the two apart.
    pub(crate) fn looks_like(&self, other: &Self) -> bool {
        let named = Self {
            id: other.id.clone(),
            name: other.name.clone(),
            version: other.version.clone(),
            ..self.clone()
        };
        named == *other
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct PeerIdSpec {
    /// 1 to 19 bytes.
    pub prefix: Vec<u8>,
    pub random: PeerIdRandom,
    pub renew: Renew,
    /// One for all torrents, until a restart.
    pub shared: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct KeySpec {
    pub random: KeyRandom,
    /// `None` keeps the case that `random` gives.
    pub case: Option<Case>,
    pub renew: Renew,
    /// Otherwise a restart brings a new one, whatever `renew` says.
    pub keep_on_restart: bool,
    /// One for all torrents, until a restart.
    pub shared: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct UrlEncoding {
    /// Sent as they are, besides letters and digits.
    pub unreserved: String,
    pub hex: Case,
}

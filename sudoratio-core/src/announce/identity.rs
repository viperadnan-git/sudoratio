//! The peer IDs and tracker keys in use, per torrent or shared by a client's torrents.

use dashmap::DashMap;

use crate::profile::refresh::IdCache;
use crate::profile::{KeySpec, PeerId, PeerIdSpec};

#[derive(Default)]
pub(crate) struct AnnounceIdentities {
    pub(crate) peer_id: IdCache<PeerId>,
    pub(crate) key: IdCache<String>,
    /// By client and settings: an edited client needs another one.
    pub(crate) shared_peer_id: DashMap<(String, PeerIdSpec), PeerId>,
    pub(crate) shared_key: DashMap<(String, KeySpec), String>,
}

impl AnnounceIdentities {
    pub(crate) fn forget_info_hash(&self, info_hash: &[u8; 20]) {
        self.peer_id.forget_info_hash(info_hash);
        self.key.forget_info_hash(info_hash);
    }
}

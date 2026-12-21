//! The peer IDs and tracker keys in use, per torrent.

use crate::profile::refresh::IdCache;
use crate::profile::PeerId;

#[derive(Default)]
pub(crate) struct AnnounceIdentities {
    pub(crate) peer_id: IdCache<PeerId>,
    pub(crate) key: IdCache<String>,
}

impl AnnounceIdentities {
    #[cfg(test)]
    pub(crate) fn clear(&self) {
        self.peer_id.clear();
        self.key.clear();
    }

    pub(crate) fn forget_info_hash(&self, info_hash: &[u8; 20]) {
        self.peer_id.forget_info_hash(info_hash);
        self.key.forget_info_hash(info_hash);
    }
}

//! One-shot generation from profile algorithm specs (uses shared pool mutex for checksum peer ids).

use parking_lot::Mutex;

use super::peer_id::{peer_id_bytes, peer_id_from_regex_pattern, PeerId, RandomPoolChecksumState};
use super::schema::PeerAlgorithmSpec;
use crate::error::SudoratioError;

pub fn generate_peer_id_once(
    alg: &PeerAlgorithmSpec,
    pool_slot: &Mutex<Option<RandomPoolChecksumState>>,
) -> Result<PeerId, SudoratioError> {
    match alg {
        PeerAlgorithmSpec::Regex { pattern } => {
            peer_id_bytes(&peer_id_from_regex_pattern(pattern)?)
        }
        PeerAlgorithmSpec::RandomPoolWithChecksum {
            prefix,
            characters_pool,
            base,
        } => {
            let mut guard = pool_slot.lock();
            let need_init = guard
                .as_ref()
                .map(|s| !s.matches_config(prefix, characters_pool, *base))
                .unwrap_or(true);
            if need_init {
                *guard = Some(RandomPoolChecksumState::new(
                    prefix.clone(),
                    characters_pool,
                    *base,
                )?);
            }
            peer_id_bytes(&guard.as_mut().unwrap().generate()?)
        }
    }
}

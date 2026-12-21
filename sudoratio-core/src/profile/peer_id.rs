//! Peer ID generation.

use rand::RngExt;

use super::schema::{PeerIdRandom, PeerIdSpec};

pub const PEER_ID_LEN: usize = 20;

/// Peer ids are raw bytes: some clients use values above 0x7F, which would grow as UTF-8.
pub type PeerId = [u8; PEER_ID_LEN];

pub(super) const ALPHANUMERIC: &[u8] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const URL_SAFE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_~()!.*-";
const BASE_36: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";

pub(super) fn random_bytes_from(alphabet: &[u8], n: usize) -> Vec<u8> {
    let mut rng = rand::rng();
    (0..n)
        .map(|_| alphabet[rng.random_range(0..alphabet.len())])
        .collect()
}

pub fn generate_peer_id(spec: &PeerIdSpec) -> PeerId {
    let n = PEER_ID_LEN - spec.prefix.len();
    let mut rng = rand::rng();
    let tail = match spec.random {
        PeerIdRandom::Alphanumeric => random_bytes_from(ALPHANUMERIC, n),
        PeerIdRandom::UrlSafe => random_bytes_from(URL_SAFE, n),
        PeerIdRandom::Bytes => (0..n).map(|_| rng.random_range(1..=u8::MAX)).collect(),
        PeerIdRandom::TransmissionChecksum => {
            let random: Vec<u8> = (1..n).map(|_| rng.random()).collect();
            with_checksum(&random)
        }
    };
    let mut id = [0; PEER_ID_LEN];
    id[..spec.prefix.len()].copy_from_slice(&spec.prefix);
    id[spec.prefix.len()..].copy_from_slice(&tail);
    id
}

/// One base-36 digit per byte, then the digit that makes their sum a multiple of 36.
fn with_checksum(random: &[u8]) -> Vec<u8> {
    let digits = random.iter().map(|b| usize::from(b % 36));
    let check = (36 - digits.clone().sum::<usize>() % 36) % 36;
    digits.chain([check]).map(|d| BASE_36[d]).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checksum_known_vectors() {
        let cases: &[(&[u8], &str)] = &[
            (&[250; 11], "yyyyyyyyyyym"),
            (&[0; 11], "000000000000"),
            (&[255; 11], "333333333333"),
            (&[128; 11], "kkkkkkkkkkkw"),
            (&[1; 11], "11111111111p"),
            (
                &[26, 200, 124, 39, 84, 248, 3, 159, 64, 239, 0],
                "qkg3cw3fsn02",
            ),
        ];
        for (bytes, want) in cases {
            assert_eq!(with_checksum(bytes), want.as_bytes(), "bytes={bytes:?}");
        }
    }
}

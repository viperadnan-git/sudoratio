//! Tracker `key` generation.

use rand::RngExt;

use super::peer_id::{random_bytes_from, ALPHANUMERIC};
use super::schema::{Case, KeyRandom, KeySpec};

pub fn generate_key(spec: &KeySpec) -> String {
    let mut rng = rand::rng();
    let key = match spec.random {
        KeyRandom::Hex8 => format!("{:08x}", rng.random::<u32>()),
        KeyRandom::Hex8Trimmed => format!("{:x}", rng.random_range(1..=u32::MAX)),
        KeyRandom::HexInt31 => format!("{:x}", rng.random_range(1..=i32::MAX)),
        KeyRandom::Hex8Int31 => format!("{:08x}", rng.random_range(1..=i32::MAX)),
        KeyRandom::Alphanumeric8 => random_bytes_from(ALPHANUMERIC, 8)
            .into_iter()
            .map(char::from)
            .collect(),
    };
    match spec.case {
        Some(Case::Upper) => key.to_ascii_uppercase(),
        Some(Case::Lower) => key.to_ascii_lowercase(),
        None => key,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::Renew;

    #[test]
    fn keys_have_the_right_shape() {
        let key = |random, case| {
            let renew = Renew::Never;
            generate_key(&KeySpec {
                random,
                case,
                renew,
                keep_on_restart: false,
                shared: false,
            })
        };
        for _ in 0..200 {
            let k = key(KeyRandom::Hex8, Some(Case::Upper));
            assert!(k.len() == 8 && k == k.to_uppercase(), "{k}");
            assert!(u32::from_str_radix(&k, 16).is_ok(), "{k}");
            for random in [KeyRandom::Hex8Trimmed, KeyRandom::HexInt31] {
                let k = key(random, None);
                assert!(!k.starts_with('0') && k.len() <= 8, "{k}");
            }
            let k = key(KeyRandom::HexInt31, None);
            assert!(i32::from_str_radix(&k, 16).is_ok(), "{k}");
            let k = key(KeyRandom::Hex8Int31, None);
            assert!(k.len() == 8 && i32::from_str_radix(&k, 16).is_ok(), "{k}");
            let k = key(KeyRandom::Alphanumeric8, None);
            assert!(k.len() == 8 && k.bytes().all(|b| b.is_ascii_alphanumeric()));
        }
    }
}

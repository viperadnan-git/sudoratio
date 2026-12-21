//! Percent-encoding for tracker query components.

use super::schema::{Case, UrlEncoding};

pub fn url_encode(bytes: &[u8], encoding: &UrlEncoding) -> String {
    let mut out = String::new();
    for &b in bytes {
        if b.is_ascii_alphanumeric() || encoding.unreserved.as_bytes().contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&match encoding.hex {
                Case::Upper => format!("%{b:02X}"),
                Case::Lower => format!("%{b:02x}"),
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_all_but_letters_digits_and_unreserved() {
        let with = |unreserved: &str, hex| UrlEncoding {
            unreserved: unreserved.into(),
            hex,
        };
        assert_eq!(
            url_encode(b"a.Z9-\x01\xad", &with("-", Case::Lower)),
            "a%2eZ9-%01%ad"
        );
        assert_eq!(
            url_encode(b"a.Z9-\xad", &with(".", Case::Upper)),
            "a.Z9%2D%AD"
        );
    }
}

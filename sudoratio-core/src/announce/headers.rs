//! Build the per-announce HTTP headers from the active profile, resolving `{java}`, `{os}` and
//! `{locale}` placeholders against the process environment. `{host}` is filled in per request.

use crate::profile::ClientProfileSpec;

pub(crate) const HEADER_PLACEHOLDERS: [&str; 4] = ["{java}", "{os}", "{locale}", "{host}"];

/// POSIX locale (`en_US.UTF-8`) to language tag (`en-US`).
fn language_tag(lang: &str) -> String {
    match lang.split(['.', '@']).next().unwrap_or_default() {
        "" | "C" | "POSIX" => "en-US".into(),
        l => l.replace('_', "-"),
    }
}

pub fn resolve_header_value(value: &str) -> String {
    let mut v = value.to_string();
    if let Ok(java) = std::env::var("JAVA_VERSION") {
        v = v.replace("{java}", &java);
    } else {
        v = v.replace("{java}", "21");
    }
    if let Ok(os) = std::env::var("OS_NAME") {
        v = v.replace("{os}", &os);
    } else {
        v = v.replace("{os}", std::env::consts::OS);
    }
    if let Ok(loc) = std::env::var("LOCALE") {
        v = v.replace("{locale}", &loc);
    } else {
        v = v.replace(
            "{locale}",
            &language_tag(&std::env::var("LANG").unwrap_or_default()),
        );
    }
    v
}

pub fn build_request_headers(client: &ClientProfileSpec) -> Vec<(String, String)> {
    client
        .headers
        .iter()
        .map(|(name, value)| (name.clone(), resolve_header_value(value)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::language_tag;

    #[test]
    fn posix_locales_become_language_tags() {
        for (lang, want) in [
            ("en_US.UTF-8", "en-US"),
            ("de_DE@euro", "de-DE"),
            ("fr", "fr"),
            ("C.UTF-8", "en-US"),
            ("POSIX", "en-US"),
            ("", "en-US"),
        ] {
            assert_eq!(language_tag(lang), want, "{lang}");
        }
    }
}

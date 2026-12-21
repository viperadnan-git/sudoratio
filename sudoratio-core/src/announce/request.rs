//! HTTP GET announce.

use std::time::{Duration, Instant};

use reqwest::header::{HOST, LOCATION};
use reqwest::Url;

use crate::error::SudoratioError;

/// Clients send `Host` first, so it is set here instead of by reqwest, which adds it last.
/// Redirects are followed here too: reqwest would repeat the first `Host` to the next one.
pub(crate) async fn send_announce_get(
    http: &reqwest::Client,
    full_url: &str,
    profile_headers: &[(String, String)],
    timeout: Duration,
    max_redirects: usize,
) -> Result<reqwest::Response, SudoratioError> {
    let invalid = |_| SudoratioError::AnnounceHttp("invalid tracker URL".into());
    let deadline = Instant::now() + timeout;
    let custom_host = profile_headers
        .iter()
        .any(|(k, _)| k.eq_ignore_ascii_case("host"));
    let mut url = Url::parse(full_url).map_err(invalid)?;
    for _ in 0..=max_redirects {
        let mut req = http.get(url.clone());
        if !custom_host {
            req = req.header(HOST, host_header(&url));
        }
        for (k, v) in profile_headers {
            req = req.header(k, v);
        }
        let resp = req
            .timeout(deadline.saturating_duration_since(Instant::now()))
            .send()
            .await
            .map_err(|e| request_error(&e))?;
        let next = match resp.status().as_u16() {
            301 | 302 | 303 | 307 | 308 => resp.headers().get(LOCATION),
            _ => None,
        };
        let Some(next) = next.and_then(|l| l.to_str().ok()) else {
            return Ok(resp);
        };
        url = url.join(next).map_err(invalid)?;
    }
    Err(SudoratioError::AnnounceHttp("too many redirects".into()))
}

fn host_header(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default();
    match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    }
}

/// Names the root cause. reqwest's own text leaves it out and repeats the URL, passkey included.
pub(crate) fn request_error(e: &reqwest::Error) -> SudoratioError {
    if e.is_timeout() {
        return SudoratioError::AnnounceHttp("timed out".into());
    }
    let mut cause: &dyn std::error::Error = e;
    while let Some(source) = cause.source() {
        cause = source;
    }
    SudoratioError::AnnounceHttp(cause.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn client() -> reqwest::Client {
        crate::config::HttpTrackerConfig::default()
            .client_builder()
            .build()
            .unwrap()
    }

    async fn failure(url: &str) -> String {
        let timeout = Duration::from_millis(300);
        send_announce_get(&client(), url, &[], timeout, 2)
            .await
            .unwrap_err()
            .to_string()
    }

    #[tokio::test]
    async fn errors_name_the_cause_and_not_the_url() {
        let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let silent = format!("http://{}/passkey", silent.local_addr().unwrap());
        for (url, cause) in [
            ("http://127.0.0.1:1/passkey", "refused"),
            (silent.as_str(), "timed out"),
        ] {
            let message = failure(url).await;
            assert!(message.contains(cause), "{message}");
            assert!(!message.contains("passkey"), "{message}");
        }
    }

    #[test]
    fn host_header_omits_the_default_port() {
        for (url, host) in [
            ("http://t.example:80/a", "t.example"),
            ("https://t.example:443/a", "t.example"),
            ("https://t.example:80/a", "t.example:80"),
            ("http://[::1]:6969/a", "[::1]:6969"),
        ] {
            assert_eq!(host_header(&Url::parse(url).unwrap()), host);
        }
    }

    /// Answers `/loop` with itself, `/a` with a redirect to `to`, and the rest with its `Host`.
    fn redirecting_server(to: String) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            for mut s in listener.incoming().flatten() {
                let mut buf = [0; 2048];
                let n = s.read(&mut buf).unwrap_or(0);
                let raw = String::from_utf8_lossy(&buf[..n]).into_owned();
                let location = match raw.split(' ').nth(1) {
                    Some("/loop") => "/loop",
                    Some("/a") => to.as_str(),
                    _ => "",
                };
                let host = raw.lines().find_map(|l| l.strip_prefix("Host: "));
                let body = host.unwrap_or_default();
                let _ = if location.is_empty() {
                    write!(
                        s,
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                } else {
                    write!(
                        s,
                        "HTTP/1.1 302 Found\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    )
                };
            }
        });
        addr
    }

    #[tokio::test]
    async fn redirects_get_their_own_host_and_stop_at_the_limit() {
        let second = redirecting_server(String::new());
        let first = redirecting_server(format!("http://{second}/b"));
        let timeout = Duration::from_secs(5);
        let resp = send_announce_get(&client(), &format!("http://{first}/a"), &[], timeout, 2)
            .await
            .unwrap();
        assert_eq!(resp.text().await.unwrap(), second);

        let message = failure(&format!("http://{first}/loop")).await;
        assert!(message.contains("too many redirects"), "{message}");
    }
}

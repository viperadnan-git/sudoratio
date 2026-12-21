//! HTTP GET announce.

use std::time::{Duration, Instant};

use reqwest::header::{HOST, LOCATION};
use reqwest::{StatusCode, Url};

use super::route::Route;
use crate::error::SudoratioError;

/// `Host` goes where the profile has it, else first. reqwest would add it last.
/// Redirects are followed here too: reqwest would repeat the first `Host` to the next one.
pub(crate) async fn send_announce_get(
    route: &Route,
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
        let mut req = route.http.get(url.clone());
        if !custom_host {
            req = req.header(HOST, host_header(&url));
        }
        for (k, v) in profile_headers {
            req = req.header(k, v.replace("{host}", &host_header(&url)));
        }
        let resp = req
            .timeout(deadline.saturating_duration_since(Instant::now()))
            .send()
            .await
            .map_err(|e| match request_error(&e) {
                SudoratioError::AnnounceHttp(cause) if route.proxied && e.is_connect() => {
                    SudoratioError::AnnounceHttp(format!(
                        "connection through the proxy failed: {cause}"
                    ))
                }
                other => other,
            })?;
        // Only proxies answer with this. HTTPS trackers get a connection error instead.
        if resp.status() == StatusCode::PROXY_AUTHENTICATION_REQUIRED {
            return Err(SudoratioError::AnnounceHttp(
                "the proxy refused the username or password".into(),
            ));
        }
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
    use crate::announce::route::parse_proxy;

    fn route(proxy: Option<&str>) -> Route {
        let proxy = proxy.map(|url| parse_proxy(url).unwrap());
        Route::new(&Default::default(), proxy).unwrap()
    }

    async fn failure(url: &str) -> String {
        failure_via(None, url).await
    }

    async fn failure_via(proxy: Option<&str>, url: &str) -> String {
        let timeout = Duration::from_millis(300);
        send_announce_get(&route(proxy), url, &[], timeout, 2)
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

    #[tokio::test]
    async fn errors_name_the_proxy() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let proxy = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let refusing = format!("http://a:secret@{}", proxy.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut s, _) = proxy.accept().await.unwrap();
            assert!(s.read(&mut [0; 2048]).await.unwrap() > 0);
            let reply = b"HTTP/1.1 407 No\r\nContent-Length: 0\r\n\r\n";
            s.write_all(reply).await.unwrap();
        });
        for (proxy, message) in [
            (
                refusing.as_str(),
                "the proxy refused the username or password",
            ),
            (
                "http://127.0.0.1:1",
                "connection through the proxy failed: ",
            ),
            (
                "socks5h://127.0.0.1:1",
                "connection through the proxy failed: ",
            ),
        ] {
            let got = failure_via(Some(proxy), "http://tracker.invalid/passkey").await;
            assert!(got.contains(message), "{got}");
            assert!(!got.contains("passkey") && !got.contains("secret"), "{got}");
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
        let resp = send_announce_get(&route(None), &format!("http://{first}/a"), &[], timeout, 2)
            .await
            .unwrap();
        assert_eq!(resp.text().await.unwrap(), second);

        let message = failure(&format!("http://{first}/loop")).await;
        assert!(message.contains("too many redirects"), "{message}");
    }
}

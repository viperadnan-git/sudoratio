//! HTTP GET announce. `Host` is set automatically by reqwest from the URL.

use crate::error::SudoratioError;

pub(crate) async fn send_announce_get(
    http: &reqwest::Client,
    full_url: &str,
    profile_headers: &[(String, String)],
    timeout: Option<std::time::Duration>,
) -> Result<reqwest::Response, SudoratioError> {
    let mut req = http.get(full_url);
    for (k, v) in profile_headers {
        req = req.header(k, v);
    }
    if let Some(timeout) = timeout {
        req = req.timeout(timeout);
    }
    req.send().await.map_err(|e| request_error(&e))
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
    use std::time::Duration;

    async fn failure(url: &str) -> String {
        let timeout = Some(Duration::from_millis(300));
        send_announce_get(&reqwest::Client::new(), url, &[], timeout)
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
}

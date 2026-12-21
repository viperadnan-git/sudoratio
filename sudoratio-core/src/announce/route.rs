//! How tracker requests of a preset reach the network: directly or through its proxy.

use std::sync::Arc;

use parking_lot::Mutex;
use reqwest::{Client, Proxy, Url};

use super::public_ip::TrackerReportedIpCache;
use crate::config::HttpTrackerConfig;
use crate::error::SudoratioError;
use crate::preset::PresetPolicy;
use crate::state::Engine;

const SCHEMES: &[&str] = &["http", "https", "socks4", "socks4a", "socks5", "socks5h"];

/// Not echoed in the error, because the URL can hold a password.
pub(crate) fn parse_proxy(url: &str) -> Option<Proxy> {
    let parsed = Url::parse(url).ok()?;
    let valid = SCHEMES.contains(&parsed.scheme()) && !parsed.host_str()?.is_empty();
    valid.then(|| Proxy::all(url).ok()).flatten()
}

#[derive(Debug)]
pub(crate) struct Route {
    pub http: Client,
    pub proxied: bool,
    /// For the public IP lookup, which must show the address that trackers see.
    pub lookup: Client,
    pub public_ip: Mutex<TrackerReportedIpCache>,
}

impl Route {
    pub(crate) fn new(config: &HttpTrackerConfig, proxy: Option<Proxy>) -> reqwest::Result<Self> {
        let via = |b: reqwest::ClientBuilder| match &proxy {
            Some(proxy) => b.proxy(proxy.clone()).build(),
            None => b.build(),
        };
        Ok(Self {
            http: via(config.client_builder())?,
            proxied: proxy.is_some(),
            lookup: via(Client::builder())?,
            public_ip: Default::default(),
        })
    }
}

impl Engine {
    /// Never falls back to a direct connection when the preset has a proxy.
    pub(crate) fn route(&self, policy: &PresetPolicy) -> Result<Arc<Route>, SudoratioError> {
        let Some(url) = &policy.proxy else {
            return Ok(self.direct.clone());
        };
        let route = self.proxied.entry(url.clone()).or_try_insert_with(|| {
            let proxy = parse_proxy(url)
                .ok_or_else(|| SudoratioError::AnnounceHttp("invalid proxy URL".into()))?;
            Route::new(&self.config.load().http_tracker, Some(proxy))
                .map(Arc::new)
                .map_err(|e| super::request::request_error(&e))
        })?;
        Ok(route.clone())
    }

    /// Forget proxies that no preset uses any more.
    pub(crate) fn drop_unused_routes(&self) {
        let presets = self.presets.list();
        self.proxied.retain(|url, _| {
            let mut policies = presets.iter().map(|p| p.policy.load());
            policies.any(|p| p.proxy.as_ref() == Some(url))
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxies_need_a_known_scheme_and_a_host() {
        for url in [
            "http://host:8080",
            "https://host",
            "socks5h://user:p%40ss@10.0.0.1:1080",
            "socks4://[::1]:1080",
        ] {
            assert!(parse_proxy(url).is_some(), "{url}");
        }
        for url in ["", "host:8080", "ftp://host", "socks5://", "http://", "x"] {
            assert!(parse_proxy(url).is_none(), "{url}");
        }
    }
}

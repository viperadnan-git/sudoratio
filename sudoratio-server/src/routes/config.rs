use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::Deserialize;
use sudoratio_core::config_io::{ConfigResponse, ConfigUpdate};
use sudoratio_core::{ApiErrorBody, EngineConfig, SudoratioError};

use crate::error::{api_error, ApiErrorResponse};
use crate::state::AppState;

pub async fn get_config(State(s): State<Arc<AppState>>) -> Json<ConfigResponse> {
    Json(ConfigResponse::from(s.core.current_config().as_ref()))
}

pub async fn get_config_defaults() -> Json<ConfigResponse> {
    Json(ConfigResponse::from(&EngineConfig::default()))
}

#[derive(Deserialize)]
pub struct UpdateBody {
    #[serde(flatten)]
    pub config: ConfigUpdate,
    /// Torrents keep the client they have when `default_client` changes.
    #[serde(default)]
    pub keep_clients: bool,
}

pub async fn update_config(
    State(s): State<Arc<AppState>>,
    Json(body): Json<UpdateBody>,
) -> Result<Json<ConfigResponse>, ApiErrorResponse> {
    let update = body.config;
    if matches!(update.bandwidth_tick_ms, Some(0)) {
        return Err(invalid("bandwidth_tick_ms must be at least 1"));
    }
    let mut cfg = (*s.core.current_config()).clone();
    update.apply(&mut cfg);
    s.core
        .update_config(cfg.clone(), body.keep_clients)
        .await
        .map_err(|e| match e.downcast::<SudoratioError>() {
            Ok(e) => api_error(e),
            Err(e) => invalid(&e.to_string()),
        })?;
    Ok(Json(ConfigResponse::from(&cfg)))
}

fn invalid(msg: &str) -> ApiErrorResponse {
    (
        StatusCode::BAD_REQUEST,
        Json(ApiErrorBody {
            code: "invalid_config",
            message: msg.to_string(),
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn null_still_clears_a_setting_next_to_keep_clients() {
        let json = r#"{"announce_port": null, "bandwidth_tick_ms": 5, "keep_clients": true}"#;
        let body: UpdateBody = serde_json::from_str(json).unwrap();
        assert!(body.keep_clients);
        assert_eq!(body.config.announce_port, Some(None));
        assert_eq!(body.config.bandwidth_tick_ms, Some(5));
        assert_eq!(body.config.http_tracker_max_redirects, None);
    }
}

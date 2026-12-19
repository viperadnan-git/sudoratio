use std::sync::Arc;

use axum::extract::State;
use axum::Json;
use sudoratio_core::SudoratioError;

use crate::error::{api_error, ApiErrorResponse};
use crate::state::AppState;
use crate::system::SystemUsage;

pub async fn system(State(s): State<Arc<AppState>>) -> Result<Json<SystemUsage>, ApiErrorResponse> {
    let monitor = s.system.clone();
    // statvfs can stall on network mounts.
    let usage = tokio::task::spawn_blocking(move || monitor.usage())
        .await
        .map_err(|e| api_error(SudoratioError::Io(e.to_string())))?;
    Ok(Json(usage))
}

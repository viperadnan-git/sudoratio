//! Client profile routes — engine handles persistence + bundled defaults internally.

use std::sync::Arc;

use axum::extract::{Path, State};
use axum::Json;
use serde::Deserialize;
use sudoratio_core::{ClientProfileId, ClientProfileSummary, SudoratioError};

use crate::error::{api_error, ApiErrorResponse};
use crate::state::AppState;

pub async fn list(State(s): State<Arc<AppState>>) -> Json<Vec<ClientProfileSummary>> {
    let rows = s.core.list_profiles().await;
    tracing::info!(count = rows.len(), "GET /api/v1/clients");
    Json(rows)
}

#[derive(Deserialize)]
pub struct RegisterBody {
    pub toml: String,
}

#[derive(serde::Serialize)]
pub struct RegisterResponse {
    pub client: String,
    pub ids: Vec<String>,
}

pub async fn create(
    State(s): State<Arc<AppState>>,
    Json(body): Json<RegisterBody>,
) -> Result<Json<RegisterResponse>, ApiErrorResponse> {
    let ids = s.core.create_client(&body.toml).await;
    Ok(registered(ids.map_err(client_error)?))
}

pub async fn replace(
    State(s): State<Arc<AppState>>,
    Path(client): Path<String>,
    Json(body): Json<RegisterBody>,
) -> Result<Json<RegisterResponse>, ApiErrorResponse> {
    let ids = s.core.replace_client(&client, &body.toml).await;
    Ok(registered(ids.map_err(client_error)?))
}

fn registered(ids: Vec<ClientProfileId>) -> Json<RegisterResponse> {
    let client = ids
        .first()
        .and_then(|id| id.0.split_once('@').map(|(c, _)| c.to_string()))
        .unwrap_or_default();
    tracing::info!(client = %client, variants = ids.len(), "client saved");
    Json(RegisterResponse {
        client,
        ids: ids.into_iter().map(|id| id.0).collect(),
    })
}

#[derive(Deserialize, serde::Serialize)]
pub struct ClientVersion {
    pub version: String,
    /// TOML of the version, without its header.
    pub settings: String,
}

#[derive(serde::Serialize)]
pub struct ClientVersionDetails {
    #[serde(flatten)]
    pub version: ClientVersion,
    /// Settings for a new version that inherits from this one.
    pub starter: String,
}

#[derive(serde::Serialize)]
pub struct VersionSaved {
    pub id: String,
}

pub async fn get_version(
    State(s): State<Arc<AppState>>,
    Path((client, version)): Path<(String, String)>,
) -> Result<Json<ClientVersionDetails>, ApiErrorResponse> {
    let settings = s.core.client_version(&client, &version);
    let starter = s.core.inherit_client_version(&client, &version);
    Ok(Json(ClientVersionDetails {
        starter: starter.map_err(api_error)?,
        version: ClientVersion {
            settings: settings.map_err(api_error)?,
            version,
        },
    }))
}

pub async fn add_version(
    State(s): State<Arc<AppState>>,
    Path(client): Path<String>,
    Json(body): Json<ClientVersion>,
) -> Result<Json<VersionSaved>, ApiErrorResponse> {
    save_version(&s, &client, None, &body).await
}

pub async fn update_version(
    State(s): State<Arc<AppState>>,
    Path((client, version)): Path<(String, String)>,
    Json(body): Json<ClientVersion>,
) -> Result<Json<VersionSaved>, ApiErrorResponse> {
    save_version(&s, &client, Some(&version), &body).await
}

async fn save_version(
    s: &AppState,
    client: &str,
    old: Option<&str>,
    body: &ClientVersion,
) -> Result<Json<VersionSaved>, ApiErrorResponse> {
    let saved = s
        .core
        .save_client_version(client, old, &body.version, &body.settings)
        .await;
    let ClientProfileId(id) = saved.map_err(client_error)?;
    tracing::info!(profile_id = %id, "client version saved");
    Ok(Json(VersionSaved { id }))
}

pub async fn delete_version(
    State(s): State<Arc<AppState>>,
    Path((client, version)): Path<(String, String)>,
) -> Result<Json<serde_json::Value>, ApiErrorResponse> {
    let deleted = s.core.delete_client_version(&client, &version).await;
    deleted.map_err(client_error)?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

fn client_error(e: anyhow::Error) -> ApiErrorResponse {
    api_error(
        e.downcast()
            .unwrap_or_else(|e| SudoratioError::ClientProfileParse(e.to_string())),
    )
}

pub async fn activate(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiErrorResponse> {
    let pid = ClientProfileId::from(id.as_str());
    s.core.set_active_profile(pid).await.map_err(api_error)?;
    tracing::info!(profile_id = %id, "activate ok");
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(serde::Serialize)]
pub struct ClientSourceResponse {
    pub client: String,
    pub toml: String,
}

pub async fn source(
    State(s): State<Arc<AppState>>,
    Path(client): Path<String>,
) -> Result<Json<ClientSourceResponse>, ApiErrorResponse> {
    let toml = s.core.client_source(&client).ok_or_else(|| {
        api_error(SudoratioError::UnknownClientProfile(ClientProfileId(
            client.clone(),
        )))
    })?;
    Ok(Json(ClientSourceResponse { client, toml }))
}

pub async fn delete(
    State(s): State<Arc<AppState>>,
    Path(client): Path<String>,
) -> Result<Json<serde_json::Value>, ApiErrorResponse> {
    s.core
        .remove_user_client_doc(&client)
        .await
        .map_err(client_error)?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

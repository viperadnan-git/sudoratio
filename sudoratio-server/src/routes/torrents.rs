use std::collections::BTreeSet;
use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::multipart::MultipartError;
use axum::extract::{Multipart, Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use sudoratio_core::{
    AnnounceEvent, AnnounceQueryOverrides, ApiErrorBody, SudoratioError, TorrentFailure, TorrentId,
    TorrentQuery,
};

use crate::error::{api_error, ApiErrorResponse};
use crate::state::AppState;

fn resolve(s: &AppState, info_hash: &str) -> Result<TorrentId, ApiErrorResponse> {
    s.core
        .torrent_id_by_info_hash(info_hash)
        .ok_or_else(|| api_error(SudoratioError::TorrentNotFound))
}

#[derive(serde::Serialize)]
pub struct TorrentsPage {
    pub items: Vec<sudoratio_core::Torrent>,
    pub total: usize,
    pub offset: usize,
    pub limit: usize,
}

pub async fn list(
    State(s): State<Arc<AppState>>,
    Query(q): Query<TorrentQuery>,
) -> Json<TorrentsPage> {
    let (items, total) = s.core.list_torrents_paginated(&q);
    Json(TorrentsPage {
        items,
        total,
        offset: q.offset,
        limit: q.limit,
    })
}

pub async fn get(
    State(s): State<Arc<AppState>>,
    Path(info_hash): Path<String>,
) -> Result<Json<serde_json::Value>, ApiErrorResponse> {
    let id = resolve(&s, &info_hash)?;
    let row = s
        .core
        .get_torrent(id)
        .await
        .ok_or_else(|| api_error(SudoratioError::TorrentNotFound))?;
    Ok(Json(serde_json::to_value(&row).unwrap_or_default()))
}

#[derive(Deserialize)]
pub struct PatchBody {
    #[serde(default)]
    pub downloaded: Option<u64>,
    #[serde(default)]
    pub left: Option<u64>,
    #[serde(default)]
    pub uploaded: Option<u64>,
}

pub async fn patch(
    State(s): State<Arc<AppState>>,
    Path(info_hash): Path<String>,
    Json(body): Json<PatchBody>,
) -> Result<Json<serde_json::Value>, ApiErrorResponse> {
    let id = resolve(&s, &info_hash)?;
    s.core
        .update_torrent_transfer(id, body.downloaded, body.left, body.uploaded)
        .await
        .map_err(api_error)?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

/// Torrents an action names. A single one is a list of one.
#[derive(Deserialize)]
#[serde(transparent)]
pub struct Targets(BTreeSet<TorrentId>);

impl Targets {
    fn ids(self) -> Vec<TorrentId> {
        self.0.into_iter().collect()
    }
}

#[derive(Deserialize)]
pub struct ActionBody {
    pub info_hashes: Targets,
}

#[derive(serde::Serialize)]
pub struct ActionResult {
    pub failed: Vec<ActionFailure>,
}

#[derive(serde::Serialize)]
pub struct ActionFailure {
    pub info_hash: TorrentId,
    #[serde(flatten)]
    pub error: ApiErrorBody,
}

fn action_result(failed: Vec<TorrentFailure>) -> Json<ActionResult> {
    let failed = failed
        .into_iter()
        .map(|(info_hash, e)| ActionFailure {
            info_hash,
            error: e.to_api_body(),
        })
        .collect();
    Json(ActionResult { failed })
}

pub async fn pause(
    State(s): State<Arc<AppState>>,
    Json(body): Json<ActionBody>,
) -> Json<ActionResult> {
    action_result(s.core.pause_torrents(&body.info_hashes.ids()).await)
}

pub async fn resume(
    State(s): State<Arc<AppState>>,
    Json(body): Json<ActionBody>,
) -> Json<ActionResult> {
    action_result(s.core.resume_torrents(&body.info_hashes.ids()).await)
}

pub async fn delete(
    State(s): State<Arc<AppState>>,
    Json(body): Json<ActionBody>,
) -> Json<ActionResult> {
    action_result(s.core.remove_torrents(&body.info_hashes.ids()).await)
}

#[derive(Deserialize)]
pub struct AnnounceBody {
    pub info_hashes: Targets,
    pub event: AnnounceEvent,
    #[serde(default)]
    pub overrides: AnnounceQueryOverrides,
}

pub async fn announce(
    State(s): State<Arc<AppState>>,
    Json(body): Json<AnnounceBody>,
) -> Json<ActionResult> {
    let ids = body.info_hashes.ids();
    let failed = s
        .core
        .announce_torrents(&ids, body.event, body.overrides)
        .await;
    action_result(failed)
}

#[derive(Deserialize)]
pub struct AssignPresetBody {
    pub info_hashes: Targets,
    pub preset_id: String,
}

pub async fn assign_preset(
    State(s): State<Arc<AppState>>,
    Json(body): Json<AssignPresetBody>,
) -> Json<ActionResult> {
    let ids = body.info_hashes.ids();
    action_result(s.core.move_torrents_to_preset(&ids, &body.preset_id).await)
}

#[derive(Deserialize)]
pub struct SetClientBody {
    pub info_hashes: Targets,
    /// `null` follows the preset. Leaving it out is an error.
    #[serde(deserialize_with = "Option::deserialize")]
    pub client: Option<String>,
}

pub async fn set_client(
    State(s): State<Arc<AppState>>,
    Json(body): Json<SetClientBody>,
) -> Result<Json<ActionResult>, ApiErrorResponse> {
    let ids = body.info_hashes.ids();
    let failed = s.core.set_torrents_client(&ids, body.client).await;
    failed.map(action_result).map_err(api_error)
}

#[derive(Deserialize)]
pub struct AnnouncesQuery {
    pub limit: Option<usize>,
    pub before: Option<i64>,
    pub after: Option<i64>,
}

#[derive(serde::Serialize)]
pub struct AnnouncesPage {
    pub items: Vec<sudoratio_core::StoredAnnounce>,
    pub total: usize,
}

pub async fn announces(
    State(s): State<Arc<AppState>>,
    Path(info_hash): Path<String>,
    Query(q): Query<AnnouncesQuery>,
) -> Result<Json<AnnouncesPage>, ApiErrorResponse> {
    let _id = resolve(&s, &info_hash)?;
    let limit = q.limit.unwrap_or(50).min(200);
    let core = s.core.clone();
    let hash = info_hash.clone();
    let (items, total) =
        tokio::task::spawn_blocking(move || core.read_announces(&hash, limit, q.before, q.after))
            .await
            .map_err(|e| api_error(SudoratioError::Io(e.to_string())))?
            .map_err(|e| api_error(SudoratioError::Io(e.to_string())))?;
    Ok(Json(AnnouncesPage { items, total }))
}

/// Largest upload accepted by [`add`].
pub const MAX_UPLOAD_BYTES: usize = 32 * 1024 * 1024;

fn upload_error(e: MultipartError) -> ApiErrorResponse {
    let status = e.status();
    let (code, message) = if status == StatusCode::PAYLOAD_TOO_LARGE {
        (
            "upload_too_large",
            format!(
                "This file is too large. The limit is {} MB",
                MAX_UPLOAD_BYTES / (1024 * 1024)
            ),
        )
    } else {
        (
            "invalid_upload",
            format!("Could not read the upload: {}", e.body_text()),
        )
    };
    tracing::warn!(code, error = %e.body_text(), "upload rejected");
    (status, Json(ApiErrorBody { code, message }))
}

pub async fn add(State(s): State<Arc<AppState>>, mut multipart: Multipart) -> Response {
    let mut file_bytes: Option<Bytes> = None;
    let mut download_before_seed = false;
    let mut preset_id: Option<String> = None;
    let mut client: Option<String> = None;

    loop {
        let field = match multipart.next_field().await {
            Ok(Some(f)) => f,
            Ok(None) => break,
            Err(e) => return upload_error(e).into_response(),
        };
        match field.name() {
            Some("file") => match field.bytes().await {
                Ok(b) => file_bytes = Some(b),
                Err(e) => return upload_error(e).into_response(),
            },
            Some("download_before_seed") => match field.text().await {
                Ok(t) => download_before_seed = matches!(t.as_str(), "true" | "1" | "on"),
                Err(e) => return upload_error(e).into_response(),
            },
            Some("preset_id") => {
                if let Ok(t) = field.text().await {
                    if !t.is_empty() {
                        preset_id = Some(t);
                    }
                }
            }
            Some("client") => match field.text().await {
                Ok(t) => client = Some(t).filter(|t| !t.is_empty()),
                Err(e) => return upload_error(e).into_response(),
            },
            _ => {}
        }
    }

    let Some(bytes) = file_bytes.filter(|b| !b.is_empty()) else {
        let body = ApiErrorBody {
            code: "invalid_upload",
            message: "The upload has no file, or the file is empty".into(),
        };
        return (StatusCode::BAD_REQUEST, Json(body)).into_response();
    };
    let mut meta = match sudoratio_core::parse_metainfo(&bytes) {
        Ok(m) => m,
        Err(e) => return crate::error::api_error(e).into_response(),
    };
    meta.download_before_seed = download_before_seed;

    let info_hash = meta.info_hash.clone();
    match s
        .core
        .add_torrent_metainfo_with(meta, preset_id.as_deref(), client)
        .await
    {
        Ok(_id) => Json(serde_json::json!({ "info_hash": info_hash })).into_response(),
        Err(e) => crate::error::api_error(e).into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::extract::{FromRequest, Request};

    async fn read_error(body: Vec<u8>) -> ApiErrorResponse {
        let req = Request::builder()
            .header("content-type", "multipart/form-data; boundary=x")
            .body(Body::from(body))
            .unwrap();
        let mut form = Multipart::from_request(req, &()).await.unwrap();
        upload_error(match form.next_field().await {
            Ok(field) => field.unwrap().bytes().await.unwrap_err(),
            Err(e) => e,
        })
    }

    #[tokio::test]
    async fn upload_errors_say_what_went_wrong() {
        let mut body = b"--x\r\ncontent-disposition: form-data; name=\"file\"\r\n\r\n".to_vec();
        body.extend_from_slice(b"cut off");
        let (status, Json(err)) = read_error(body.clone()).await;
        assert_eq!(
            (status, err.code),
            (StatusCode::BAD_REQUEST, "invalid_upload")
        );

        // Past axum's 2 MB default, which applies without a route limit.
        body.resize(3 * 1024 * 1024, 0);
        let (status, Json(err)) = read_error(body).await;
        assert_eq!(
            (status, err.code),
            (StatusCode::PAYLOAD_TOO_LARGE, "upload_too_large")
        );
    }
}

use crate::torrent::ClientProfileId;
use serde::Serialize;
use thiserror::Error;

/// Stable machine-oriented code for HTTP APIs (paired with a human `message`).
#[derive(Debug, Clone, Serialize)]
pub struct ApiErrorBody {
    pub code: &'static str,
    pub message: String,
}

#[derive(Debug, Error)]
pub enum SudoratioError {
    #[error("Could not read or write data: {0}")]
    Io(String),
    #[error("Invalid JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    ClientProfileParse(String),
    #[error("There is no client \"{}\"", .0.0)]
    UnknownClientProfile(ClientProfileId),
    #[error("\"{}\" is built in and can't be changed. Use a different name for yours", .0.0)]
    ProfileImmutable(ClientProfileId),
    #[error("There is already a client \"{0}\"")]
    ClientExists(String),
    #[error("There is already a version {0}")]
    VersionExists(String),
    #[error("No client is active")]
    NoActiveClientProfile,
    #[error("Torrent not found")]
    TorrentNotFound,
    #[error("Preset not found")]
    PresetNotFound,
    #[error("This torrent is already added ({0})")]
    TorrentAlreadyExists(String),
    #[error("Torrent is not downloading or seeding")]
    TorrentNotActive,
    #[error("Torrent has no metadata, so it can't announce")]
    TorrentNoMetainfo,
    #[error("Torrent has no HTTP trackers")]
    NoHttpTrackers,
    #[error("Torrent has no tracker URL")]
    MissingAnnounceUrl,
    #[error("Seeding is already running")]
    SeedingAlreadyRunning,
    #[error("The server is shutting down")]
    EngineShuttingDown,
    #[error("Could not announce: {0}")]
    AnnounceHttp(String),
    #[error("Tracker refused: {0}")]
    TrackerFailure(String),
    #[error("Tracker sent an invalid response: {0}")]
    TrackerBencode(String),
    #[error("{0}")]
    PlaceholderBuild(String),
    #[error("That preset uses a different client. To switch, delete the torrent and add it again under that preset")]
    PresetClientMismatch,
}

impl SudoratioError {
    #[inline]
    pub fn api_code(&self) -> &'static str {
        match self {
            Self::Io(_) => "io",
            Self::Json(_) => "json",
            Self::ClientProfileParse(_) => "profile_parse",
            Self::UnknownClientProfile(_) => "unknown_profile",
            Self::ProfileImmutable(_) => "profile_immutable",
            Self::ClientExists(_) => "client_exists",
            Self::VersionExists(_) => "version_exists",
            Self::NoActiveClientProfile => "no_active_profile",
            Self::TorrentNotFound => "torrent_not_found",
            Self::PresetNotFound => "preset_not_found",
            Self::TorrentAlreadyExists(_) => "torrent_already_exists",
            Self::TorrentNotActive => "torrent_not_active",
            Self::TorrentNoMetainfo => "torrent_no_metainfo",
            Self::NoHttpTrackers => "no_http_trackers",
            Self::MissingAnnounceUrl => "missing_announce_url",
            Self::SeedingAlreadyRunning => "seeding_already_running",
            Self::EngineShuttingDown => "engine_shutting_down",
            Self::AnnounceHttp(_) => "announce_http",
            Self::TrackerFailure(_) => "tracker_failure",
            Self::TrackerBencode(_) => "tracker_bencode",
            Self::PlaceholderBuild(_) => "placeholder_build",
            Self::PresetClientMismatch => "preset_client_mismatch",
        }
    }

    pub fn to_api_body(&self) -> ApiErrorBody {
        ApiErrorBody {
            code: self.api_code(),
            message: self.to_string(),
        }
    }
}

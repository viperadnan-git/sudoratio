//! Public-API impl block for [`Engine`]. The struct itself lives in [`crate::state`].

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use dashmap::DashMap;
use parking_lot::Mutex as PlMutex;
use tokio::sync::Mutex;

use crate::announce::route::Route;
use crate::bandwidth::BandwidthDispatcher;
use crate::config::{EngineConfig, DEFAULT_CLIENT};
use crate::error::SudoratioError;
use crate::persistence::Persistence;
use crate::preset::{
    Preset, PresetError, PresetPolicy, PresetPolicyUpdate, PresetRegistry, PresetRollup,
};
use crate::profile::{self, ClientProfileSpec};
use crate::scheduler;
use crate::state::{ClientProfileRecord, Engine, SeedingState};
use crate::torrent::{
    AnnounceEvent, AnnounceOutcome, AnnounceQueryOverrides, AnnounceTrace, ClientProfileId,
    ClientProfileSummary, HealthStatus, MetainfoTorrent, SeedingStatus, StopReason, StoredAnnounce,
    Torrent, TorrentEntry, TorrentId, TorrentMutable, TorrentQuery, TorrentSort, TorrentState,
};
use crate::wire::handshake::Handshake;

impl Engine {
    /// Open or create persistence at `data_dir/session.sqlite3`, restore presets and
    /// torrents, register bundled + user client profiles, and start the orchestrator.
    /// `data_dir = None` returns an in-memory-only engine (tests).
    pub async fn new(config: EngineConfig, data_dir: Option<PathBuf>) -> anyhow::Result<Arc<Self>> {
        let db = match data_dir.as_ref() {
            Some(dir) => {
                std::fs::create_dir_all(dir)?;
                tokio::fs::create_dir_all(dir.join(crate::profile_store::SUBDIR)).await?;
                let p = dir.join("session.sqlite3");
                let p_clone = p.clone();
                let db = tokio::task::spawn_blocking(move || Persistence::open(p_clone.as_path()))
                    .await??;
                tracing::info!(path = %p.display(), "session sqlite ready");
                db
            }
            None => Persistence::open_in_memory()?,
        };
        let inner = build_engine(config, db, data_dir)?;
        inner.bootstrap().await?;
        let loop_inner = inner.clone();
        let task = tokio::spawn(async move { scheduler::run_loop(loop_inner).await });
        if let Ok(mut g) = inner.seeding_task.try_lock() {
            *g = Some(task);
        }
        Ok(inner)
    }

    /// Pure in-memory engine. No persistence; suitable for tests.
    pub fn new_in_memory(config: EngineConfig) -> Arc<Self> {
        let db = Persistence::open_in_memory().expect(":memory: SQLite open");
        let inner = build_engine(config, db, None).expect("in-memory engine bootstrap");
        inner.presets.ensure_default();
        let snap = inner.presets.list()[0].snapshot();
        let _ = inner.db.save_preset(&snap);
        let loop_inner = inner.clone();
        let task = tokio::spawn(async move { scheduler::run_loop(loop_inner).await });
        if let Ok(mut g) = inner.seeding_task.try_lock() {
            *g = Some(task);
        }
        inner
    }

    /// Restore presets + torrents from SQLite, register bundled and user client docs.
    async fn bootstrap(self: &Arc<Self>) -> anyhow::Result<()> {
        let presets = {
            let db = self.db.clone();
            tokio::task::spawn_blocking(move || db.read_presets()).await??
        };
        if presets.is_empty() {
            self.presets.ensure_default();
            let snap = self.presets.list()[0].snapshot();
            let db = self.db.clone();
            tokio::task::spawn_blocking(move || db.save_preset(&snap)).await??;
        } else {
            for p in presets {
                self.presets.insert(crate::preset::Preset::from_snapshot(p));
            }
            self.presets.ensure_default();
        }

        for (client, toml) in profile::BUNDLED_CLIENTS {
            if let Err(e) = self.register_builtin_client(toml).await {
                tracing::warn!(client = %client, error = %e, "bundled client load failed");
            }
        }
        if let Some(dir) = self.data_dir.as_ref() {
            match crate::profile_store::read_all(dir).await {
                Ok(items) => {
                    for (path, toml) in items {
                        if let Err(e) = self.insert_client_doc(&toml, false, true) {
                            tracing::warn!(path = %path.display(), error = %e, "skipping invalid user client doc");
                        }
                    }
                }
                Err(e) => tracing::warn!(error = %e, "failed to scan user client profiles"),
            }
        }
        for preset in self.presets_with_missing_profile() {
            let profile = preset.policy.load().client_profile_id.clone();
            tracing::warn!(preset = %preset.id, ?profile, "preset client profile unavailable; using default");
        }
        let default = &self.config.load().default_client;
        if !self.has_client(default) {
            tracing::warn!(client = %default, fallback = DEFAULT_CLIENT, "default client unavailable");
        }

        let torrents = {
            let db = self.db.clone();
            tokio::task::spawn_blocking(move || db.read_torrents()).await??
        };
        for t in torrents {
            let preset_id = t.preset_id.clone();
            if let Err(e) = self.restore_torrent_with_preset(t, Some(&preset_id)).await {
                tracing::warn!(error = %e, "restore_torrent skipped");
            }
        }
        Ok(())
    }

    /// A preset's pinned profile, if registered. Otherwise the default client applies; the pin
    /// is kept so it works again once its client doc is repaired.
    pub(crate) fn usable_pin(&self, policy: &PresetPolicy) -> Option<String> {
        policy
            .client_profile_id
            .clone()
            .filter(|id| self.has_client(id))
    }

    /// Presets whose pinned profile is not registered.
    fn presets_with_missing_profile(&self) -> Vec<Arc<Preset>> {
        let mut presets = self.presets.list();
        presets.retain(|p| {
            let policy = p.policy.load();
            policy.client_profile_id.is_some() && self.usable_pin(&policy).is_none()
        });
        presets
    }

    fn has_client(&self, id: &str) -> bool {
        self.profiles.contains_key(&ClientProfileId::from(id))
    }

    /// The saved default client. The built-in one stands in while its file is broken.
    pub fn default_client(&self) -> Option<ClientProfileId> {
        let saved = self.config.load().default_client.clone();
        let ids = [saved, DEFAULT_CLIENT.to_string()];
        ids.into_iter()
            .find(|id| self.has_client(id))
            .map(ClientProfileId)
    }

    /// The client a torrent should have: its own, else its preset's, else the default.
    fn chosen_client(
        &self,
        own: Option<&String>,
        policy: &PresetPolicy,
    ) -> Option<ClientProfileId> {
        let own = own.filter(|id| self.has_client(id)).cloned();
        let chosen = own.or_else(|| self.usable_pin(policy));
        chosen
            .map(ClientProfileId)
            .or_else(|| self.default_client())
    }

    /// Give the torrent its chosen client, with a new identity. While the tracker is owed a
    /// `stopped` it keeps the old one: returns true if the caller has to stop it first.
    pub(crate) fn adopt_client(&self, e: &TorrentEntry) -> bool {
        let policy = e.policy_snapshot();
        let mut s = e.state.lock();
        let chosen = self
            .chosen_client(s.own_client.as_ref(), &policy)
            .and_then(|id| self.profiles.get(&id).map(|r| r.spec.clone()));
        let (Some(old), Some(new)) = (&s.client, &chosen) else {
            s.client = chosen;
            return false;
        };
        if !Arc::ptr_eq(old, new) && !old.looks_like(new) {
            if s.announced || s.leaving {
                return s.announced;
            }
            if let Some(hash) = &e.info_hash_bytes {
                self.identities.forget_info_hash(hash);
            }
            s.tracker_key = None;
            s.tracker_ids.clear();
            s.scrape = Default::default();
            e.mark_dirty();
        }
        s.client = chosen;
        false
    }

    /// Call after anything that can change a torrent's client. The active ones that got another
    /// send `stopped` as the old client, then `started` as the new one.
    async fn switch_clients(self: &Arc<Self>) {
        let mut ids: Vec<TorrentId> = self
            .torrents
            .iter()
            .filter(|e| self.adopt_client(e))
            .map(|e| *e.key())
            .collect();
        ids.retain(|&id| scheduler::slots::leave_swarm(self, id, TorrentState::Queued));
        let inner = self.clone();
        run_to_end(async move { inner.settle(ids).await }).await;
    }

    /// The client of every torrent without one of its own.
    fn followed_clients(&self) -> Vec<(TorrentId, ClientProfileId)> {
        self.torrents
            .iter()
            .filter_map(|e| {
                let own = e.state.lock().own_client.clone();
                if own.is_some() {
                    return None;
                }
                let client = self.chosen_client(None, &e.policy_snapshot())?;
                Some((*e.key(), client))
            })
            .collect()
    }

    /// Make the client a torrent had before a change its own, where the change gave it another.
    fn keep_clients(&self, before: Vec<(TorrentId, ClientProfileId)>) {
        for (tid, client) in before {
            let Some(e) = self.torrents.get(&tid) else {
                continue;
            };
            let now = self.chosen_client(None, &e.policy_snapshot());
            if now.as_ref() != Some(&client) {
                e.with_state(|s| {
                    s.own_client.get_or_insert(client.0);
                });
            }
        }
    }

    /// Choose a client for these torrents only. `None` lets them follow their preset again.
    pub async fn set_torrents_client(
        self: &Arc<Self>,
        ids: &[TorrentId],
        client: Option<String>,
    ) -> Result<Vec<TorrentFailure>, SudoratioError> {
        if let Some(id) = client.as_ref().filter(|id| !self.has_client(id)) {
            return Err(SudoratioError::UnknownClientProfile(id.as_str().into()));
        }
        let (ids, failed) = self.known(ids);
        for id in ids {
            if let Some(e) = self.torrents.get(&id) {
                e.with_state(|s| s.own_client = client.clone());
            }
        }
        self.switch_clients().await;
        Ok(failed)
    }

    /// Snapshot of the live engine config. Held by `Arc`; cheap to clone.
    pub fn current_config(&self) -> Arc<EngineConfig> {
        self.config.load_full()
    }

    /// Bound peer-listener port; `0` if not bound.
    pub fn peer_listener_port(&self) -> u16 {
        self.listening_port.load(Ordering::Relaxed)
    }

    /// Port the engine announces: `cfg.announce_port` → bound peer-port → [`crate::DEFAULT_ANNOUNCE_PORT`].
    pub fn resolved_announce_port(&self) -> u16 {
        if let Some(p) = self.config.load().announce_port {
            return p;
        }
        let bound = self.listening_port.load(Ordering::Relaxed);
        if bound != 0 {
            bound
        } else {
            crate::DEFAULT_ANNOUNCE_PORT
        }
    }

    /// Apply a new infra config and persist `config.json`. Per-preset policy lives separately.
    /// With `keep_clients`, a new default client is for new torrents only.
    pub async fn update_config(
        self: &Arc<Self>,
        cfg: EngineConfig,
        keep_clients: bool,
    ) -> anyhow::Result<()> {
        let new_default = cfg.default_client != self.config.load().default_client;
        if new_default && !self.has_client(&cfg.default_client) {
            let id = ClientProfileId(cfg.default_client);
            return Err(SudoratioError::UnknownClientProfile(id).into());
        }
        let before = if new_default && keep_clients {
            self.followed_clients()
        } else {
            Vec::new()
        };
        let saved = self.store_config(cfg).await;
        if new_default {
            self.keep_clients(before);
            self.switch_clients().await;
        }
        self.orchestrator_notify.notify_one();
        saved
    }

    async fn store_config(&self, cfg: EngineConfig) -> anyhow::Result<()> {
        self.config.store(Arc::new(cfg.clone()));
        if let Some(dir) = self.data_dir.clone() {
            tokio::task::spawn_blocking(move || {
                crate::config_io::save(&dir.join("config.json"), &cfg)
            })
            .await??;
        }
        Ok(())
    }

    /// Snapshot list of all presets (sorted: default first, then by id).
    pub fn list_presets(&self) -> Vec<Arc<Preset>> {
        self.presets.list()
    }

    pub fn get_preset(&self, id: &str) -> Option<Arc<Preset>> {
        self.presets.get(id)
    }

    /// A preset may keep a client that is missing, but not choose one.
    fn check_new_client(
        &self,
        new: Option<&String>,
        old: Option<&String>,
    ) -> Result<(), PresetError> {
        match new.filter(|id| new != old && !self.has_client(id)) {
            Some(id) => Err(PresetError::UnknownClient(id.clone())),
            None => Ok(()),
        }
    }

    pub async fn create_preset(
        &self,
        id: Option<String>,
        name: String,
        color: String,
        policy: PresetPolicy,
    ) -> Result<Arc<Preset>, PresetError> {
        self.check_new_client(policy.client_profile_id.as_ref(), None)?;
        let preset = self.presets.create(id, name, color, policy)?;
        self.persist_preset(&preset);
        Ok(preset)
    }

    pub async fn rename_preset(
        &self,
        id: &str,
        name: Option<String>,
        color: Option<String>,
    ) -> Result<Arc<Preset>, PresetError> {
        let preset = self.presets.update_name_color(id, name, color)?;
        self.persist_preset(&preset);
        Ok(preset)
    }

    fn persist_preset(&self, preset: &Arc<Preset>) {
        let snap = preset.snapshot();
        self.db
            .queue("save_preset", move |db| db.save_preset(&snap));
    }

    /// Queue a save of a torrent, with the announce that changed it. Call it while holding the
    /// `torrents` reference to `e`, so a removal cannot queue its delete before this save.
    pub(crate) fn queue_save(
        &self,
        tid: TorrentId,
        e: &TorrentEntry,
        trace: Option<AnnounceTrace>,
    ) {
        // Cleared before the snapshot, so later changes set it again.
        e.clear_dirty();
        let row = self.torrent_snapshot(tid, e);
        let dirty = e.dirty.clone();
        self.db.queue("save_torrent", move |db| {
            db.save_torrent(&row)
                .inspect_err(|_| dirty.store(true, Ordering::Release))?;
            match trace {
                Some(trace) => db.append_announce(&tid.to_string(), &trace),
                None => Ok(()),
            }
        });
    }

    /// Save every torrent changed since it was last saved.
    pub(crate) fn persist_dirty(&self) {
        for r in self.torrents.iter() {
            if r.value().dirty.load(Ordering::Acquire) {
                self.queue_save(*r.key(), r.value(), None);
            }
        }
    }

    /// Live-apply a policy patch. All torrents using this preset see the new caps on next
    /// bandwidth tick; if upload/download bounds changed, the bandwidth dispatcher is also
    /// re-synced for those torrents immediately. If `max_active_torrents` decreased, the
    /// scheduler will demote excess; if it increased, queued torrents may promote. With
    /// `keep_clients`, a new client is for new torrents only.
    pub async fn update_preset_policy(
        self: &Arc<Self>,
        id: &str,
        patch: PresetPolicyUpdate,
        keep_clients: bool,
    ) -> Result<Arc<Preset>, PresetError> {
        let prev_policy = self
            .presets
            .get(id)
            .map(|p| (*p.policy.load_full()).clone());
        if let Some(client) = &patch.client_profile_id {
            let old = prev_policy.as_ref();
            let old = old.and_then(|p| p.client_profile_id.as_ref());
            self.check_new_client(client.as_ref(), old)?;
        }
        let before = if keep_clients && patch.client_profile_id.is_some() {
            self.followed_clients()
        } else {
            Vec::new()
        };
        let preset = self.presets.apply_policy(id, patch)?;
        let new_policy = (*preset.policy.load_full()).clone();
        let bounds_changed = prev_policy.as_ref().is_some_and(|p| {
            p.min_upload_speed != new_policy.min_upload_speed
                || p.max_upload_speed != new_policy.max_upload_speed
                || p.min_download_speed != new_policy.min_download_speed
                || p.max_download_speed != new_policy.max_download_speed
        });
        let profile_changed = prev_policy
            .as_ref()
            .map(|p| p.client_profile_id != new_policy.client_profile_id)
            .unwrap_or(false);
        if bounds_changed {
            let ids: Vec<TorrentId> = self
                .torrents
                .iter()
                .filter(|r| r.value().preset_id() == id)
                .map(|r| *r.key())
                .collect();
            for tid in ids {
                self.bandwidth.sync_torrent_to_policy(tid, &self.torrents);
            }
        }
        if prev_policy.is_some_and(|p| p.proxy != new_policy.proxy) {
            self.drop_unused_routes();
        }
        self.orchestrator_notify.notify_one();
        self.persist_preset(&preset);
        if profile_changed {
            self.keep_clients(before);
            self.switch_clients().await;
        } else {
            scheduler::try_fill_slots(self).await;
        }
        Ok(preset)
    }

    /// Delete a non-default preset. Torrents previously assigned to it are reassigned to
    /// `reassign_to` (or to `default` when `reassign_to` is `None`).
    pub async fn delete_preset(
        self: &Arc<Self>,
        id: &str,
        reassign_to: Option<&str>,
    ) -> Result<(), PresetError> {
        if id == crate::preset::DEFAULT_PRESET_ID {
            return Err(PresetError::DeleteDefault);
        }
        let target_id = reassign_to.unwrap_or(crate::preset::DEFAULT_PRESET_ID);
        if self.presets.get(target_id).is_none() {
            return Err(PresetError::NotFound(target_id.into()));
        }
        let affected: Vec<TorrentId> = self
            .torrents
            .iter()
            .filter(|r| r.value().preset_id() == id)
            .map(|r| *r.key())
            .collect();

        for (tid, e) in self.move_torrents_to_preset(&affected, target_id).await {
            tracing::warn!(torrent_id = %tid, error = %e, "preset reassign failed");
        }
        self.presets.remove(id)?;
        self.drop_unused_routes();
        let id_owned = id.to_string();
        self.db
            .queue("delete_preset", move |db| db.delete_preset(&id_owned));
        Ok(())
    }

    /// Move torrents to another preset. Like every list action, it does what it can and returns
    /// the torrents it could not change.
    pub async fn move_torrents_to_preset(
        self: &Arc<Self>,
        ids: &[TorrentId],
        new_preset_id: &str,
    ) -> Vec<TorrentFailure> {
        let (inner, ids, preset_id) = (self.clone(), ids.to_vec(), new_preset_id.to_string());
        run_to_end(async move {
            let mut failed = Vec::new();
            let mut stopped = Vec::new();
            for id in ids {
                match scheduler::slots::move_torrent_to_preset(&inner, id, &preset_id) {
                    Ok(true) => stopped.push(id),
                    Ok(false) => {}
                    Err(e) => failed.push((id, e)),
                }
            }
            inner.settle(stopped).await;
            failed
        })
        .await
    }

    /// Second half of a list action: refill the freed slots, save, then announce the torrents
    /// that stopped. Those may start again only after that, so fill and save once more. Many of
    /// them don't start all at once.
    pub(crate) async fn settle(self: &Arc<Self>, stopped: Vec<TorrentId>) {
        scheduler::try_fill_slots(self).await;
        self.persist_dirty();
        if !stopped.is_empty() {
            let jitter = (stopped.len() as u64 - 1).min(Self::RESTORE_STARTED_JITTER_SECS);
            scheduler::slots::announce_all_stopped(self, stopped).await;
            scheduler::try_fill_slots_with_jitter(self, jitter).await;
            self.persist_dirty();
        }
    }

    /// Split off the ids that are not in the engine.
    fn known(&self, ids: &[TorrentId]) -> (Vec<TorrentId>, Vec<TorrentFailure>) {
        let (known, unknown): (Vec<_>, Vec<_>) =
            ids.iter().partition(|id| self.torrents.contains_key(id));
        let failed = unknown
            .into_iter()
            .map(|id| (id, SudoratioError::TorrentNotFound))
            .collect();
        (known, failed)
    }

    /// Register a user client doc and save it to `<data_dir>/clients/<client>.toml`. Every version
    /// becomes `client@version`, replacing the user's earlier versions of that client.
    async fn register_user_client_doc(
        self: &Arc<Self>,
        toml_str: &str,
    ) -> anyhow::Result<Vec<ClientProfileId>> {
        let ids = self.store_client_doc(toml_str).await?;
        self.switch_clients().await;
        Ok(ids)
    }

    /// The caller must [`Self::switch_clients`] afterwards.
    async fn store_client_doc(&self, toml_str: &str) -> anyhow::Result<Vec<ClientProfileId>> {
        let client = profile::parse_client_doc(toml_str)?.client;
        crate::profile_store::validate_client(&client)?;
        let specs = self.resolve_client_doc(toml_str, false, false)?;
        // Saved first: if that fails, the versions in use stay as they are.
        if let Some(dir) = self.data_dir.clone() {
            crate::profile_store::save(&dir, &client, toml_str).await?;
        }
        Ok(self.replace_versions(&client, toml_str, specs, false))
    }

    /// Save a new client. Its name must be free.
    pub async fn create_client(
        self: &Arc<Self>,
        toml_str: &str,
    ) -> anyhow::Result<Vec<ClientProfileId>> {
        let _guard = self.client_edits.lock().await;
        let client = profile::parse_client_doc(toml_str)?.client;
        if self.source_layer(&client, true).is_some() {
            return Err(SudoratioError::ProfileImmutable(ClientProfileId(client)).into());
        }
        if self.source_layer(&client, false).is_some() {
            return Err(SudoratioError::ClientExists(client).into());
        }
        self.refuse_unloaded_file(&client)?;
        self.register_user_client_doc(toml_str).await
    }

    /// A file that could not be loaded must not be overwritten: it may hold the user's versions.
    fn refuse_unloaded_file(&self, client: &str) -> Result<(), SudoratioError> {
        let Some(dir) = &self.data_dir else {
            return Ok(());
        };
        let path = crate::profile_store::path_for(dir, client);
        if path.exists() {
            return Err(SudoratioError::ClientProfileParse(format!(
                "{} exists but could not be loaded. Fix it and restart, or delete it. The server log says what is wrong",
                path.display()
            )));
        }
        Ok(())
    }

    /// Replace the whole file of a client that is entirely the user's.
    pub async fn replace_client(
        self: &Arc<Self>,
        client: &str,
        toml_str: &str,
    ) -> anyhow::Result<Vec<ClientProfileId>> {
        let _guard = self.client_edits.lock().await;
        self.own_source(client)?;
        if profile::parse_client_doc(toml_str)?.client != client {
            return Err(SudoratioError::ClientProfileParse(format!(
                "Keep `client = {client:?}`. To use another name, duplicate the client"
            ))
            .into());
        }
        self.register_user_client_doc(toml_str).await
    }

    fn own_source(&self, client: &str) -> Result<Arc<str>, SudoratioError> {
        let id = || ClientProfileId(client.to_string());
        if self.source_layer(client, true).is_some() {
            return Err(SudoratioError::ProfileImmutable(id()));
        }
        self.source_layer(client, false)
            .ok_or_else(|| SudoratioError::UnknownClientProfile(id()))
    }

    /// The user's file that holds `version`, unless it is built in or missing.
    fn source_of_own_version(
        &self,
        client: &str,
        version: &str,
    ) -> Result<Arc<str>, SudoratioError> {
        let id = ClientProfileId::new(client, version);
        match self.profiles.get(&id).map(|r| r.value().clone()) {
            Some(r) if r.bundled => Err(SudoratioError::ProfileImmutable(id)),
            Some(r) => Ok(r.source.clone()),
            None => Err(SudoratioError::UnknownClientProfile(id)),
        }
    }

    /// The settings of a version, as TOML without its header, and settings for a new version
    /// that inherits from it.
    pub fn client_version(
        &self,
        client: &str,
        version: &str,
    ) -> Result<(String, String), SudoratioError> {
        let id = ClientProfileId::new(client, version);
        let source = self.profiles.get(&id).map(|r| r.source.clone());
        let settings = match source {
            Some(source) => profile::edit::read_version(&source, version)?,
            None => None,
        };
        let settings = settings.ok_or(SudoratioError::UnknownClientProfile(id))?;
        let starter = profile::edit::inherit_version(version, &settings)?;
        Ok((settings, starter))
    }

    /// Add a version to a client, or with `old`, change that version. Whatever uses a
    /// version follows it to a new number.
    pub async fn save_client_version(
        self: &Arc<Self>,
        client: &str,
        old: Option<&str>,
        version: &str,
        settings: &str,
    ) -> anyhow::Result<ClientProfileId> {
        let _guard = self.client_edits.lock().await;
        let version = version.trim();
        if version.is_empty() {
            return Err(SudoratioError::ClientProfileParse("Enter a version".into()).into());
        }
        let source = match old {
            Some(old) => self.source_of_own_version(client, old)?,
            None => match self.source_layer(client, false) {
                Some(s) => s,
                None if self.source_layer(client, true).is_some() => {
                    self.refuse_unloaded_file(client)?;
                    format!("client = {client:?}\n").into()
                }
                None => {
                    let id = ClientProfileId(client.to_string());
                    return Err(SudoratioError::UnknownClientProfile(id).into());
                }
            },
        };
        let id = ClientProfileId::new(client, version);
        if old != Some(version) && self.profiles.contains_key(&id) {
            return Err(SudoratioError::VersionExists(version.into()).into());
        }
        let toml = profile::edit::write_version(&source, old, version, settings)?;

        let old_id = old.map(|v| ClientProfileId::new(client, v));
        let stored = self.store_client_doc(&toml).await;
        if let (Ok(_), Some(old_id)) = (&stored, old_id) {
            self.repin(|pin| pin == old_id.0, Some(&id.0)).await;
        }
        self.switch_clients().await;
        stored.map(|_| id)
    }

    /// Delete one of the user's versions, and the client file with the last one. Presets
    /// that used it go back to the default client, and torrents to that of their preset.
    pub async fn delete_client_version(
        self: &Arc<Self>,
        client: &str,
        version: &str,
    ) -> anyhow::Result<()> {
        let _guard = self.client_edits.lock().await;
        let source = self.source_of_own_version(client, version)?;
        let rest = profile::edit::remove_version(&source, version)?;
        match rest.filter(|toml| self.has_own_versions(toml)) {
            Some(toml) => {
                let stored = self.store_client_doc(&toml).await;
                if stored.is_ok() {
                    let id = ClientProfileId::new(client, version);
                    self.repin(|pin| pin == id.0, None).await;
                }
                self.switch_clients().await;
                stored?;
            }
            None => {
                self.remove_client_file(client).await?;
            }
        }
        Ok(())
    }

    /// Whether a client file has versions that are not built in.
    fn has_own_versions(&self, toml: &str) -> bool {
        profile::parse_client_doc(toml).is_ok_and(|doc| {
            doc.versions.keys().any(|v| {
                let id = ClientProfileId::new(&doc.client, v);
                self.profiles.get(&id).is_none_or(|r| !r.bundled)
            })
        })
    }

    /// Remove a user client doc and its file, and unpin whatever used one of its versions.
    pub async fn remove_user_client_doc(self: &Arc<Self>, client: &str) -> anyhow::Result<()> {
        let _guard = self.client_edits.lock().await;
        self.remove_client_file(client).await
    }

    /// The caller must hold `client_edits`.
    async fn remove_client_file(self: &Arc<Self>, client: &str) -> anyhow::Result<()> {
        // Deleted first: if that fails, the client stays as it is.
        let file_deleted = match &self.data_dir {
            Some(dir) => crate::profile_store::delete(dir, client).await?,
            None => false,
        };
        let removed = match self.remove_client(client) {
            // The file exists but none of it could be loaded.
            Err(_) if file_deleted => Vec::new(),
            r => r?,
        };

        self.repin(|pin| removed.iter().any(|id| id.0 == pin), None)
            .await;
        self.switch_clients().await;
        Ok(())
    }

    /// Point the torrents, presets and default client whose pin matches at `to`, or unpin them.
    /// The caller must [`Self::switch_clients`] afterwards.
    async fn repin(&self, matches: impl Fn(&str) -> bool, to: Option<&str>) {
        let affected: Vec<String> = self
            .presets
            .list()
            .into_iter()
            .filter(|p| {
                p.policy
                    .load()
                    .client_profile_id
                    .as_deref()
                    .is_some_and(&matches)
            })
            .map(|p| p.id.clone())
            .collect();
        for preset_id in affected {
            let _ = self
                .presets
                .apply_policy(
                    &preset_id,
                    PresetPolicyUpdate {
                        client_profile_id: Some(to.map(str::to_string)),
                        ..Default::default()
                    },
                )
                .map(|preset| self.persist_preset(&preset));
        }
        for e in self.torrents.iter() {
            let used = e.state.lock().own_client.as_deref().is_some_and(&matches);
            if used {
                e.with_state(|s| s.own_client = to.map(str::to_string));
            }
        }
        let mut cfg = (*self.current_config()).clone();
        if matches(&cfg.default_client) {
            cfg.default_client = to.unwrap_or(DEFAULT_CLIENT).to_string();
            if let Err(e) = self.store_config(cfg).await {
                tracing::warn!(error = %e, "default client not saved");
            }
        }
    }

    /// Announce history, newest first, strictly between the `after` and `before` cursors.
    pub fn read_announces(
        &self,
        info_hash: &str,
        limit: usize,
        before: Option<i64>,
        after: Option<i64>,
    ) -> anyhow::Result<(Vec<StoredAnnounce>, usize)> {
        self.db.read_announces(info_hash, limit, before, after)
    }

    /// Register a bundled (read-only) client doc. Server's startup seeder uses this.
    pub async fn register_builtin_client(
        &self,
        toml_str: &str,
    ) -> Result<Vec<ClientProfileId>, SudoratioError> {
        self.insert_client_doc(toml_str, true, false)
    }

    fn insert_client_doc(
        &self,
        toml_str: &str,
        bundled: bool,
        skip_invalid: bool,
    ) -> Result<Vec<ClientProfileId>, SudoratioError> {
        let client = profile::parse_client_doc(toml_str)?.client;
        let specs = self.resolve_client_doc(toml_str, bundled, skip_invalid)?;
        Ok(self.replace_versions(&client, toml_str, specs, bundled))
    }

    /// The versions of a client file, without those that are built in by now. With
    /// `skip_invalid`, those that do not resolve are skipped too, instead of rejecting the file.
    fn resolve_client_doc(
        &self,
        toml_str: &str,
        bundled: bool,
        skip_invalid: bool,
    ) -> Result<Vec<ClientProfileSpec>, SudoratioError> {
        let doc = profile::parse_client_doc(toml_str)?;
        let built_in = match self.source_layer(&doc.client, true) {
            Some(source) if !bundled => Some(profile::parse_client_doc(&source)?),
            _ => None,
        };
        let mut specs: Vec<ClientProfileSpec> = Vec::with_capacity(doc.versions.len());
        for version in doc.versions.keys() {
            let taken = built_in
                .as_ref()
                .is_some_and(|b| b.versions.contains_key(version));
            if taken {
                tracing::warn!(client = %doc.client, %version, "skipping client version: already built in");
                continue;
            }
            match doc.resolve(version, built_in.as_ref()) {
                Ok(spec) => specs.push(spec),
                Err(e) if skip_invalid => tracing::warn!(error = %e, "skipping client version"),
                Err(e) => return Err(e),
            }
        }
        if specs.is_empty() {
            return Err(SudoratioError::ClientProfileParse(format!(
                "None of the versions of \"{}\" can be used",
                doc.client
            )));
        }
        Ok(specs)
    }

    fn replace_versions(
        &self,
        client: &str,
        toml_str: &str,
        specs: Vec<ClientProfileSpec>,
        bundled: bool,
    ) -> Vec<ClientProfileId> {
        let client_name: Arc<str> = Arc::from(client);
        let source: Arc<str> = Arc::from(toml_str);

        // Drop prior variants for this client at the same mutability layer (bundled→bundled,
        // user→user). Bundled and user variants of the same client coexist (extension model).
        let stale: Vec<ClientProfileId> = self
            .profiles
            .iter()
            .filter(|r| {
                r.value().client.as_ref() == client_name.as_ref() && r.value().bundled == bundled
            })
            .map(|r| r.key().clone())
            .collect();
        for id in &stale {
            self.profiles.remove(id);
        }

        let mut ids = Vec::with_capacity(specs.len());
        for spec in specs {
            let id = ClientProfileId(spec.id.clone());
            self.profiles.insert(
                id.clone(),
                Arc::new(ClientProfileRecord {
                    spec: Arc::new(spec),
                    client: client_name.clone(),
                    source: source.clone(),
                    bundled,
                }),
            );
            ids.push(id);
        }
        tracing::info!(
            %client,
            variants = ids.len(),
            bundled,
            "registered client doc"
        );
        ids
    }

    /// Remove every **user** variant of a client (extension docs and standalone user docs).
    /// Bundled variants stay in place. Errors if the client is bundled-only or unknown.
    fn remove_client(&self, client: &str) -> Result<Vec<ClientProfileId>, SudoratioError> {
        let user_ids: Vec<ClientProfileId> = self
            .profiles
            .iter()
            .filter(|r| r.value().client.as_ref() == client && !r.value().bundled)
            .map(|r| r.key().clone())
            .collect();
        if user_ids.is_empty() {
            let exists = self
                .profiles
                .iter()
                .any(|r| r.value().client.as_ref() == client);
            return Err(if exists {
                SudoratioError::ProfileImmutable(ClientProfileId(client.to_string()))
            } else {
                SudoratioError::UnknownClientProfile(ClientProfileId(client.to_string()))
            });
        }
        for id in &user_ids {
            self.profiles.remove(id);
        }
        Ok(user_ids)
    }

    /// Raw client-doc TOML the variant was registered from. Returns `None` if unknown.
    pub fn profile_source(&self, id: &ClientProfileId) -> Option<String> {
        self.profiles.get(id).map(|r| r.source.to_string())
    }

    /// Raw TOML of a client: the built-in file if there is one, otherwise the user's.
    pub fn client_source(&self, client: &str) -> Option<String> {
        self.source_layer(client, true)
            .or_else(|| self.source_layer(client, false))
            .map(|s| s.to_string())
    }

    fn source_layer(&self, client: &str, bundled: bool) -> Option<Arc<str>> {
        self.profiles
            .iter()
            .find(|r| r.client.as_ref() == client && r.bundled == bundled)
            .map(|r| r.source.clone())
    }

    pub async fn list_profiles(&self) -> Vec<ClientProfileSummary> {
        let default = self.default_client();
        self.profiles
            .iter()
            .map(|r| {
                let id = r.key().clone();
                let rec = r.value();
                let spec = &rec.spec;
                let version = spec.version.clone();
                ClientProfileSummary {
                    default: Some(&id) == default.as_ref(),
                    client: rec.client.to_string(),
                    version,
                    name: spec.name.clone(),
                    editable: !rec.bundled,
                    id: id.0,
                }
            })
            .collect()
    }

    pub async fn add_torrent_metainfo(
        &self,
        meta: MetainfoTorrent,
    ) -> Result<TorrentId, SudoratioError> {
        self.add_torrent_metainfo_with(meta, None, None).await
    }

    /// Without a `client` of its own, the torrent follows its preset.
    pub async fn add_torrent_metainfo_with(
        &self,
        meta: MetainfoTorrent,
        preset_id: Option<&str>,
        client: Option<String>,
    ) -> Result<TorrentId, SudoratioError> {
        if self.shutting_down.load(Ordering::SeqCst) {
            return Err(SudoratioError::EngineShuttingDown);
        }
        if let Some(id) = client.as_ref().filter(|id| !self.has_client(id)) {
            return Err(SudoratioError::UnknownClientProfile(id.as_str().into()));
        }
        let preset_id = preset_id.unwrap_or(crate::preset::DEFAULT_PRESET_ID);
        let preset = self
            .presets
            .get(preset_id)
            .ok_or(SudoratioError::TorrentNotFound)?;
        let id = TorrentId(meta.info_hash_bytes);
        let name: Arc<str> = meta.name.into();
        let ih: Arc<str> = meta.info_hash.clone().into();
        let mut tiers = meta.trackers.tiers.clone();
        shuffle_tiers(&mut tiers);
        let primary = tiers.iter().flatten().next().cloned();
        let total_trackers: usize = tiers.iter().map(|t| t.len()).sum();
        let initial_left = if meta.download_before_seed && meta.size > 0 {
            meta.size
        } else {
            0
        };
        let queue_position = scheduler::slots::next_queue_position(self);
        let entry = TorrentEntry {
            name: name.clone(),
            info_hash: Some(ih.clone()),
            info_hash_bytes: Some(meta.info_hash_bytes),
            tiers: parking_lot::RwLock::new(tiers),
            size: meta.size,
            download_first: meta.download_before_seed,
            uploaded: AtomicU64::new(0),
            state: PlMutex::new(TorrentMutable {
                left: initial_left,
                queue_position,
                last_announce_interval_seconds: 5,
                own_client: client,
                ..Default::default()
            }),
            dirty: Arc::new(AtomicBool::new(true)),
            preset_id: parking_lot::RwLock::new(preset.id.clone()),
            policy: parking_lot::RwLock::new(preset.policy.clone()),
        };
        self.adopt_client(&entry);
        match self.torrents.entry(id) {
            dashmap::Entry::Occupied(_) => {
                return Err(SudoratioError::TorrentAlreadyExists(meta.info_hash));
            }
            dashmap::Entry::Vacant(slot) => {
                slot.insert(entry);
            }
        }
        tracing::info!(
            torrent_id = %id,
            name = %name,
            info_hash = %ih,
            primary_tracker = ?primary,
            trackers = total_trackers,
            initial_left,
            download_before_seed = meta.download_before_seed,
            "added metainfo torrent"
        );
        scheduler::request_slot_for_torrent(self, id).await;
        self.persist_dirty();
        Ok(id)
    }

    /// Announce now, all at once. Fails for torrents that are not active.
    pub async fn announce_torrents(
        self: &Arc<Self>,
        ids: &[TorrentId],
        event: AnnounceEvent,
        overrides: AnnounceQueryOverrides,
    ) -> Vec<TorrentFailure> {
        let mut set = tokio::task::JoinSet::new();
        for &id in ids {
            let (inner, overrides) = (self.clone(), overrides.clone());
            set.spawn(async move { (id, inner.announce_now(id, event, &overrides).await) });
        }
        set.join_all()
            .await
            .into_iter()
            .filter_map(|(id, res)| res.err().map(|e| (id, e)))
            .collect()
    }

    async fn announce_now(
        self: &Arc<Self>,
        torrent_id: TorrentId,
        event: AnnounceEvent,
        overrides: &AnnounceQueryOverrides,
    ) -> Result<(), SudoratioError> {
        match self.torrents.get(&torrent_id) {
            None => return Err(SudoratioError::TorrentNotFound),
            Some(e) if e.begin_announce().is_none() => {
                return Err(SudoratioError::TorrentNotActive);
            }
            _ => {}
        }
        let out = self
            .exec_tracker_announce(torrent_id, event, overrides)
            .await?;
        self.post_announce_success(torrent_id, &out);
        Ok(())
    }

    /// Post-announce-success bookkeeping shared by the orchestrator's announce arms and the
    /// public manual-announce API. Updates the bandwidth dispatcher's swarm counts (which
    /// repositions the cap inside its swarm-aware band) and dispatches the outbound BT dial
    /// burst against peers in the response.
    pub(crate) fn post_announce_success(self: &Arc<Self>, tid: TorrentId, out: &AnnounceOutcome) {
        self.bandwidth.on_swarm_counts(
            tid,
            out.seeders.unwrap_or(0) as i64,
            out.leechers.unwrap_or(0) as i64,
            &self.torrents,
        );
        crate::wire::spawn_dials(self.clone(), tid.0, out.peers.clone());
    }

    /// Register the torrent with the bandwidth dispatcher reading bounds from its preset policy.
    pub(crate) fn register_bandwidth_for_torrent(&self, tid: TorrentId) {
        self.bandwidth.register_torrent(tid, &self.torrents);
    }

    /// Bind the BT peer listener. Idempotent.
    pub async fn start_peer_listener(
        self: &Arc<Self>,
        bind_addr: SocketAddr,
    ) -> std::io::Result<u16> {
        let mut slot = self.peer_listener_task.lock().await;
        if slot.is_some() {
            return Ok(self.listening_port.load(Ordering::Relaxed));
        }
        let handle = crate::wire::spawn_peer_listener(self.clone(), bind_addr).await?;
        self.listening_port
            .store(handle.bound_port, Ordering::Relaxed);
        *slot = Some(handle.task);
        Ok(handle.bound_port)
    }

    /// The handshake of the torrent's client, with the same peer ID as in announces.
    pub(crate) fn handshake(&self, info_hash: &[u8; 20]) -> Option<Handshake> {
        let e = self.torrents.get(&TorrentId(*info_hash))?;
        let spec = e.state.lock().client.clone()?;
        let peer_id = self.announce_peer_id(&spec, info_hash, AnnounceEvent::None);
        Some(Handshake::new(spec.handshake_reserved, *info_hash, peer_id))
    }

    /// Stop orchestrator, drain inflight, send parallel `stopped`, abort peer listener.
    pub async fn shutdown(self: &Arc<Self>) {
        if self.shutting_down.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Some(t) = self.peer_listener_task.lock().await.take() {
            t.abort();
        }
        let mut active_ids: Vec<TorrentId> = self
            .torrents
            .iter()
            .filter(|r| r.lifecycle().is_active())
            .map(|r| *r.key())
            .collect();
        {
            let mut st = self.seeding_state.lock();
            st.delay = scheduler::delay_queue::DelayQueue::default();
        }
        self.orchestrator_notify.notify_one();
        if let Some(h) = self.seeding_task.lock().await.take() {
            let _ = h.await;
        }
        let deadline = Instant::now() + Duration::from_secs(20);
        while self.announce_inflight.load(Ordering::Relaxed) > 0 && Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        active_ids.retain(|&id| scheduler::slots::leave_swarm(self, id, TorrentState::Queued));
        self.settle(active_ids).await;
        self.db.flush().await;
    }

    /// Per-preset rollups for ALL presets (single O(N) walk). Used by `/presets` list.
    pub fn preset_rollups(&self) -> std::collections::HashMap<String, PresetRollup> {
        let mut out: std::collections::HashMap<String, PresetRollup> = self
            .presets
            .list()
            .iter()
            .map(|p| (p.id.clone(), PresetRollup::default()))
            .collect();
        for r in self.torrents.iter() {
            let entry = out.entry(r.value().preset_id()).or_default();
            entry.torrent_count += 1;
            let follows = r.state.lock().own_client.is_none();
            entry.follower_count += usize::from(follows);
            match r.lifecycle() {
                TorrentState::Downloading | TorrentState::Seeding => {
                    entry.active_count += 1;
                    entry.active_follower_count += usize::from(follows);
                    let id = *r.key();
                    entry.upload_speed_bps = entry
                        .upload_speed_bps
                        .saturating_add(self.bandwidth.upload_speed_for(id));
                    entry.download_speed_bps = entry
                        .download_speed_bps
                        .saturating_add(self.bandwidth.download_speed_for(id));
                }
                TorrentState::Queued => entry.queued_count += 1,
                TorrentState::Stopped(_) => {}
            }
        }
        out
    }

    pub fn preset_rollup(&self, preset_id: &str) -> PresetRollup {
        self.preset_rollups().remove(preset_id).unwrap_or_default()
    }

    pub async fn stats(&self) -> SeedingStatus {
        self.stats_for_preset(None).await
    }

    /// Scoped stats: when `preset_id = Some(id)`, only torrents in that preset are counted.
    pub async fn stats_for_preset(&self, preset_id: Option<&str>) -> SeedingStatus {
        let mut st = SeedingStatus {
            running: !self.shutting_down.load(Ordering::SeqCst),
            max_active_torrents: self
                .presets
                .list()
                .iter()
                .filter(|p| preset_id.is_none_or(|id| p.id == id))
                .map(|p| p.policy.load().max_active_torrents.max(1))
                .sum(),
            ..Default::default()
        };
        let sooner = |a: Option<f64>, b: f64| Some(a.map_or(b, |a| a.min(b)));
        for r in self.torrents.iter() {
            let e = r.value();
            if preset_id.is_some_and(|id| *e.preset_id.read() != id) {
                continue;
            }
            st.tracked_metainfo_torrents += 1;
            st.attention_torrents += usize::from(e.tracker_failing());
            st.uploaded += e.uploaded();
            st.size += e.size;
            let up = self.bandwidth.upload_speed_for(*r.key());
            let down = self.bandwidth.download_speed_for(*r.key());
            match e.lifecycle() {
                TorrentState::Downloading => {
                    st.active_torrents += 1;
                    st.downloading_torrents += 1;
                    st.left += e.left();
                    let eta = e.left() as f64 / down as f64;
                    if eta > 0.0 {
                        st.first_done_secs = sooner(st.first_done_secs, eta);
                        st.all_done_secs = match st.all_done_secs {
                            Some(last) if eta.is_infinite() => Some(last),
                            Some(last) if last.is_finite() => Some(last.max(eta)),
                            _ => Some(eta),
                        };
                    }
                }
                TorrentState::Seeding => {
                    st.active_torrents += 1;
                    let goal = e.policy_snapshot().upload_ratio_target as f64 * e.size as f64;
                    let eta = (goal - e.uploaded() as f64) / up as f64;
                    if eta > 0.0 {
                        st.next_target_secs = sooner(st.next_target_secs, eta);
                    }
                }
                TorrentState::Queued => st.waiting_torrents += 1,
                TorrentState::Stopped(_) => {}
            }
            st.upload_speed += up;
            st.download_speed += down;
        }
        st
    }

    pub async fn get_torrent(&self, id: TorrentId) -> Option<Torrent> {
        self.torrents
            .get(&id)
            .map(|r| self.torrent_snapshot(*r.key(), r.value()))
    }

    pub async fn list_torrents(&self) -> Vec<Torrent> {
        let mut v: Vec<Torrent> = self
            .torrents
            .iter()
            .map(|r| {
                let id = *r.key();
                self.torrent_snapshot(id, r.value())
            })
            .collect();
        v.sort_by_key(|t| t.id);
        v
    }

    /// One page of the torrents that match, and how many match in total.
    pub fn list_torrents_paginated(&self, q: &TorrentQuery) -> (Vec<Torrent>, usize) {
        let search = q.search.trim().to_lowercase();
        // Sort keys first: only the requested page pays for a full snapshot.
        let mut all: Vec<(SortKey, u32, TorrentId)> = self
            .torrents
            .iter()
            .filter(|r| {
                let e = r.value();
                q.preset_id
                    .as_ref()
                    .is_none_or(|id| *e.preset_id.read() == *id)
                    && q.status
                        .is_none_or(|s| s.matches(e.lifecycle(), e.tracker_failing()))
                    && (search.is_empty() || e.name.to_lowercase().contains(&search))
            })
            .map(|r| {
                let key = self.sort_key(q.sort, *r.key(), r.value());
                (key, r.value().queue_position(), *r.key())
            })
            .collect();
        all.sort_unstable_by(|a, b| {
            let by_key = a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal);
            let by_key = if q.desc { by_key.reverse() } else { by_key };
            by_key.then((a.1, a.2).cmp(&(b.1, b.2)))
        });
        let total = all.len();
        let items = all
            .into_iter()
            .skip(q.offset)
            .take(q.limit)
            .filter_map(|(_, _, id)| self.export_torrent(id))
            .collect();
        (items, total)
    }

    fn sort_key(&self, sort: TorrentSort, id: TorrentId, e: &TorrentEntry) -> SortKey {
        SortKey::Number(match sort {
            TorrentSort::Name => return SortKey::Text(e.name.to_lowercase()),
            TorrentSort::Queue => f64::from(e.queue_position()),
            TorrentSort::State => match e.lifecycle() {
                TorrentState::Downloading => 0.0,
                TorrentState::Seeding => 1.0,
                TorrentState::Queued => 2.0,
                TorrentState::Stopped(_) => 3.0,
            },
            TorrentSort::Size => e.size as f64,
            TorrentSort::Ratio => e.uploaded() as f64 / e.size.max(1) as f64,
            TorrentSort::UploadSpeed => self.bandwidth.upload_speed_for(id) as f64,
            TorrentSort::DownloadSpeed => self.bandwidth.download_speed_for(id) as f64,
            TorrentSort::Seeders => f64::from(e.state.lock().last_seeders.unwrap_or(0)),
            TorrentSort::NextAnnounce => {
                let s = e.state.lock();
                if s.state.is_active() && s.next_announce_unix_ms > 0 {
                    s.next_announce_unix_ms as f64
                } else {
                    f64::INFINITY
                }
            }
        })
    }

    /// Pause: they stay registered, free their slots, and the active ones send `stopped`.
    pub async fn pause_torrents(self: &Arc<Self>, ids: &[TorrentId]) -> Vec<TorrentFailure> {
        let (mut ids, failed) = self.known(ids);
        let to = TorrentState::Stopped(StopReason::User);
        ids.retain(|&id| scheduler::slots::leave_swarm(self, id, to));
        let inner = self.clone();
        run_to_end(async move { inner.settle(ids).await }).await;
        failed
    }

    /// Put stopped torrents back in the queue; they start at once where a slot is free.
    pub async fn resume_torrents(self: &Arc<Self>, ids: &[TorrentId]) -> Vec<TorrentFailure> {
        let (ids, failed) = self.known(ids);
        for id in ids {
            scheduler::slots::requeue(self, id);
        }
        self.settle(Vec::new()).await;
        failed
    }

    /// Remove torrents and their announce history; the active ones send `stopped`.
    pub async fn remove_torrents(self: &Arc<Self>, ids: &[TorrentId]) -> Vec<TorrentFailure> {
        let (ids, failed) = self.known(ids);
        let to = TorrentState::Stopped(StopReason::User);
        let (active, idle): (Vec<_>, Vec<_>) = ids
            .into_iter()
            .partition(|&id| scheduler::slots::leave_swarm(self, id, to));
        let inner = self.clone();
        run_to_end(async move {
            for id in idle {
                inner.forget_torrent(id);
            }
            inner.settle(Vec::new()).await;
            let mut set = tokio::task::JoinSet::new();
            for id in active {
                let inner = inner.clone();
                set.spawn(async move {
                    // Announced while still registered: the request needs its counters and trackers.
                    scheduler::slots::announce_stopped(&inner, id).await;
                    inner.forget_torrent(id);
                });
            }
            set.join_all().await;
        })
        .await;
        failed
    }

    fn forget_torrent(&self, id: TorrentId) {
        self.identities.forget_info_hash(&id.0);
        // Queued under the map's lock, so no save of this torrent can land after its delete.
        if let dashmap::Entry::Occupied(e) = self.torrents.entry(id) {
            self.db.queue("delete_torrent", move |db| {
                db.delete_torrent(&id.to_string())
            });
            e.remove();
        }
    }

    /// Subscribe to the engine's announce trace stream. Each successful or failed announce produces
    /// one trace; the embedder is responsible for persisting/forwarding them. Replaces any previous
    /// sink. Drop the returned receiver to stop receiving traces.
    pub fn subscribe_announces(
        &self,
    ) -> tokio::sync::mpsc::UnboundedReceiver<(TorrentId, AnnounceTrace)> {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        *self.announce_sink.lock() = Some(tx);
        rx
    }

    pub fn list_torrent_ids(&self) -> Vec<TorrentId> {
        self.torrents.iter().map(|r| *r.key()).collect()
    }

    /// Decode a 40-hex info-hash into the canonical [`TorrentId`].
    pub fn torrent_id_by_info_hash(&self, info_hash_hex: &str) -> Option<TorrentId> {
        TorrentId::from_hex(info_hash_hex).filter(|id| self.torrents.contains_key(id))
    }

    /// Restore one torrent (e.g. from SQLite session). Skips if already present.
    pub async fn restore_torrent(&self, b: Torrent) -> Result<(), SudoratioError> {
        self.restore_torrent_with_preset(b, None).await
    }

    pub async fn restore_torrent_with_preset(
        &self,
        b: Torrent,
        preset_id: Option<&str>,
    ) -> Result<(), SudoratioError> {
        let slot = match self.torrents.entry(b.id) {
            dashmap::Entry::Occupied(_) => return Ok(()),
            dashmap::Entry::Vacant(slot) => slot,
        };
        let preset = self
            .presets
            .get(preset_id.unwrap_or(crate::preset::DEFAULT_PRESET_ID))
            .unwrap_or_else(|| self.presets.ensure_default());
        let r = b.runtime.clone();
        let name: Arc<str> = b.name.into();
        let ih = b.info_hash.as_ref().map(|s| Arc::from(s.as_str()));
        let entry = TorrentEntry {
            name,
            info_hash: ih.clone(),
            info_hash_bytes: r.info_hash_bytes,
            tiers: parking_lot::RwLock::new({
                let mut t = b.trackers.tiers.clone();
                shuffle_tiers(&mut t);
                t
            }),
            size: b.size.unwrap_or(0),
            download_first: b.download_before_seed,
            uploaded: AtomicU64::new(b.uploaded.unwrap_or(0)),
            state: PlMutex::new(TorrentMutable {
                left: b.left.unwrap_or(0),
                state: match b.state {
                    TorrentState::Stopped(reason) => TorrentState::Stopped(reason),
                    _ => TorrentState::Queued,
                },
                queue_position: b.queue_position,
                tier_index: r.tier_index,
                intra_index: r.intra_index,
                consecutive_fails: r.consecutive_fails,
                last_announce_interval_seconds: r.last_announce_interval_seconds.max(1),
                last_min_interval_seconds: r.last_min_interval_seconds,
                last_successful_announce_unix_ms: r.last_successful_announce_unix_ms,
                announce_count: r.announce_count,
                last_seeders: b.seeders,
                last_leechers: b.leechers,
                own_client: b.own_client,
                tracker_key: r.tracker_key,
                ..Default::default()
            }),
            dirty: Arc::new(AtomicBool::new(false)),
            preset_id: parking_lot::RwLock::new(preset.id.clone()),
            policy: parking_lot::RwLock::new(preset.policy.clone()),
        };
        self.adopt_client(&entry);
        slot.insert(entry);
        Ok(())
    }

    pub const RESTORE_STARTED_JITTER_SECS: u64 = 30;

    /// After a batch of restore_torrent calls, promote with jitter.
    pub async fn finish_restore(&self, jitter_max_secs: u64) {
        scheduler::try_fill_slots_with_jitter(self, jitter_max_secs).await;
    }

    pub fn health(&self) -> HealthStatus {
        tracing::debug!("health check");
        HealthStatus {
            ok: true,
            version: env!("CARGO_PKG_VERSION").to_string(),
        }
    }

    pub async fn update_torrent_transfer(
        &self,
        id: TorrentId,
        downloaded: Option<u64>,
        left: Option<u64>,
        uploaded: Option<u64>,
    ) -> Result<(), SudoratioError> {
        let Some(ent) = self.torrents.get(&id) else {
            return Err(SudoratioError::TorrentNotFound);
        };
        let size = ent.size;
        let download_first = ent.download_first;
        // PATCH operates on `left`; `downloaded` is accepted as alias (`left` wins on conflict).
        let new_left = match (left, downloaded) {
            (Some(l), _) => Some(l.min(size)),
            (None, Some(d)) if download_first => Some(size.saturating_sub(d.min(size))),
            _ => None,
        };
        let just_completed = ent.with_state(|s| {
            let was_left = s.left;
            if let Some(l) = new_left {
                s.left = l;
            }
            download_first && was_left > 0 && s.left == 0
        });
        if let Some(u) = uploaded {
            ent.store_uploaded(u);
        }
        if just_completed && ent.lifecycle() == TorrentState::Downloading {
            ent.set_lifecycle(TorrentState::Seeding);
        }
        drop(ent);
        if just_completed {
            // Mirror the simulator-completion path: fire `completed`, reroll the cap.
            {
                let mut st = self.seeding_state.lock();
                st.delay
                    .add_or_replace(id, AnnounceEvent::Completed, std::time::Duration::ZERO);
            }
            self.orchestrator_notify.notify_one();
            self.bandwidth.resample_torrent_cap(id, &self.torrents);
        }
        if !self.has_reached_upload_ratio_limit(id) {
            if let Some(ent) = self.torrents.get(&id) {
                if ent.lifecycle() == TorrentState::Stopped(crate::torrent::StopReason::UploadRatio)
                {
                    ent.set_lifecycle(TorrentState::Queued);
                }
            }
        }
        scheduler::request_slot_for_torrent(self, id).await;
        self.persist_dirty();
        Ok(())
    }
}

/// Run on a task of its own, so a client that hangs up cannot leave the work half done.
async fn run_to_end<T: Send + 'static>(
    work: impl std::future::Future<Output = T> + Send + 'static,
) -> T {
    tokio::spawn(work).await.expect("engine task")
}

/// A torrent that a list action could not change, and why.
pub type TorrentFailure = (TorrentId, SudoratioError);

#[derive(PartialEq, PartialOrd)]
enum SortKey {
    Number(f64),
    Text(String),
}

/// Shuffle each BEP-12 tier in place (per-session randomization).
fn shuffle_tiers(tiers: &mut [Vec<String>]) {
    use rand::seq::SliceRandom;
    let mut rng = rand::rng();
    for tier in tiers.iter_mut() {
        tier.shuffle(&mut rng);
    }
}

fn build_engine(
    config: EngineConfig,
    db: Persistence,
    data_dir: Option<PathBuf>,
) -> anyhow::Result<Arc<Engine>> {
    let direct = Arc::new(Route::new(&config.http_tracker, None)?);
    let bandwidth = Arc::new(BandwidthDispatcher::new(config.bandwidth_tick_ms.max(1)));
    let announce_concurrency = if config.max_concurrent_announces > 0 {
        Some(Arc::new(tokio::sync::Semaphore::new(
            config.max_concurrent_announces.max(1),
        )))
    } else {
        None
    };
    let dial_cap = config.outbound_dial_max_concurrent_global.max(1);
    let presets = Arc::new(PresetRegistry::new());
    Ok(Arc::new(Engine {
        config: arc_swap::ArcSwap::from_pointee(config),
        presets,
        db,
        data_dir,
        profiles: DashMap::new(),
        client_edits: Default::default(),
        torrents: DashMap::new(),
        direct,
        proxied: DashMap::new(),
        bandwidth,
        shutting_down: AtomicBool::new(false),
        seeding_state: PlMutex::new(SeedingState::default()),
        seeding_task: Mutex::new(None),
        announce_concurrency,
        announce_inflight: AtomicUsize::new(0),
        orchestrator_notify: Arc::new(tokio::sync::Notify::new()),
        identities: Default::default(),
        announce_sink: PlMutex::new(None),
        listening_port: AtomicU16::new(0),
        peer_listener_task: Mutex::new(None),
        dial_global_sem: Arc::new(tokio::sync::Semaphore::new(dial_cap)),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::announce::public_ip::TrackerReportedIpCache;
    use crate::torrent::TrackersHttp;

    const EXT: &str = r#"client = "qbittorrent"
[version."5.3.1"]
inherits = "5.2.3"
user_agent = "mine"
peer_id.prefix = "-qBmine-"
[version."5.9.9"]
inherits = "5.3.1"
user_agent = "qBittorrent/5.9.9"
peer_id.prefix = "-qB5990-"
"#;

    async fn pin(engine: &Arc<Engine>, id: &str) {
        let update = PresetPolicyUpdate {
            client_profile_id: Some(Some(id.into())),
            ..Default::default()
        };
        engine
            .update_preset_policy(crate::preset::DEFAULT_PRESET_ID, update, false)
            .await
            .unwrap();
    }

    async fn set_default(engine: &Arc<Engine>, id: &str, keep_clients: bool) {
        let mut cfg = (*engine.current_config()).clone();
        cfg.default_client = id.into();
        engine.update_config(cfg, keep_clients).await.unwrap();
    }

    fn client_of(engine: &Engine, id: TorrentId) -> Option<String> {
        engine.export_torrent(id).unwrap().client
    }

    const MINE: &str = "inherits = \"2.2.0\"\nuser_agent = \"Mine\"\npeer_id.prefix = \"-MI1000-\"";

    #[tokio::test]
    async fn a_torrent_can_be_added_with_its_own_client() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let (url, sent) = recording_tracker("d8:intervali1800e5:peers0:e");
        let add = |client: &str| {
            engine.add_torrent_metainfo_with(meta(1, &url), None, Some(client.into()))
        };
        assert!(add("deluge@missing").await.is_err());
        assert!(engine.torrents.is_empty());
        let id = add("transmission@4.1.5").await.unwrap();
        until("started", || !sent.lock().is_empty()).await;
        assert!(param(&sent.lock()[0], "peer_id").starts_with("-TR4150-"));
        let own = engine.export_torrent(id).unwrap().own_client;
        assert_eq!(own.as_deref(), Some("transmission@4.1.5"));
    }

    /// Every change goes `stopped` as the old client, then `started` as the new one from zero.
    #[tokio::test]
    async fn a_new_client_comes_in_only_with_a_new_session() {
        const NEW: &str = "transmission@4.1.5";
        for change in ["torrent", "preset", "default", "move", "edit", "delete"] {
            let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
            engine
                .save_client_version("deluge", None, "mine", MINE)
                .await
                .unwrap();
            set_default(&engine, "deluge@mine", false).await;
            let policy = PresetPolicy {
                client_profile_id: Some(NEW.into()),
                ..Default::default()
            };
            engine
                .create_preset(Some("other".into()), "o".into(), "#000000".into(), policy)
                .await
                .unwrap();
            let (url, sent) = recording_tracker("d8:intervali1800e5:peers0:e");
            let announces = || {
                let mut sent = sent.lock().clone();
                sent.retain(|r| r.starts_with("GET /announce?"));
                sent
            };
            let id = add(&engine, 1, &url).await;
            until("started", || announces().len() == 1).await;
            engine.torrents.get(&id).unwrap().store_uploaded(5_000);

            let prefix = match change {
                "torrent" => {
                    let failed = engine.set_torrents_client(&[id], Some(NEW.into())).await;
                    assert!(failed.unwrap().is_empty());
                    "-TR4150-"
                }
                "preset" => {
                    pin(&engine, NEW).await;
                    "-TR4150-"
                }
                "default" => {
                    set_default(&engine, NEW, false).await;
                    "-TR4150-"
                }
                "move" => {
                    let failed = engine.move_torrents_to_preset(&[id], "other").await;
                    assert!(failed.is_empty());
                    "-TR4150-"
                }
                "edit" => {
                    let settings = MINE.replace("-MI1000-", "-MI2000-");
                    engine
                        .save_client_version("deluge", Some("mine"), "mine", &settings)
                        .await
                        .unwrap();
                    "-MI2000-"
                }
                _ => {
                    engine
                        .delete_client_version("deluge", "mine")
                        .await
                        .unwrap();
                    "-DE220s-"
                }
            };
            until(change, || announces().len() >= 3).await;
            tokio::time::sleep(Duration::from_millis(100)).await;
            let sent = announces();
            let all = |name| sent.iter().map(|r| param(r, name)).collect::<Vec<_>>();
            assert_eq!(all("event"), ["started", "stopped", "started"], "{change}");
            assert_eq!(all("uploaded"), ["0", "5000", "0"], "{change}");
            let ids = all("peer_id");
            assert!(ids[0].starts_with("-MI1000-"), "{change}: {ids:?}");
            assert_eq!(ids[0], ids[1], "{change}");
            assert!(ids[2].starts_with(prefix), "{change}: {ids:?}");
            assert_ne!(all("key")[1], all("key")[2], "{change}");
            assert!(sent[1].contains("User-Agent: Mine\r\n"), "{change}");
            assert!(!sent[2].contains("User-Agent: Mine\r\n") || change == "edit");
            assert_eq!(engine.export_torrent(id).unwrap().uploaded, Some(5_000));
        }
    }

    #[tokio::test]
    async fn torrents_can_keep_their_client_when_a_preset_or_the_default_changes() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let (url, sent) = recording_tracker("d8:intervali1800e5:peers0:e");
        let old = add(&engine, 1, &url).await;
        until("started", || !sent.lock().is_empty()).await;

        set_default(&engine, "qbittorrent@5.2.3", true).await;
        let new = add(&engine, 2, &url).await;
        assert_eq!(client_of(&engine, old).as_deref(), Some(DEFAULT_CLIENT));
        assert_eq!(
            client_of(&engine, new).as_deref(),
            Some("qbittorrent@5.2.3")
        );
        let update = PresetPolicyUpdate {
            client_profile_id: Some(Some("transmission@4.1.5".into())),
            ..Default::default()
        };
        let default = crate::preset::DEFAULT_PRESET_ID;
        let changed = engine.update_preset_policy(default, update, true).await;
        changed.unwrap();
        assert_eq!(
            client_of(&engine, new).as_deref(),
            Some("qbittorrent@5.2.3")
        );
        let rollup = engine.preset_rollup(default);
        assert_eq!((rollup.torrent_count, rollup.follower_count), (2, 0));
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(sent.lock().iter().all(|r| !r.contains("event=stopped")));

        // Without its own client, it follows the preset again.
        engine.set_torrents_client(&[old], None).await.unwrap();
        assert_eq!(
            client_of(&engine, old).as_deref(),
            Some("transmission@4.1.5")
        );
        let unknown = engine.set_torrents_client(&[old], Some("x@1".into())).await;
        assert!(unknown.is_err());
    }

    #[tokio::test]
    async fn chosen_clients_survive_a_restart_and_follow_a_rename() {
        let dir = data_dir();
        let engine = open(dir.path()).await;
        let (url, sent) = recording_tracker("d8:intervali1800e5:peers0:e");
        let id = add(&engine, 1, &url).await;
        until("started", || !sent.lock().is_empty()).await;
        assert!(engine.pause_torrents(&[id]).await.is_empty());
        let announced = sent.lock().len();
        let add_version = engine.save_client_version("deluge", None, "mine", MINE);
        let mine = add_version.await.unwrap();
        // Paused: nothing to tell the tracker.
        let chosen = engine.set_torrents_client(&[id], Some(mine.0)).await;
        chosen.unwrap();
        set_default(&engine, "rtorrent@0.16.30", false).await;
        engine
            .save_client_version("deluge", Some("mine"), "mine2", MINE)
            .await
            .unwrap();
        assert_eq!(sent.lock().len(), announced);
        engine.shutdown().await;

        let cfg = crate::config_io::load(&dir.path().join("config.json")).unwrap();
        let engine = Engine::new(cfg, Some(dir.path().into())).await.unwrap();
        assert_eq!(engine.default_client(), Some("rtorrent@0.16.30".into()));
        assert_eq!(client_of(&engine, id).as_deref(), Some("deluge@mine2"));
        // A version that looks the same needs no new session.
        assert!(engine.resume_torrents(&[id]).await.is_empty());
        until("started", || sent.lock().len() == announced + 1).await;
        engine
            .save_client_version("deluge", Some("mine2"), "mine3", MINE)
            .await
            .unwrap();
        assert_eq!(client_of(&engine, id).as_deref(), Some("deluge@mine3"));
        assert_eq!(sent.lock().len(), announced + 1);
    }

    /// A slow answer to the old client's `started` must not touch the new session.
    #[tokio::test]
    async fn a_switch_during_an_announce_still_ends_in_one_session() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let id = add(&engine, 1, &fake_tracker(Duration::from_millis(300), 9)).await;
        until("announce sent", || {
            engine.announce_inflight.load(Ordering::Relaxed) > 0
        })
        .await;
        pin(&engine, "transmission@4.1.5").await;
        until("switched", || {
            engine.announce_inflight.load(Ordering::Relaxed) == 0
                && client_of(&engine, id).as_deref() == Some("transmission@4.1.5")
                && engine.export_torrent(id).unwrap().runtime.announce_count == 3
        })
        .await;
        engine.db.flush().await;
        let (sent, _) = engine
            .read_announces(&id.to_string(), 9, None, None)
            .unwrap();
        let agents = sent.iter().map(|a| {
            let headers = &a.trace.request.headers;
            let agent = headers.iter().find(|h| h.name == "User-Agent").unwrap();
            (a.trace.event, agent.value.starts_with("Transmission"))
        });
        let mut agents: Vec<_> = agents.collect();
        agents.sort_by_key(|(event, new)| (*new, *event == AnnounceEvent::Stopped));
        let (started, stopped) = (AnnounceEvent::Started, AnnounceEvent::Stopped);
        assert_eq!(
            agents,
            [(started, false), (stopped, false), (started, true)]
        );
    }

    /// Slots stay with the torrents that switch, so a full preset doesn't hand them on.
    #[tokio::test]
    async fn switching_keeps_the_slot() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let one = PresetPolicyUpdate {
            max_active_torrents: Some(1),
            ..Default::default()
        };
        let default = crate::preset::DEFAULT_PRESET_ID;
        engine
            .update_preset_policy(default, one, false)
            .await
            .unwrap();
        let url = fake_tracker(Duration::from_millis(100), 9);
        let ids = [add(&engine, 1, &url).await, add(&engine, 2, &url).await];
        until("started", || {
            engine
                .export_torrent(ids[0])
                .unwrap()
                .runtime
                .announce_count
                == 1
        })
        .await;
        pin(&engine, "transmission@4.1.5").await;
        let active = |id| engine.export_torrent(id).unwrap().state.is_active();
        assert_eq!(ids.map(active), [true, false]);
        let waited = engine.export_torrent(ids[1]).unwrap();
        assert_eq!(waited.runtime.announce_count, 0);
    }

    fn data_dir() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("clients")).unwrap();
        dir
    }

    #[tokio::test]
    async fn missing_pin_falls_back_but_is_kept() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let usable = || {
            let preset = engine.get_preset(crate::preset::DEFAULT_PRESET_ID).unwrap();
            let policy = preset.policy.load_full();
            engine.usable_pin(&policy)
        };
        pin(&engine, "deluge@2.2.0").await;
        assert_eq!(usable().as_deref(), Some("deluge@2.2.0"));

        let default = crate::preset::DEFAULT_PRESET_ID;
        let missing = PresetPolicyUpdate {
            client_profile_id: Some(Some("qbittorrent@5.9.9".into())),
            ..Default::default()
        };
        let chosen = engine.update_preset_policy(default, missing.clone(), false);
        assert!(chosen.await.is_err());
        engine
            .presets
            .apply_policy(default, missing.clone())
            .unwrap();
        assert_eq!(usable(), None);
        // Saving the preset again with the same client is fine.
        let kept = engine.update_preset_policy(default, missing, false);
        kept.await.unwrap();
        let renamed = engine
            .rename_preset(crate::preset::DEFAULT_PRESET_ID, Some("x".into()), None)
            .await
            .unwrap();
        assert_eq!(
            renamed.snapshot().policy.client_profile_id.as_deref(),
            Some("qbittorrent@5.9.9")
        );

        let doc = EXT.replace("\"5.3.1\"", "\"5.9.8\"");
        engine.register_user_client_doc(&doc).await.unwrap();
        assert_eq!(usable().as_deref(), Some("qbittorrent@5.9.9"));
    }

    #[tokio::test]
    async fn newly_bundled_version_skips_only_that_variant() {
        let dir = data_dir();
        std::fs::write(dir.path().join("clients/qbittorrent.toml"), EXT).unwrap();
        let engine = open(dir.path()).await;
        let bundled = |id: &str| engine.profiles.get(&id.into()).map(|r| r.bundled);
        assert_eq!(bundled("qbittorrent@5.3.1"), Some(true));
        assert_eq!(bundled("qbittorrent@5.9.9"), Some(false));

        // It doesn't get in the way of the other versions.
        let settings = "inherits = \"5.2.3\"\nuser_agent = \"a\"\npeer_id.prefix = \"-A-\"";
        let save = |old, v| engine.save_client_version("qbittorrent", old, v, settings);
        save(Some("5.9.9"), "5.9.9").await.unwrap();
        save(None, "6").await.unwrap();
        for v in ["6", "5.9.9"] {
            let deleted = engine.delete_client_version("qbittorrent", v).await;
            deleted.unwrap();
        }
        assert!(!dir.path().join("clients/qbittorrent.toml").exists());
        assert_eq!(bundled("qbittorrent@5.3.1"), Some(true));
    }

    #[tokio::test]
    async fn a_failed_save_changes_nothing() {
        let dir = data_dir();
        let engine = open(dir.path()).await;
        let save = |old, v| engine.save_client_version("deluge", old, v, MINE);
        save(None, "mine").await.unwrap();
        pin(&engine, "deluge@mine").await;
        // A file in place of the directory makes every write fail.
        std::fs::remove_dir_all(dir.path().join("clients")).unwrap();
        std::fs::write(dir.path().join("clients"), "").unwrap();
        assert!(save(Some("mine"), "mine2").await.is_err());
        assert!(save(None, "other").await.is_err());
        let has = |id| engine.has_client(id);
        assert!(has("deluge@mine") && !has("deluge@mine2") && !has("deluge@other"));
    }

    #[tokio::test]
    async fn a_failed_delete_changes_nothing() {
        let dir = data_dir();
        let engine = open(dir.path()).await;
        let added = engine.save_client_version("deluge", None, "mine", MINE);
        added.await.unwrap();
        pin(&engine, "deluge@mine").await;
        // A directory in place of the file can't be deleted as one.
        let file = dir.path().join("clients/deluge.toml");
        std::fs::remove_file(&file).unwrap();
        std::fs::create_dir(&file).unwrap();
        let failed = engine.remove_user_client_doc("deluge").await;
        let message = failed.unwrap_err().to_string();
        assert!(message.starts_with("Could not delete "), "{message}");
        let last = engine.delete_client_version("deluge", "mine").await;
        assert!(last.is_err() && engine.has_client("deluge@mine"));
        let preset = engine.get_preset(crate::preset::DEFAULT_PRESET_ID).unwrap();
        let pinned = preset.policy.load().client_profile_id.clone();
        assert_eq!(pinned.as_deref(), Some("deluge@mine"));

        std::fs::remove_dir(&file).unwrap();
        engine.remove_user_client_doc("deluge").await.unwrap();
        assert!(!engine.has_client("deluge@mine"));
    }

    #[tokio::test]
    async fn deleting_a_client_waits_for_other_edits() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let added = engine.save_client_version("deluge", None, "mine", MINE);
        added.await.unwrap();
        let editing = engine.client_edits.lock().await;
        let wait = Duration::from_millis(50);
        let deleted = tokio::time::timeout(wait, engine.remove_user_client_doc("deluge")).await;
        assert!(deleted.is_err() && engine.has_client("deluge@mine"));
        drop(editing);
        engine.remove_user_client_doc("deluge").await.unwrap();
        assert!(!engine.has_client("deluge@mine"));
    }

    /// The tracker only knows the old identity by the proxy's address.
    #[tokio::test]
    async fn stopped_goes_through_the_proxy_of_its_session() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let body = "d8:intervali1800e5:peers0:e";
        let (proxy, proxied) = recording_tracker(body);
        let (url, direct) = recording_tracker(body);
        let update = PresetPolicyUpdate {
            proxy: Some(Some(proxy.trim_end_matches("/announce").into())),
            ..Default::default()
        };
        let default = crate::preset::DEFAULT_PRESET_ID;
        let updated = engine.update_preset_policy(default, update, false).await;
        updated.unwrap();
        let policy = PresetPolicy {
            client_profile_id: Some("qbittorrent@5.2.3".into()),
            ..Default::default()
        };
        let other =
            engine.create_preset(Some("other".into()), "o".into(), "#000000".into(), policy);
        other.await.unwrap();
        let id = add(&engine, 1, &url).await;
        until("started", || !proxied.lock().is_empty()).await;
        let failed = engine.move_torrents_to_preset(&[id], "other").await;
        assert!(failed.is_empty());
        until("started again", || !direct.lock().is_empty()).await;
        assert_eq!(param(&proxied.lock()[1], "event"), "stopped");
        assert!(direct.lock().iter().all(|r| param(r, "event") != "stopped"));
    }

    /// Answers to the old client must not reach the new one.
    #[tokio::test]
    async fn late_answers_do_not_touch_a_new_identity() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        pin(&engine, "transmission@4.1.5").await;
        let id = add(&engine, 1, "http://127.0.0.1:1/announce").await;
        let (session, old) = {
            let e = engine.torrents.get(&id).unwrap();
            let s = e.state.lock();
            (s.session, s.client.clone().unwrap())
        };
        let same = |client: &ClientProfileSpec| {
            let e = engine.torrents.get(&id).unwrap();
            let s = e.state.lock();
            s.same_identity(session, client)
        };
        assert!(same(&old));
        engine.torrents.get(&id).unwrap().state.lock().session += 1;
        assert!(!same(&old));
        engine.torrents.get(&id).unwrap().state.lock().session = session;
        let new = engine
            .profiles
            .get(&"deluge@2.2.0".into())
            .unwrap()
            .spec
            .clone();
        engine.torrents.get(&id).unwrap().state.lock().client = Some(new);
        assert!(!same(&old));
    }

    #[tokio::test]
    async fn unloadable_client_file_can_be_deleted() {
        let dir = data_dir();
        let file = dir.path().join("clients/qbittorrent.toml");
        std::fs::write(&file, "not toml").unwrap();
        let engine = open(dir.path()).await;
        engine.remove_user_client_doc("qbittorrent").await.unwrap();
        assert!(!file.exists());
        assert!(engine.remove_user_client_doc("qbittorrent").await.is_err());
    }

    #[tokio::test]
    async fn versions_are_added_changed_and_deleted_one_at_a_time() {
        let dir = data_dir();
        let engine = open(dir.path()).await;
        let ua = |v: &str| {
            format!(
                "inherits = \"2.2.0\"\nuser_agent = \"Deluge/{v}\"\npeer_id.prefix = \"-DE300s-\""
            )
        };
        let mine = |engine: &Arc<Engine>| {
            let mut v: Vec<_> = engine
                .profiles
                .iter()
                .filter(|r| !r.bundled)
                .map(|r| r.key().0.clone())
                .collect();
            v.sort();
            v
        };
        let add = |v: &'static str| {
            let (engine, settings) = (engine.clone(), ua(v));
            async move {
                engine
                    .save_client_version("deluge", None, v, &settings)
                    .await
            }
        };
        add("3").await.unwrap();
        add("4").await.unwrap();
        assert_eq!(mine(&engine), ["deluge@3", "deluge@4"]);
        assert!(add("3").await.is_err() && add("2.2.0").await.is_err());

        // The active client and the preset that uses a version follow its new number.
        set_default(&engine, "deluge@3", false).await;
        pin(&engine, "deluge@3").await;
        let id = engine
            .save_client_version("deluge", Some("3"), "3.1", &ua("3.1"))
            .await
            .unwrap();
        let pinned = || {
            let policy = engine.presets.list()[0].policy.load_full();
            policy.client_profile_id.clone()
        };
        assert_eq!(engine.default_client(), Some(id));
        assert_eq!(pinned().as_deref(), Some("deluge@3.1"));
        assert_eq!(engine.client_version("deluge", "3.1").unwrap().0, ua("3.1"));

        engine.delete_client_version("deluge", "3.1").await.unwrap();
        assert_eq!(mine(&engine), ["deluge@4"]);
        assert_eq!(pinned(), None);
        assert_eq!(engine.default_client(), Some(DEFAULT_CLIENT.into()));
        let built_in = engine.delete_client_version("deluge", "2.2.0").await;
        assert!(built_in.is_err());

        assert_eq!(mine(&open(dir.path()).await), ["deluge@4"]);
        engine.delete_client_version("deluge", "4").await.unwrap();
        assert!(!dir.path().join("clients/deluge.toml").exists());
    }

    #[tokio::test]
    async fn every_version_can_be_inherited_from() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        for p in engine.list_profiles().await {
            let (_, settings) = engine.client_version(&p.client, &p.version).unwrap();
            let id = engine
                .save_client_version(&p.client, None, &format!("{}-new", p.version), &settings)
                .await
                .unwrap_or_else(|e| panic!("{e}: {settings}"));
            let spec = |id: &ClientProfileId| {
                let mut spec = (*engine.profiles.get(id).unwrap().spec).clone();
                (spec.id, spec.version) = Default::default();
                format!("{spec:?}")
            };
            assert_eq!(spec(&id), spec(&p.id.as_str().into()), "{}", p.id);
        }
    }

    #[tokio::test]
    async fn versions_that_inherit_follow_a_rename_and_block_a_delete() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let settings = |from: &str| {
            format!("inherits = \"{from}\"\nuser_agent = \"D\"\npeer_id.prefix = \"-D-\"")
        };
        let save = |old, v, from| {
            let (engine, settings) = (engine.clone(), settings(from));
            async move {
                engine
                    .save_client_version("deluge", old, v, &settings)
                    .await
            }
        };
        save(None, "3", "2.2.0").await.unwrap();
        save(None, "4", "3").await.unwrap();
        save(Some("3"), "3.1", "2.2.0").await.unwrap();
        assert_eq!(
            engine.client_version("deluge", "4").unwrap().0,
            settings("3.1")
        );
        let err = engine.delete_client_version("deluge", "3.1").await;
        let err = err.unwrap_err().to_string();
        assert!(err.contains("In deluge@4: it inherits from 3.1"), "{err}");
        assert!(engine.client_version("deluge", "3.1").is_ok());
    }

    #[tokio::test]
    async fn adding_a_version_never_overwrites_an_unloaded_file() {
        let dir = data_dir();
        let file = dir.path().join("clients/deluge.toml");
        std::fs::write(&file, "not toml").unwrap();
        let engine = open(dir.path()).await;
        let added = engine.save_client_version("deluge", None, "3", "").await;
        assert!(added
            .unwrap_err()
            .to_string()
            .contains("could not be loaded"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "not toml");
    }

    #[tokio::test]
    async fn bundled_profiles_generate_valid_identities() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        for r in engine.profiles.iter() {
            engine.announce_key(&r.spec, &[0; 20], AnnounceEvent::Started);
            for i in 0..50 {
                let id = engine.announce_peer_id(&r.spec, &[i; 20], AnnounceEvent::None);
                let mut client = (*r.spec).clone();
                client.query = "{peerid}".into();
                let q = crate::announce::query::build_announce_query(
                    &crate::announce::query::AnnounceQueryInput {
                        client: &client,
                        info_hash: &[0; 20],
                        peer_id: &id,
                        tracker_key: None,
                        tracker_id: None,
                        params: crate::torrent::AnnounceRequestParams {
                            port: 1,
                            uploaded: 0,
                            downloaded: 0,
                            left: 0,
                            event: AnnounceEvent::None,
                        },
                        public_ip: None,
                    },
                )
                .unwrap();
                let mut sent = Vec::new();
                let mut it = q.bytes();
                while let Some(b) = it.next() {
                    sent.push(if b == b'%' {
                        let hex = [it.next().unwrap(), it.next().unwrap()];
                        u8::from_str_radix(std::str::from_utf8(&hex).unwrap(), 16).unwrap()
                    } else {
                        b
                    });
                }
                assert_eq!(sent, id, "{}: {q}", r.key().0);
                engine.identities.forget_info_hash(&[i; 20]);
            }
        }
    }

    /// HTTP tracker that answers every announce after `delay`. Returns its announce URL.
    fn fake_tracker(delay: Duration, seeders: u32) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/announce", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                std::thread::spawn(move || {
                    let _ = stream.read(&mut [0; 4096]);
                    std::thread::sleep(delay);
                    let body =
                        format!("d8:completei{seeders}e10:incompletei5e8:intervali1800e5:peers0:e");
                    let _ = write!(
                        stream,
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                });
            }
        });
        url
    }

    /// HTTP tracker that keeps the raw requests and answers each with `body`.
    fn recording_tracker(body: &'static str) -> (String, Arc<PlMutex<Vec<String>>>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/announce", listener.local_addr().unwrap());
        let requests = Arc::new(PlMutex::new(Vec::new()));
        let seen = requests.clone();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut raw = Vec::new();
                let mut buf = [0; 4096];
                while !raw.ends_with(b"\r\n\r\n") {
                    match stream.read(&mut buf) {
                        Ok(n) if n > 0 => raw.extend_from_slice(&buf[..n]),
                        _ => break,
                    }
                }
                seen.lock().push(String::from_utf8(raw).unwrap());
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        (url, requests)
    }

    /// Starts, announces and pauses one seeding torrent. Returns the three raw requests.
    async fn announce_cycle(profile: &str, body: &'static str) -> Vec<String> {
        const INFO_HASH: &str = "6726b337106ff9a5a85620e328994dbb8ad3d310";
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        *engine.direct.public_ip.lock() = TrackerReportedIpCache {
            ip: Some("203.0.113.7".parse().unwrap()),
            refresh_after: std::time::Instant::now() + Duration::from_secs(600),
        };
        pin(&engine, profile).await;
        // Otherwise a bandwidth tick can upload past the ratio target and stop the torrent.
        let idle = PresetPolicyUpdate {
            min_upload_speed: Some(0),
            max_upload_speed: Some(0),
            ..Default::default()
        };
        engine
            .presets
            .apply_policy(crate::preset::DEFAULT_PRESET_ID, idle)
            .unwrap();
        let (url, requests) = recording_tracker(body);
        let meta = MetainfoTorrent {
            name: "captured".into(),
            info_hash: INFO_HASH.into(),
            info_hash_bytes: hex::decode(INFO_HASH).unwrap().try_into().unwrap(),
            trackers: TrackersHttp {
                tiers: vec![vec![url]],
            },
            size: 65536,
            download_before_seed: false,
        };
        let id = engine.add_torrent_metainfo(meta).await.unwrap();
        until("started", || {
            engine.export_torrent(id).unwrap().runtime.announce_count > 0
        })
        .await;
        let zero = AnnounceQueryOverrides {
            uploaded: Some(0),
            ..Default::default()
        };
        let failed = engine
            .announce_torrents(&[id], AnnounceEvent::None, zero)
            .await;
        assert!(failed.is_empty());
        assert!(engine.pause_torrents(&[id]).await.is_empty());
        until("stopped", || {
            let mut requests = requests.lock();
            // Transmission may scrape in between.
            requests.retain(|r| r.starts_with("GET /announce?"));
            requests.len() == 3
        })
        .await;
        let requests = requests.lock().clone();
        requests
    }

    /// `(profile, info_hash, query after the peer ID, headers)`, as captured from
    /// the real clients, except that reqwest adds `Accept` for libtorrent ones. `KEY` and `key` are 8 hex
    /// digits in that case, `Key` 8 letters or digits.
    const CAPTURED: &[(&str, &str, &str, &str)] = &[
        (
            "deluge@2.2.0_2.1.3",
            "g%26%b37%10o%f9%a5%a8V%20%e3(%99M%bb%8a%d3%d3%10",
            "&port=51413&uploaded=0&downloaded=0&left=0&corrupt=0&key=KEY{event}&numwant=200&compact=1&no_peer_id=1&supportcrypto=1&redundant=0",
            "Host: HOST\r\nUser-Agent: Deluge/2.2.0 libtorrent/2.1.3.0\r\nAccept-Encoding: gzip\r\nConnection: close\r\nAccept: */*\r\n",
        ),
        (
            "qbittorrent@5.3.1",
            "g%26%b37%10o%f9%a5%a8V%20%e3(%99M%bb%8a%d3%d3%10",
            "&port=51413&uploaded=0&downloaded=0&left=0&corrupt=0&key=KEY{event}&numwant=200&compact=1&no_peer_id=1&supportcrypto=1&redundant=0",
            "Host: HOST\r\nUser-Agent: qBittorrent/5.3.1\r\nAccept-Encoding: gzip\r\nConnection: close\r\nAccept: */*\r\n",
        ),
        // The addresses are from Transmission's source; the capture had no public address.
        (
            "transmission@4.1.5",
            "g%26%B37%10o%F9%A5%A8V%20%E3%28%99M%BB%8A%D3%D3%10",
            "&port=51413&uploaded=0&downloaded=0&left=0&numwant=80&key=KEY&compact=1&supportcrypto=1{event}&ipv4=203.0.113.7",
            "Host: HOST\r\nUser-Agent: Transmission/4.1.5\r\nAccept: */*\r\nAccept-Encoding: deflate, gzip\r\n",
        ),
        (
            "rtorrent@0.16.31",
            "g%26%B37%10o%F9%A5%A8V%20%E3%28%99M%BB%8A%D3%D3%10",
            "&compact=1&key=key&port=51413&uploaded=0&downloaded=0&left=0{event}",
            "Host: HOST\r\nUser-Agent: rtorrent/0.16.31\r\nAccept: */*\r\nAccept-Encoding: deflate, gzip\r\n",
        ),
        (
            "utorrent@3.6.0_47390",
            "g%26%b37%10o%f9%a5%a8V%20%e3%28%99M%bb%8a%d3%d3%10",
            "&port=51413&uploaded=0&downloaded=0&left=0&corrupt=0&key=KEY{event}&numwant=200&compact=1&no_peer_id=1",
            "Host: HOST\r\nUser-Agent: uTorrent/360(113359134)(47390)\r\nAccept-Encoding: gzip\r\nConnection: Close\r\nAccept: */*\r\n",
        ),
        (
            "bittorrent@7.11.0_47391",
            "g%26%b37%10o%f9%a5%a8V%20%e3%28%99M%bb%8a%d3%d3%10",
            "&port=51413&uploaded=0&downloaded=0&left=0&corrupt=0&key=KEY{event}&numwant=200&compact=1&no_peer_id=1",
            "Host: HOST\r\nUser-Agent: BitTorrent/7110(258062623)(47391)\r\nAccept-Encoding: gzip\r\nConnection: Close\r\nAccept: */*\r\n",
        ),
        (
            "biglybt@4.2.0.0",
            "g%26%B37%10o%F9%A5%A8V%20%E3%28%99M%BB%8A%D3%D3%10",
            "&supportcrypto=1&port=51413&azudp=51413&uploaded=0&downloaded=0&left=0&corrupt=0{event}&numwant=60&no_peer_id=1&compact=1&key=Key&azver=3",
            "User-Agent: BiglyBT 4.2.0.0\r\nConnection: close\r\nAccept-Encoding: gzip\r\nHost: HOST\r\nAccept: text/html, image/gif, image/jpeg, */*; q=0.2\r\n",
        ),
    ];

    #[tokio::test]
    async fn announces_match_captured_clients() {
        for (profile, info_hash, query, headers) in CAPTURED {
            let sent = announce_cycle(profile, "d8:intervali1800e5:peers0:e").await;
            for (raw, event) in sent.iter().zip(["&event=started", "", "&event=stopped"]) {
                let mut query = regex::escape(&query.replace("{event}", event))
                    .replace("key=KEY", "key=[0-9A-F]{8}")
                    .replace("key=key", "key=[0-9a-f]{8}")
                    .replace("key=Key", "key=[0-9A-Za-z]{8}");
                if event == "&event=stopped" {
                    query = query
                        .replace("numwant=200", "numwant=0")
                        .replace("numwant=60", "numwant=0")
                        .replace("numwant=80", "numwant=0");
                }
                let line = format!(
                    r"^GET /announce\?info_hash={}&peer_id=-[^&]+{query} HTTP/1\.1\r\n{}\r\n$",
                    regex::escape(info_hash),
                    regex::escape(headers).replace("HOST", r"127\.0\.0\.1:[0-9]+")
                );
                assert!(
                    regex::Regex::new(&line).unwrap().is_match(raw),
                    "{profile} sent {raw}\nwanted {line}"
                );
            }
        }
    }

    #[tokio::test]
    async fn tracker_id_is_returned_where_each_client_puts_it() {
        for (profile, wanted) in [
            ("deluge@2.2.0", "&redundant=0&trackerid=a%2fb HTTP"),
            ("qbittorrent@5.3.1", "&redundant=0&trackerid=a%2fb HTTP"),
            ("transmission@4.1.5", "&trackerid=a%2Fb&ipv4="),
            ("rtorrent@0.16.30", "&trackerid=a%2Fb&port="),
            ("biglybt@4.2.0.0", "&corrupt=0&trackerid=a%2Fb&"),
        ] {
            let body = "d8:intervali1800e5:peers0:10:tracker id3:a/be";
            let sent = announce_cycle(profile, body).await;
            assert!(!sent[0].contains("trackerid"), "{}", sent[0]);
            assert!(sent[1].contains(wanted), "{}", sent[1]);
            assert!(sent[2].contains(wanted), "{}", sent[2]);
        }
    }

    /// `name=value` of a raw request.
    fn param<'a>(raw: &'a str, name: &str) -> &'a str {
        let query = raw.split(['?', ' ']).nth(2).unwrap();
        let value = query.split('&').find_map(|p| p.strip_prefix(name));
        value.and_then(|v| v.strip_prefix('=')).unwrap()
    }

    /// As captured: after a pause every client starts again from zero with the same identity;
    /// after a restart it has a new one, but rTorrent keeps its key.
    #[tokio::test]
    async fn sessions_start_from_zero_and_our_totals_do_not() {
        for (profile, keeps_key) in [("transmission@4.1.5", false), ("rtorrent@0.16.30", true)] {
            let dir = data_dir();
            let engine = open(dir.path()).await;
            pin(&engine, profile).await;
            let (url, sent) = recording_tracker("d8:intervali1800e5:peers0:e");
            let announces = |n: usize| {
                sent.lock().retain(|r| r.starts_with("GET /announce?"));
                sent.lock().len() >= n
            };
            let id = add(&engine, 1, &url).await;
            until("started", || announces(1)).await;
            engine.torrents.get(&id).unwrap().store_uploaded(5_000);
            assert!(engine.pause_torrents(&[id]).await.is_empty());
            assert!(engine.resume_torrents(&[id]).await.is_empty());
            until("started again", || announces(3)).await;
            engine.shutdown().await;
            until("stopped", || announces(4)).await;

            let engine = open(dir.path()).await;
            pin(&engine, profile).await;
            engine.finish_restore(0).await;
            until("started after a restart", || announces(5)).await;
            let total = engine.export_torrent(id).unwrap().uploaded;
            engine.shutdown().await;

            let sent = sent.lock().clone();
            let all = |name| sent.iter().map(|r| param(r, name)).collect::<Vec<_>>();
            assert_eq!(all("uploaded")[..5], ["0", "5000", "0", "0", "0"]);
            assert_eq!(total, Some(5_000), "{profile}");
            let (ids, keys) = (all("peer_id"), all("key"));
            assert!(ids[..4].iter().all(|id| *id == ids[0]), "{ids:?}");
            assert_ne!(ids[4], ids[0]);
            assert!(keys[..4].iter().all(|key| *key == keys[0]), "{keys:?}");
            assert_eq!(keys[4] == keys[0], keeps_key, "{profile}");
        }
    }

    /// The request line is as captured from Transmission 4.1.5; the order of hashes varies.
    #[tokio::test]
    async fn transmission_scrapes_when_an_announce_lacks_the_counts() {
        for (profile, body, scrapes) in [
            ("transmission@4.1.5", "d8:intervali1800e5:peers0:e", true),
            (
                "transmission@4.1.5",
                "d8:completei1e10:downloadedi1e10:incompletei1e8:intervali1800e5:peers0:e",
                false,
            ),
            ("deluge@2.2.0", "d8:intervali1800e5:peers0:e", false),
        ] {
            let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
            pin(&engine, profile).await;
            let (url, sent) = recording_tracker(body);
            let ids = [add(&engine, 1, &url).await, add(&engine, 2, &url).await];
            until("started", || {
                let announced = |id| engine.export_torrent(id).unwrap().runtime.announce_count > 0;
                ids.into_iter().all(announced)
            })
            .await;
            let scraped = |hashes: usize| {
                let sent = sent.lock();
                let scrape = |r: &&String| {
                    r.starts_with("GET /scrape") && r.matches("info_hash=").count() == hashes
                };
                sent.iter().find(scrape).cloned()
            };
            if scrapes {
                // The scheduler's own tick may already have scraped the first one alone.
                for id in ids {
                    engine.torrents.get(&id).unwrap().with_state(|s| {
                        s.scrape = Default::default();
                        s.scrape.after_announce(0, false);
                    });
                }
            }
            engine.send_due_scrapes();
            if !scrapes {
                tokio::time::sleep(Duration::from_millis(200)).await;
                assert_eq!(scraped(1).or(scraped(2)), None, "{profile}");
                continue;
            }
            until("scrape", || scraped(2).is_some()).await;
            let line = format!(
                "^GET /scrape\\?info_hash=({0})&info_hash=({0}) HTTP/1.1\r\nHost: [0-9.:]+\r\n\
                 User-Agent: Transmission/4.1.5\r\nAccept: \\*/\\*\r\nAccept-Encoding: deflate, gzip\r\n\r\n$",
                "(%01){20}|(%02){20}"
            );
            let raw = scraped(2).unwrap();
            assert!(regex::Regex::new(&line).unwrap().is_match(&raw), "{raw}");
        }
    }

    /// As captured: one peer ID and key for all torrents, kept on a resume and replaced by a
    /// restart, and one scrape per torrent and launch, before `started`.
    #[tokio::test]
    async fn utorrent_shares_its_identity_and_scrapes_on_load() {
        let dir = data_dir();
        let engine = open(dir.path()).await;
        pin(&engine, "utorrent@3.6.0_47390").await;
        let (url, sent) = recording_tracker("d8:intervali1800e5:peers0:e");
        let ids = [add(&engine, 1, &url).await, add(&engine, 2, &url).await];
        let started = |n: usize| {
            let sent = sent.lock();
            sent.iter().filter(|r| r.contains("event=started")).count() >= n
        };
        until("started", || started(2)).await;
        assert!(engine.pause_torrents(&ids).await.is_empty());
        assert!(engine.resume_torrents(&ids).await.is_empty());
        until("resumed", || started(4)).await;
        engine.send_due_scrapes();
        engine.shutdown().await;
        let first = std::mem::take(&mut *sent.lock());
        let engine = open(dir.path()).await;
        // Announces are spread out after a restart; a resume sends them now.
        assert!(engine.pause_torrents(&ids).await.is_empty());
        assert!(engine.resume_torrents(&ids).await.is_empty());
        until("restarted", || started(2)).await;
        let second = sent.lock().clone();

        let mut identities = Vec::new();
        for run in [&first, &second] {
            for hash in ["%01", "%02"] {
                let mut mine = run.iter().filter(|r| r.contains(&hash.repeat(20)));
                assert!(mine.next().unwrap().starts_with("GET /scrape?"));
                assert!(mine.all(|r| r.starts_with("GET /announce?")));
            }
            let announces = run.iter().filter(|r| r.starts_with("GET /announce?"));
            let mut ids: Vec<_> = announces
                .map(|r| (param(r, "peer_id"), param(r, "key")))
                .collect();
            ids.dedup();
            assert_eq!(ids.len(), 1, "{ids:?}");
            identities.push(ids[0]);
        }
        assert_ne!(identities[0].0, identities[1].0);
        assert_ne!(identities[0].1, identities[1].1);
    }

    /// The announce ignores `files`, so only the scrape learns of the leechers.
    #[tokio::test]
    async fn scraped_leechers_allow_uploads() {
        const BODY: &str = "d5:filesd20:\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\
            \x01\x01\x01\x01\x01\x01\x01\x01\x01\x01d8:completei3e10:incompletei12eee\
            8:intervali1800e5:peers0:e";
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        pin(&engine, "transmission@4.1.5").await;
        let id = add(&engine, 1, &recording_tracker(BODY).0).await;
        let count = || engine.export_torrent(id).unwrap().runtime.announce_count;
        until("started", || count() == 1).await;
        engine.torrents.get(&id).unwrap().with_state(|s| {
            s.scrape = Default::default();
            s.scrape.after_announce(0, false);
        });
        engine.send_due_scrapes();
        until("uploading", || engine.bandwidth.upload_speed_for(id) > 0).await;

        // An announce without the counts does not undo that.
        let none = AnnounceEvent::None;
        let failed = engine
            .announce_torrents(&[id], none, Default::default())
            .await;
        assert!(failed.is_empty());
        assert!(engine.bandwidth.upload_speed_for(id) > 0);
    }

    /// The recording server is the proxy here: the tracker's name does not exist, so announces
    /// can only arrive through it.
    #[tokio::test]
    async fn a_preset_proxy_carries_tracker_requests_and_stops_dials() {
        use std::sync::atomic::AtomicUsize;
        let peer = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = peer.local_addr().unwrap().port();
        let body = format!("d8:intervali1800e5:peersld2:ip9:127.0.0.14:porti{port}eeee");
        let (tracker, sent) = recording_tracker(Box::leak(body.into_boxed_str()));
        let dials = Arc::new(AtomicUsize::new(0));
        let seen = dials.clone();
        tokio::spawn(async move {
            while peer.accept().await.is_ok() {
                seen.fetch_add(1, Ordering::Relaxed);
            }
        });
        let config = EngineConfig {
            outbound_dial_allow_loopback: true,
            ..Default::default()
        };
        let engine = Engine::new(config, None).await.unwrap();
        pin(&engine, "transmission@4.1.5").await;
        engine.direct.public_ip.lock().ip = Some("203.0.113.7".parse().unwrap());
        engine.direct.public_ip.lock().refresh_after = Instant::now() + Duration::from_secs(60);

        add(&engine, 1, &tracker).await;
        until("dialled without a proxy", || {
            dials.load(Ordering::Relaxed) > 0
        })
        .await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        let before = dials.load(Ordering::Relaxed);
        sent.lock().clear();

        let proxy = tracker.trim_end_matches("/announce").to_string();
        let update = PresetPolicyUpdate {
            proxy: Some(Some(proxy.clone())),
            ..Default::default()
        };
        let default = crate::preset::DEFAULT_PRESET_ID;
        engine
            .update_preset_policy(default, update, false)
            .await
            .unwrap();
        let policy = engine.get_preset(default).unwrap().policy.load_full();
        let route = engine.route(&policy).unwrap();
        *route.public_ip.lock() = TrackerReportedIpCache {
            ip: Some("198.51.100.9".parse().unwrap()),
            refresh_after: Instant::now() + Duration::from_secs(60),
        };
        let id = add(&engine, 2, "http://tracker.invalid/announce").await;
        until("announced through the proxy", || {
            engine.export_torrent(id).unwrap().runtime.announce_count > 0
        })
        .await;
        engine.send_due_scrapes();
        let through = |path: &str| {
            let start = format!("GET http://tracker.invalid/{path}?info_hash=%02");
            sent.lock().iter().find(|r| r.starts_with(&start)).cloned()
        };
        until("scraped through the proxy", || through("scrape").is_some()).await;
        let announce = through("announce").unwrap();
        assert!(announce.contains("&ipv4=198.51.100.9 "), "{announce}");
        assert!(announce.contains("Host: tracker.invalid\r\n"), "{announce}");
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(dials.load(Ordering::Relaxed), before);
    }

    #[tokio::test]
    async fn tracker_id_stays_with_its_tracker() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let (with_id, _) = recording_tracker("d8:intervali1800e5:peers0:10:tracker id3:abce");
        let (other, seen) = recording_tracker("d8:intervali1800e5:peers0:e");
        let id = add(&engine, 1, &with_id).await;
        until("started", || {
            engine.export_torrent(id).unwrap().runtime.announce_count > 0
        })
        .await;
        *engine.torrents.get(&id).unwrap().tiers.write() = vec![vec![other]];
        let failed = engine
            .announce_torrents(&[id], AnnounceEvent::None, Default::default())
            .await;
        assert!(failed.is_empty());
        let seen = seen.lock();
        assert!(!seen[0].contains("trackerid"), "{}", seen[0]);
    }

    #[tokio::test]
    async fn only_the_oldest_libtorrent_clients_drop_leading_zeros() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        for r in engine.profiles.iter() {
            let id = r.key().0.as_str();
            if !id.starts_with("deluge@") && !id.starts_with("qbittorrent@") {
                continue;
            }
            let padded = (0..300).all(|_| {
                engine.identities.forget_info_hash(&[0; 20]);
                let key = engine.announce_key(&r.spec, &[0; 20], AnnounceEvent::Started);
                key.unwrap().len() == 8
            });
            let oldest = ["deluge@1.3.15", "qbittorrent@3.3.16"].contains(&id);
            assert_eq!(padded, !oldest, "{id}");
        }
    }

    fn meta(hash: u8, url: &str) -> MetainfoTorrent {
        MetainfoTorrent {
            name: format!("t{hash}"),
            info_hash: hex::encode([hash; 20]),
            info_hash_bytes: [hash; 20],
            trackers: TrackersHttp {
                tiers: vec![vec![url.into()]],
            },
            size: 1 << 40,
            download_before_seed: false,
        }
    }

    async fn add(engine: &Engine, hash: u8, url: &str) -> TorrentId {
        engine.add_torrent_metainfo(meta(hash, url)).await.unwrap()
    }

    async fn until(what: &str, mut done: impl FnMut() -> bool) {
        let end = Instant::now() + scheduler::slots::STOPPED_TIMEOUT + Duration::from_secs(5);
        while !done() {
            assert!(Instant::now() < end, "timed out: {what}");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    async fn open(dir: &std::path::Path) -> Arc<Engine> {
        Engine::new(EngineConfig::default(), Some(dir.to_path_buf()))
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn announce_in_flight_keeps_edited_counters() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let id = add(&engine, 1, &fake_tracker(Duration::from_millis(300), 9)).await;
        until("announce sent", || {
            engine.announce_inflight.load(Ordering::Relaxed) > 0
        })
        .await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        engine
            .update_torrent_transfer(id, None, None, Some(5_000))
            .await
            .unwrap();
        until("announce done", || {
            engine.export_torrent(id).unwrap().runtime.announce_count > 0
        })
        .await;
        assert!(engine.export_torrent(id).unwrap().uploaded >= Some(5_000));
    }

    #[tokio::test]
    async fn pausing_during_an_announce_keeps_it_out_of_the_swarm() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let id = add(&engine, 1, &fake_tracker(Duration::from_millis(300), 9)).await;
        until("announce sent", || {
            engine.announce_inflight.load(Ordering::Relaxed) > 0
        })
        .await;
        assert!(engine.pause_torrents(&[id]).await.is_empty());
        until("announces done", || {
            engine.announce_inflight.load(Ordering::Relaxed) == 0
        })
        .await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(engine.seeding_state.lock().delay.next_deadline().is_none());
        assert_eq!(engine.bandwidth.upload_speed_for(id), 0);
    }

    #[tokio::test]
    async fn auto_pause_and_edits_survive_a_restart() {
        let dir = data_dir();
        let engine = open(dir.path()).await;
        engine
            .presets
            .apply_policy(
                crate::preset::DEFAULT_PRESET_ID,
                PresetPolicyUpdate {
                    min_swarm_seeders_to_seed: Some(5),
                    ..Default::default()
                },
            )
            .unwrap();
        let id = add(&engine, 1, &fake_tracker(Duration::ZERO, 1)).await;
        until("auto-pause", || {
            engine.export_torrent(id).unwrap().state.is_stopped()
        })
        .await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        engine
            .update_torrent_transfer(id, None, None, Some(777))
            .await
            .unwrap();
        // Pausing one that a rule already stopped keeps the rule's reason.
        assert!(engine.pause_torrents(&[id]).await.is_empty());
        engine.shutdown().await;

        let saved = open(dir.path()).await.export_torrent(id).unwrap();
        assert_eq!(saved.reason, Some(crate::torrent::StopReason::TinySwarm));
        assert_eq!(saved.uploaded, Some(777));
    }

    #[tokio::test]
    async fn database_writes_keep_their_order() {
        let dir = data_dir();
        let engine = open(dir.path()).await;
        let url = fake_tracker(Duration::ZERO, 9);
        for hash in 1..=60 {
            let id = add(&engine, hash, &url).await;
            assert!(engine.pause_torrents(&[id]).await.is_empty());
            if hash % 2 == 0 {
                assert!(engine.remove_torrents(&[id]).await.is_empty());
            }
        }
        engine.shutdown().await;

        let saved = open(dir.path()).await.list_torrents().await;
        assert_eq!(saved.len(), 30, "deleted torrents came back");
        assert!(saved.iter().all(|t| t.state.is_stopped()));
    }

    #[tokio::test]
    async fn saving_during_a_delete_does_not_bring_it_back() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let url = fake_tracker(Duration::ZERO, 9);
        let saver = std::thread::spawn({
            let engine = engine.clone();
            move || {
                while !engine.shutting_down.load(Ordering::SeqCst) {
                    for r in engine.torrents.iter() {
                        r.value().mark_dirty();
                    }
                    engine.persist_dirty();
                }
            }
        });
        for hash in 1..=60 {
            let id = add(&engine, hash, &url).await;
            assert!(engine.remove_torrents(&[id]).await.is_empty());
        }
        engine.shutdown().await;
        saver.join().unwrap();
        engine.db.flush().await;
        assert!(engine.db.read_torrents().unwrap().is_empty());
    }

    /// Tracker that accepts connections and never answers. Returns its announce URL.
    fn silent_tracker() -> String {
        fake_tracker(Duration::from_secs(600), 9)
    }

    #[tokio::test]
    async fn silent_tracker_does_not_hold_up_a_bulk_delete() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let healthy = add(&engine, 1, &fake_tracker(Duration::ZERO, 9)).await;
        let stuck = add(&engine, 2, &silent_tracker()).await;
        // Dropping the call is what a closed browser tab does.
        let ids = [healthy, stuck];
        until("announced", || {
            ids.iter()
                .all(|id| engine.torrents.get(id).unwrap().state.lock().announced)
        })
        .await;
        let call = engine.remove_torrents(&ids);
        assert!(tokio::time::timeout(Duration::from_millis(500), call)
            .await
            .is_err());
        assert_eq!(engine.list_torrent_ids(), [stuck]);
        until("removed", || engine.list_torrent_ids().is_empty()).await;
    }

    #[tokio::test]
    async fn resumed_torrent_starts_only_after_its_stopped_is_done() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let id = add(&engine, 1, &fake_tracker(Duration::from_millis(300), 9)).await;
        until("started", || {
            engine.export_torrent(id).unwrap().runtime.announce_count == 1
        })
        .await;
        let pausing = tokio::spawn({
            let engine = engine.clone();
            async move { engine.pause_torrents(&[id]).await }
        });
        until("paused", || {
            engine.export_torrent(id).unwrap().state.is_stopped()
        })
        .await;
        engine.resume_torrents(&[id]).await;
        assert_eq!(
            engine.export_torrent(id).unwrap().state,
            TorrentState::Queued
        );
        pausing.await.unwrap();
        assert!(engine.export_torrent(id).unwrap().state.is_active());
    }

    #[tokio::test]
    async fn failed_save_is_retried_and_spares_the_others() {
        let dir = data_dir();
        let engine = open(dir.path()).await;
        let url = fake_tracker(Duration::ZERO, 9);
        let ids = [add(&engine, 1, &url).await, add(&engine, 2, &url).await];
        engine.pause_torrents(&ids).await;
        engine.db.flush().await;
        let other = rusqlite::Connection::open(dir.path().join("session.sqlite3")).unwrap();
        other
            .execute_batch(&format!(
                "CREATE TRIGGER fail BEFORE UPDATE ON torrent WHEN NEW.info_hash = '{}'
                 BEGIN SELECT RAISE(ABORT, 'no'); END;",
                ids[0]
            ))
            .unwrap();
        let dirty = |id| {
            engine
                .torrents
                .get(&id)
                .unwrap()
                .dirty
                .load(Ordering::Acquire)
        };
        for id in ids {
            engine.torrents.get(&id).unwrap().store_uploaded(777);
        }
        engine.persist_dirty();
        engine.db.flush().await;
        assert_eq!(ids.map(dirty), [true, false]);
        other.execute_batch("DROP TRIGGER fail;").unwrap();
        engine.persist_dirty();
        engine.db.flush().await;
        let saved = engine.db.read_torrents().unwrap();
        assert!(saved.iter().all(|t| t.uploaded == Some(777)));
    }

    #[tokio::test]
    async fn totals_filters_and_sorting_cover_every_torrent() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let url = fake_tracker(Duration::ZERO, 9);
        let mut ids = Vec::new();
        for hash in 1..=3 {
            ids.push(add(&engine, hash, &url).await);
        }
        assert!(engine.pause_torrents(&ids).await.is_empty());
        for (id, uploaded) in ids.iter().zip([20, 30, 10]) {
            let e = engine.torrents.get(id).unwrap();
            e.store_uploaded(uploaded);
        }
        let failing = engine.torrents.get(&ids[2]).unwrap();
        failing.set_lifecycle(TorrentState::Seeding);
        for _ in 0..5 {
            failing.bump_consecutive_fails();
        }
        drop(failing);

        let stats = engine.stats().await;
        assert_eq!((stats.uploaded, stats.size), (60, 3 << 40));
        assert_eq!((stats.attention_torrents, stats.left), (1, 0));
        assert_eq!(stats.first_done_secs, None);

        let names = |q: TorrentQuery| {
            let (items, total) = engine.list_torrents_paginated(&q);
            let names: Vec<_> = items.into_iter().map(|t| t.name).collect();
            (names.join(" "), total)
        };
        let by_ratio = TorrentQuery {
            sort: TorrentSort::Ratio,
            desc: true,
            limit: 2,
            ..Default::default()
        };
        assert_eq!(names(by_ratio), ("t2 t1".into(), 3));
        let failed = TorrentQuery {
            status: Some(crate::torrent::TorrentStatusFilter::Attention),
            ..Default::default()
        };
        assert_eq!(names(failed), ("t3".into(), 1));
        let found = TorrentQuery {
            search: " T1".into(),
            ..Default::default()
        };
        assert_eq!(names(found), ("t1".into(), 1));
    }

    #[tokio::test]
    async fn announce_pages_hold_while_new_ones_arrive() {
        let engine = Engine::new(EngineConfig::default(), None).await.unwrap();
        let id = add(&engine, 1, &fake_tracker(Duration::ZERO, 9)).await;
        until("started", || {
            engine.export_torrent(id).unwrap().runtime.announce_count > 0
        })
        .await;
        let announce = |n: usize| {
            let engine = &engine;
            async move {
                for _ in 0..n {
                    let (event, o) = (AnnounceEvent::None, AnnounceQueryOverrides::default());
                    assert!(engine.announce_torrents(&[id], event, o).await.is_empty());
                }
                engine.db.flush().await;
            }
        };
        let read = |before, after| {
            let hash = id.to_string();
            let (items, total) = engine.read_announces(&hash, 2, before, after).unwrap();
            let seqs: Vec<_> = items.iter().map(|a| a.seq).collect();
            (seqs, total)
        };
        announce(4).await;
        assert_eq!(read(None, None), (vec![4, 3], 5));
        announce(1).await;
        assert_eq!(read(Some(3), None), (vec![2, 1], 6));
        assert_eq!(read(Some(1), None), (vec![0], 6));
        assert_eq!(read(None, Some(4)), (vec![5], 6));
    }
}

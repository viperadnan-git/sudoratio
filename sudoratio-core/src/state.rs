//! In-memory core state: torrent rows, profiles, HTTP client, bandwidth, seeding bookkeeping.

use std::sync::atomic::{AtomicBool, AtomicU16, AtomicUsize};
use std::sync::Arc;

use arc_swap::ArcSwap;
use dashmap::DashMap;
use parking_lot::Mutex;
use tokio::sync::{mpsc, Mutex as AsyncMutex, Notify, Semaphore};

use crate::announce::identity::AnnounceIdentities;
use crate::announce::route::Route;
use crate::bandwidth::BandwidthDispatcher;
use crate::config::EngineConfig;
use crate::estimate::finite;
use crate::profile::{generate_key, generate_peer_id, ClientProfileSpec, PeerId};
use crate::scheduler::delay_queue::DelayQueue;
use crate::torrent::TorrentEntry;
use crate::torrent::{
    AnnounceEvent, AnnounceTrace, ClientProfileId, Torrent, TorrentId, TorrentRuntime,
    TorrentState, TrackersHttp,
};

pub(crate) struct ClientProfileRecord {
    pub(crate) spec: Arc<ClientProfileSpec>,
    /// Client family name (e.g. `qbittorrent`); same across all variants from one doc.
    pub(crate) client: Arc<str>,
    /// Raw TOML of the client doc the variant was registered from. Shared (Arc-cloned) by
    /// every variant of the same doc.
    pub(crate) source: Arc<str>,
    /// Bundled clients ship inside the binary and cannot be edited or deleted.
    pub(crate) bundled: bool,
}

pub struct Engine {
    pub(crate) config: ArcSwap<EngineConfig>,
    pub(crate) presets: Arc<crate::preset::PresetRegistry>,
    pub(crate) db: crate::persistence::Persistence,
    pub(crate) data_dir: Option<std::path::PathBuf>,
    pub(crate) profiles: DashMap<ClientProfileId, Arc<ClientProfileRecord>>,
    /// Held while a client file is read, changed and saved.
    pub(crate) client_edits: tokio::sync::Mutex<()>,
    pub(crate) torrents: DashMap<TorrentId, TorrentEntry>,
    pub(crate) direct: Arc<Route>,
    /// By proxy URL. Emptied when a preset changes its proxy.
    pub(crate) proxied: DashMap<String, Arc<Route>>,
    pub(crate) bandwidth: Arc<BandwidthDispatcher>,
    /// Set once on shutdown so the orchestrator loop can break out cleanly.
    pub(crate) shutting_down: AtomicBool,
    pub(crate) seeding_state: Mutex<SeedingState>,
    pub(crate) seeding_task: AsyncMutex<Option<tokio::task::JoinHandle<()>>>,
    /// Limits concurrent tracker HTTP announces; `None` = unlimited.
    pub(crate) announce_concurrency: Option<Arc<Semaphore>>,
    pub(crate) announce_inflight: AtomicUsize,
    /// Wakes the seeding orchestrator when the announce delay queue gains or advances a deadline.
    pub(crate) orchestrator_notify: Arc<Notify>,
    /// All `peer_id` and tracker `key` caches; `renew` in the profile says how long they last.
    pub(crate) identities: AnnounceIdentities,
    /// Optional fan-out for announce traces (set by the embedder to persist or stream history).
    /// `None` means traces are dropped after the engine reads what it needs from them.
    pub(crate) announce_sink: Mutex<Option<mpsc::UnboundedSender<(TorrentId, AnnounceTrace)>>>,
    /// BT peer-listener bound port; `0` = not running.
    pub(crate) listening_port: AtomicU16,
    pub(crate) peer_listener_task: AsyncMutex<Option<tokio::task::JoinHandle<()>>>,
    pub(crate) dial_global_sem: Arc<Semaphore>,
}

#[derive(Default)]
pub(crate) struct SeedingState {
    pub delay: DelayQueue,
}

impl Engine {
    pub(crate) fn announce_peer_id(
        &self,
        client: &ClientProfileSpec,
        info_hash: &[u8; 20],
        event: AnnounceEvent,
    ) -> PeerId {
        let spec = &client.peer_id;
        if spec.shared {
            let ids = &self.identities.shared_peer_id;
            let id = ids.entry((client.id.clone(), spec.clone()));
            return *id.or_insert_with(|| generate_peer_id(spec));
        }
        let ids = &self.identities.peer_id;
        ids.get(info_hash, event, spec.renew, || generate_peer_id(spec))
    }

    /// The tracker `key`, if the client sends one.
    pub(crate) fn announce_key(
        &self,
        client: &ClientProfileSpec,
        info_hash: &[u8; 20],
        event: AnnounceEvent,
    ) -> Option<String> {
        let spec = client.key.as_ref()?;
        if spec.keep_on_restart {
            if let Some(e) = self.torrents.get(&TorrentId(*info_hash)) {
                let key = e.with_state(|s| {
                    s.tracker_key
                        .get_or_insert_with(|| generate_key(spec))
                        .clone()
                });
                return Some(key);
            }
        }
        if spec.shared {
            let keys = &self.identities.shared_key;
            let key = keys.entry((client.id.clone(), spec.clone()));
            return Some(key.or_insert_with(|| generate_key(spec)).clone());
        }
        let keys = &self.identities.key;
        Some(keys.get(info_hash, event, spec.renew, || generate_key(spec)))
    }

    /// Forward an announce trace to the embedder sink (optional) and persist to SQLite.
    pub(crate) fn emit_announce_trace(&self, tid: TorrentId, trace: AnnounceTrace) {
        if let Some(e) = self.torrents.get(&tid) {
            self.queue_save(tid, e.value(), Some(trace.clone()));
        }
        if let Some(tx) = self.announce_sink.lock().as_ref() {
            if tx.send((tid, trace)).is_err() {
                tracing::warn!(?tid, "announce trace dropped: subscriber closed");
            }
        }
    }

    pub(crate) fn torrent_snapshot(&self, id: TorrentId, e: &TorrentEntry) -> Torrent {
        let snap = e.snapshot();
        let uploaded_total = e.uploaded();
        let n = snap.announce_count;
        let work = self.work_left(id, e);
        let eta_secs = match snap.state {
            TorrentState::Downloading => finite(work.download),
            TorrentState::Seeding => work.target.and_then(finite),
            _ => None,
        };
        Torrent {
            id,
            info_hash: e.info_hash.as_ref().map(|s| s.to_string()),
            preset_id: e.preset_id(),
            client: snap.client.map(|c| c.id.clone()),
            own_client: snap.own_client,
            name: e.name.to_string(),
            size: Some(e.size),
            downloaded: Some(e.downloaded()),
            uploaded: Some(uploaded_total),
            left: Some(snap.left),
            download_speed: Some(self.bandwidth.download_speed_for(id)),
            upload_speed: Some(self.bandwidth.upload_speed_for(id)),
            seeders: snap.last_seeders,
            leechers: snap.last_leechers,
            state: snap.state,
            reason: snap.state.reason(),
            download_before_seed: e.download_first,
            trackers: TrackersHttp {
                tiers: e.tiers.read().clone(),
            },
            current_tracker: e.current_tracker(),
            announce_interval: (n > 0).then_some(snap.last_announce_interval_seconds),
            min_announce_interval: (n > 0 && snap.last_min_interval_seconds > 0)
                .then_some(snap.last_min_interval_seconds),
            last_announced_at: (snap.last_successful_announce_unix_ms > 0)
                .then_some(snap.last_successful_announce_unix_ms),
            eta_secs,
            next_announce_at: (snap.state.is_active() && snap.next_announce_unix_ms > 0)
                .then_some(snap.next_announce_unix_ms),
            tracker_failing: e.tracker_failing(),
            queue_position: snap.queue_position,
            runtime: TorrentRuntime {
                info_hash_bytes: e.info_hash_bytes,
                tier_index: snap.tier_index,
                intra_index: snap.intra_index,
                announce_count: snap.announce_count,
                last_announce_interval_seconds: snap.last_announce_interval_seconds,
                last_min_interval_seconds: snap.last_min_interval_seconds,
                last_successful_announce_unix_ms: snap.last_successful_announce_unix_ms,
                consecutive_fails: snap.consecutive_fails,
                tracker_key: snap.tracker_key,
            },
        }
    }

    pub fn export_torrent(&self, id: TorrentId) -> Option<Torrent> {
        self.torrents
            .get(&id)
            .map(|e| self.torrent_snapshot(id, e.value()))
    }

    /// Bandwidth tick: peer-aware speeds, upload accumulation, simulated download bytes, download→seed transition.
    pub(crate) async fn transfer_tick(self: &Arc<Self>) {
        self.bandwidth.tick_with_torrent_rows(&self.torrents);
        let tick_ms = self.bandwidth.tick_ms().max(1);
        let mut completed: Vec<TorrentId> = Vec::new();
        for (tid, dps) in self.bandwidth.download_speed_pairs() {
            let Some(row) = self.torrents.get(&tid) else {
                continue;
            };
            if !row.download_first {
                continue;
            }
            let delta = dps.saturating_mul(tick_ms) / 1000;
            if delta == 0 {
                continue;
            }
            // Detect the `left>0 → 0` edge; phase is derived elsewhere.
            let just_completed = row.with_state(|s| {
                if s.left == 0 {
                    return false;
                }
                let applied = delta.min(s.left);
                s.left = s.left.saturating_sub(applied);
                s.left == 0
            });
            if just_completed {
                if row.lifecycle() == TorrentState::Downloading {
                    row.set_lifecycle(TorrentState::Seeding);
                }
                completed.push(tid);
            }
        }
        if !completed.is_empty() {
            let mut st = self.seeding_state.lock();
            for tid in &completed {
                st.delay
                    .add_or_replace(*tid, AnnounceEvent::Completed, std::time::Duration::ZERO);
            }
            drop(st);
            self.orchestrator_notify.notify_one();
            self.bandwidth
                .resample_many(completed.iter().copied(), &self.torrents);
        }

        // Catch ratio overshoot or grace expiry within one bandwidth tick.
        let mut stopped: Vec<TorrentId> = self
            .torrents
            .iter()
            .filter(|r| r.lifecycle().is_active())
            .map(|r| *r.key())
            .collect();
        let mut freed_slot = false;
        stopped.retain(|&tid| {
            crate::scheduler::pause_reason(self, tid).is_some_and(|reason| {
                freed_slot = true;
                crate::scheduler::slots::leave_swarm(self, tid, TorrentState::Stopped(reason))
            })
        });
        if freed_slot {
            self.settle(stopped).await;
        }
    }
}

//! Lifecycle transitions: promote, pause, resume, remove.
//!
//! Active set and wait queue are derived from each torrent's `TorrentState`,
//! never stored separately.

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use crate::error::SudoratioError;
use crate::state::Engine;
use crate::torrent::{
    AnnounceEvent, AnnounceQueryOverrides, TorrentId, TorrentState, TransferPhase,
};

/// How long a tracker gets to answer a `stopped`.
pub(crate) const STOPPED_TIMEOUT: Duration = Duration::from_secs(if cfg!(test) { 2 } else { 10 });

/// Eligible to enter the queue: has trackers and is not stopped.
fn is_eligible(inner: &Engine, tid: TorrentId) -> bool {
    let Some(e) = inner.torrents.get(&tid) else {
        return false;
    };
    !e.tiers.read().iter().all(|t| t.is_empty()) && !e.lifecycle().is_stopped()
}

fn preset_id_of(inner: &Engine, tid: TorrentId) -> Option<String> {
    inner.torrents.get(&tid).map(|e| e.preset_id())
}

fn count_active_in_preset(inner: &Engine, preset_id: &str) -> usize {
    inner
        .torrents
        .iter()
        .filter(|r| r.lifecycle().is_active() && *r.preset_id.read() == preset_id)
        .count()
}

fn cap_for_preset(inner: &Engine, preset_id: &str) -> usize {
    inner
        .presets
        .get(preset_id)
        .map(|p| p.policy.load().max_active_torrents.max(1))
        .unwrap_or(1)
}

/// The torrents that fill the free slots of `preset_id`, lowest `queue_position` first.
fn next_queued_in_preset(inner: &Engine, preset_id: &str) -> Vec<TorrentId> {
    let mut active = 0;
    let mut ready = Vec::new();
    for r in inner.torrents.iter() {
        if *r.preset_id.read() != preset_id {
            continue;
        }
        let s = r.state.lock();
        if s.state.is_active() {
            active += 1;
        } else if s.is_ready() {
            ready.push((s.queue_position, *r.key()));
        }
    }
    ready.sort_unstable_by_key(|&(position, id)| (position, id.0));
    ready.truncate(cap_for_preset(inner, preset_id).saturating_sub(active));
    ready.into_iter().map(|(_, id)| id).collect()
}

fn all_preset_ids(inner: &Engine) -> Vec<String> {
    inner.presets.list().iter().map(|p| p.id.clone()).collect()
}

fn promote_to_active(inner: &Engine, tid: TorrentId, delay: Duration) {
    let promoted = inner.torrents.get(&tid).is_some_and(|e| {
        let active_state = match e.transfer_phase() {
            TransferPhase::Downloading => TorrentState::Downloading,
            TransferPhase::Seeding => TorrentState::Seeding,
        };
        let totals = (e.uploaded(), e.downloaded());
        e.with_state(|s| {
            // It may have left the queue since it was picked.
            let ready = s.is_ready();
            if ready {
                s.session_start = totals;
                s.state = active_state;
            }
            ready
        })
    });
    if !promoted {
        return;
    }
    let mut st = inner.seeding_state.lock();
    super::enqueue(inner, &mut st.delay, tid, AnnounceEvent::Started, delay);
    drop(st);
    inner.orchestrator_notify.notify_one();
}

pub(crate) async fn try_fill_slots(inner: &Engine) {
    fill_slots(inner, 0).await;
}

/// Random per-torrent Started delay in `[0, max_secs)`; avoids a restart-time announce burst.
pub(crate) async fn try_fill_slots_with_jitter(inner: &Engine, max_secs: u64) {
    fill_slots(inner, max_secs).await;
}

async fn fill_slots(inner: &Engine, jitter_max_secs: u64) {
    if inner.shutting_down.load(Ordering::SeqCst) {
        return;
    }
    for preset_id in all_preset_ids(inner) {
        for tid in next_queued_in_preset(inner, &preset_id) {
            promote_to_active(inner, tid, sample_delay(jitter_max_secs));
        }
    }
}

fn sample_delay(jitter_max_secs: u64) -> Duration {
    if jitter_max_secs == 0 {
        return Duration::ZERO;
    }
    use rand::RngExt;
    let mut rng = rand::rng();
    Duration::from_secs(rng.random_range(0..jitter_max_secs))
}

/// Auto-assign the next free queue position.
pub(crate) fn next_queue_position(inner: &Engine) -> u32 {
    inner
        .torrents
        .iter()
        .map(|r| r.queue_position())
        .max()
        .map(|m| m.saturating_add(1))
        .unwrap_or(0)
}

/// Insert a freshly added torrent into the queue and promote if a slot is free.
pub(crate) async fn request_slot_for_torrent(inner: &Engine, tid: TorrentId) {
    if inner.shutting_down.load(Ordering::SeqCst) {
        return;
    }
    if !is_eligible(inner, tid) {
        return;
    }
    if let Some(e) = inner.torrents.get(&tid) {
        if !e.lifecycle().is_active() {
            e.set_lifecycle(TorrentState::Queued);
        }
    }
    try_fill_slots(inner).await;
}

/// Take a torrent out of the swarm. The state changes before any `stopped` is sent, so an
/// announce still in flight cannot schedule another one. One already stopped keeps its reason.
/// Returns whether the caller owes the tracker an [`announce_stopped`].
pub(crate) fn leave_swarm(inner: &Engine, tid: TorrentId, to: TorrentState) -> bool {
    let (was_active, owes_stopped) = match inner.torrents.get(&tid) {
        Some(e) => e.with_state(|s| {
            let was_active = s.state.is_active();
            if !s.state.is_stopped() {
                s.state = to;
            }
            let owes_stopped = was_active && std::mem::take(&mut s.announced);
            s.leaving |= owes_stopped;
            (was_active, owes_stopped)
        }),
        None => return false,
    };
    inner.seeding_state.lock().delay.remove_torrent(tid);
    inner.orchestrator_notify.notify_one();
    if was_active {
        inner.bandwidth.unregister_torrent(tid);
    }
    owes_stopped
}

/// Put a stopped torrent back in the queue; the caller refills slots.
pub(crate) fn requeue(inner: &Engine, tid: TorrentId) {
    if let Some(e) = inner.torrents.get(&tid) {
        e.with_state(|s| {
            if s.state.is_stopped() {
                s.state = TorrentState::Queued;
                s.zero_leechers_since = None;
                s.consecutive_fails = 0;
            }
        });
    }
}

/// Best-effort final `stopped`; never retried. The torrent may start again afterwards.
pub(crate) async fn announce_stopped(inner: &Engine, tid: TorrentId) {
    let overrides = AnnounceQueryOverrides::default();
    if let Err(e) = inner
        .exec_tracker_announce(tid, AnnounceEvent::Stopped, &overrides)
        .await
    {
        tracing::warn!(torrent_id = %tid, error = %e, "stopped announce failed");
    }
    if let Some(e) = inner.torrents.get(&tid) {
        e.state.lock().leaving = false;
    }
}

/// [`announce_stopped`] for many torrents at once; real clients don't space them out.
pub(crate) async fn announce_all_stopped(inner: &Arc<Engine>, ids: Vec<TorrentId>) {
    let mut set = tokio::task::JoinSet::new();
    for tid in ids {
        let inner = inner.clone();
        set.spawn(async move { announce_stopped(&inner, tid).await });
    }
    while set.join_next().await.is_some() {}
}

/// Move a torrent to a different preset, queueing it there if no slot is free. Returns whether
/// the caller owes the tracker an [`announce_stopped`]; the caller also refills slots.
pub(crate) async fn move_torrent_to_preset(
    inner: &Engine,
    tid: TorrentId,
    new_preset_id: &str,
) -> Result<bool, SudoratioError> {
    let new_preset = inner
        .presets
        .get(new_preset_id)
        .ok_or(SudoratioError::PresetNotFound)?;
    let prev_preset_id = preset_id_of(inner, tid).ok_or(SudoratioError::TorrentNotFound)?;
    if prev_preset_id == new_preset_id {
        return Ok(false);
    }

    // Cross-client moves are rejected: a fresh peer_id mid-session would
    // announce non-zero counters, which a real client never does.
    let old_profile = inner.resolve_profile_for_torrent(tid).await;
    let new_profile = inner
        .effective_profile(&new_preset.policy.load_full())
        .await;
    if old_profile != new_profile {
        return Err(SudoratioError::PresetClientMismatch);
    }

    let evict = super::is_active(inner, tid)
        && count_active_in_preset(inner, new_preset_id) >= cap_for_preset(inner, new_preset_id);
    inner
        .torrents
        .get(&tid)
        .ok_or(SudoratioError::TorrentNotFound)?
        .set_preset(new_preset_id.to_string(), new_preset.policy.clone());
    let stopped = evict && leave_swarm(inner, tid, TorrentState::Queued);
    inner.bandwidth.sync_torrent_to_policy(tid, &inner.torrents);
    Ok(stopped)
}

#[cfg(test)]
pub(crate) mod tests {
    use crate::config::EngineConfig;
    use crate::preset::{PresetPolicy, PresetPolicyUpdate, DEFAULT_PRESET_ID};
    use crate::state::Engine;
    use crate::torrent::{MetainfoTorrent, TorrentQuery, TorrentState};

    fn engine_with_cap(cap: usize) -> std::sync::Arc<Engine> {
        let e = Engine::new_in_memory(EngineConfig::default());
        e.presets
            .apply_policy(
                DEFAULT_PRESET_ID,
                PresetPolicyUpdate {
                    max_active_torrents: Some(cap),
                    ..Default::default()
                },
            )
            .unwrap();
        e
    }

    pub(crate) fn meta(name: &str, hash: u8) -> MetainfoTorrent {
        MetainfoTorrent {
            name: name.into(),
            info_hash: hex::encode([hash; 20]),
            info_hash_bytes: [hash; 20],
            trackers: crate::torrent::TrackersHttp {
                tiers: vec![vec!["http://127.0.0.1:1/announce".into()]],
            },
            size: 1024,
            download_before_seed: false,
        }
    }

    #[tokio::test]
    async fn cap_one_keeps_extras_in_wait_queue() {
        let engine = engine_with_cap(1);
        let _ = engine.add_torrent_metainfo(meta("a", 1)).await;
        let _ = engine.add_torrent_metainfo(meta("b", 2)).await;
        let _ = engine.add_torrent_metainfo(meta("c", 3)).await;
        let stats = engine.stats().await;
        assert_eq!(stats.active_torrents, 1);
        assert_eq!(stats.waiting_torrents, 2);
        engine.shutdown().await;
    }

    #[tokio::test]
    async fn growing_cap_promotes_waiting_torrents() {
        let engine = engine_with_cap(1);
        for i in 1..=4 {
            let _ = engine.add_torrent_metainfo(meta(&format!("t{i}"), i)).await;
        }
        assert_eq!(engine.stats().await.waiting_torrents, 3);
        engine
            .update_preset_policy(
                DEFAULT_PRESET_ID,
                PresetPolicyUpdate {
                    max_active_torrents: Some(3),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let stats = engine.stats().await;
        assert_eq!(stats.active_torrents, 3);
        assert_eq!(stats.waiting_torrents, 1);
        engine.shutdown().await;
    }

    #[tokio::test]
    async fn paused_torrent_is_ineligible() {
        let engine = engine_with_cap(2);
        let id = engine.add_torrent_metainfo(meta("p", 7)).await.unwrap();
        assert!(engine.pause_torrents(&[id]).await.is_empty());
        let stats = engine.stats().await;
        assert_eq!(stats.active_torrents, 0);
        assert_eq!(stats.waiting_torrents, 0);
        assert!(engine.resume_torrents(&[id]).await.is_empty());
        assert_eq!(engine.stats().await.active_torrents, 1);
        engine.shutdown().await;
    }

    #[tokio::test]
    async fn resume_forgets_earlier_failures() {
        let engine = engine_with_cap(1);
        let id = engine.add_torrent_metainfo(meta("a", 1)).await.unwrap();
        for _ in 0..5 {
            engine.bump_consecutive_fails(id);
        }
        assert!(engine.export_torrent(id).unwrap().tracker_failing);
        assert!(engine.pause_torrents(&[id]).await.is_empty());
        assert!(engine.resume_torrents(&[id]).await.is_empty());
        assert_eq!(engine.bump_consecutive_fails(id), 1);
    }

    #[tokio::test]
    async fn current_tracker_follows_failover() {
        let engine = engine_with_cap(1);
        let mut torrent = meta("a", 1);
        let (first, second) = ("http://127.0.0.1:1/a", "http://127.0.0.1:1/b");
        torrent.trackers.tiers = vec![vec![first.into()], vec![second.into()]];
        let id = engine.add_torrent_metainfo(torrent).await.unwrap();
        let current = || engine.export_torrent(id).unwrap().current_tracker;
        assert_eq!(current().as_deref(), Some(first));
        engine.torrents.get(&id).unwrap().advance_tracker();
        assert_eq!(current().as_deref(), Some(second));
    }

    #[tokio::test]
    async fn pages_follow_queue_order() {
        let engine = engine_with_cap(1);
        for i in [5, 3, 9, 1] {
            let name = format!("t{i}");
            engine.add_torrent_metainfo(meta(&name, i)).await.unwrap();
        }
        let (items, total) = engine.list_torrents_paginated(&TorrentQuery {
            offset: 1,
            limit: 2,
            ..Default::default()
        });
        let names: Vec<_> = items.iter().map(|t| t.name.as_str()).collect();
        assert_eq!((names, total), (vec!["t3", "t9"], 4));
        engine.shutdown().await;
    }

    #[tokio::test]
    async fn bulk_pause_frees_every_slot_before_refilling() {
        let engine = engine_with_cap(2);
        let mut ids = Vec::new();
        for i in 1..=4 {
            let name = format!("t{i}");
            ids.push(engine.add_torrent_metainfo(meta(&name, i)).await.unwrap());
        }
        let unknown = crate::torrent::TorrentId([99; 20]);
        // t3 is queued: refilling between the pauses would start it and then stop it again.
        let failed = engine
            .pause_torrents(&[ids[0], ids[1], ids[2], unknown])
            .await;
        assert_eq!(failed.len(), 1);
        assert_eq!(failed[0].0, unknown);
        assert_eq!(
            engine
                .read_announces(&ids[2].to_string(), 9, None, None)
                .unwrap()
                .1,
            0
        );
        let stats = engine.stats().await;
        assert_eq!((stats.active_torrents, stats.waiting_torrents), (1, 0));
        engine.shutdown().await;
    }

    #[tokio::test]
    async fn stopped_is_owed_only_after_an_announce() {
        // Nothing runs the queue in memory, so `started` stays pending.
        let engine = engine_with_cap(1);
        let id = engine.add_torrent_metainfo(meta("a", 1)).await.unwrap();
        let leave = || super::leave_swarm(&engine, id, TorrentState::Queued);
        assert!(!leave());

        // It can take a slot again at once: no `stopped` is pending.
        super::try_fill_slots(&engine).await;
        assert!(engine.torrents.get(&id).unwrap().begin_announce());
        assert!(leave());
        assert!(!leave());

        super::announce_stopped(&engine, id).await;
        super::try_fill_slots(&engine).await;
        assert_eq!(engine.stats().await.active_torrents, 1);
        assert!(!leave());
    }

    #[tokio::test]
    async fn rule_frees_the_slot_of_a_torrent_that_never_announced() {
        let engine = engine_with_cap(1);
        let first = engine.add_torrent_metainfo(meta("a", 1)).await.unwrap();
        let second = engine.add_torrent_metainfo(meta("b", 2)).await.unwrap();
        engine
            .torrents
            .get(&first)
            .unwrap()
            .store_uploaded(1024 * 1024);
        engine.transfer_tick().await;
        let state = |id| engine.export_torrent(id).unwrap().state;
        assert!(state(first).is_stopped());
        assert!(state(second).is_active());
    }

    // Silences unused-import warning when not all helpers consumed in this file.
    #[allow(dead_code)]
    fn _phantom(_: PresetPolicy) {}
}

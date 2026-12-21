//! Always-on orchestrator: scheduler loop + per-announce dispatch. Slot management lives in
//! [`slots`]; the deadline heap lives in [`delay_queue`].

pub(crate) mod delay_queue;
pub(crate) mod slots;

pub(crate) use slots::{request_slot_for_torrent, try_fill_slots, try_fill_slots_with_jitter};

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::state::Engine;
use crate::torrent::{AnnounceEvent, AnnounceQueryOverrides, StopReason, TorrentId, TorrentState};

const MAX_CONSECUTIVE_FAILS: u32 = 5;

/// What a crash can lose. qBittorrent saves its resume data this often too.
const SAVE_INTERVAL: Duration = Duration::from_secs(60);

fn should_pause_tiny_swarm(inner: &Engine, tid: TorrentId) -> bool {
    let Some(e) = inner.torrents.get(&tid) else {
        return false;
    };
    let policy = e.policy_snapshot();
    let min = policy.min_swarm_seeders_to_seed;
    if min == 0 {
        return false;
    }
    let seeders = e.state.lock().last_seeders;
    matches!(seeders, Some(n) if n < min)
}

fn should_pause_no_leechers(inner: &Engine, tid: TorrentId) -> bool {
    let Some(e) = inner.torrents.get(&tid) else {
        return false;
    };
    let policy = e.policy_snapshot();
    if !policy.pause_torrent_with_zero_leechers {
        return false;
    }
    let since = e.state.lock().zero_leechers_since;
    let Some(since_ms) = since else {
        return false;
    };
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let elapsed_secs = now_ms.saturating_sub(since_ms) / 1000;
    elapsed_secs >= policy.pause_torrent_with_zero_leechers_grace
}

fn tracker_reschedule_delay_secs(
    out: &crate::torrent::AnnounceOutcome,
    jitter_max_secs: u32,
) -> u32 {
    let iv = out.announce_interval.unwrap_or(5);
    let mi = out.min_interval.unwrap_or(0);
    let base = iv.max(mi).max(1);
    if jitter_max_secs == 0 {
        return base;
    }
    let mut rng = rand::rng();
    let extra = rand::RngExt::random_range(&mut rng, 0..=jitter_max_secs);
    base.saturating_add(extra)
}

/// Schedule the announce that follows one just sent, unless the torrent was stopped or got a
/// newer event (`started`, `completed`) while that one was in flight. A `started` retry goes
/// ahead of any other event: bandwidth is registered only once it succeeds.
async fn schedule_next(
    inner: &Engine,
    torrent_id: TorrentId,
    event: AnnounceEvent,
    delay: Duration,
) {
    let mut st = inner.seeding_state.lock();
    let keep_queued = match st.delay.event_for(torrent_id) {
        None => false,
        Some(queued) => event != AnnounceEvent::Started || queued == AnnounceEvent::Started,
    };
    if !is_active(inner, torrent_id) || keep_queued {
        return;
    }
    st.delay.add_or_replace(torrent_id, event, delay);
    inner.orchestrator_notify.notify_one();
}

fn is_active(inner: &Engine, tid: TorrentId) -> bool {
    let row = inner.torrents.get(&tid);
    row.is_some_and(|e| e.lifecycle().is_active())
}

/// Wait until the next announce deadline or until the queue is rescheduled.
async fn orchestrator_wait(inner: &Engine, next_deadline: Option<Instant>) {
    match next_deadline {
        None => {
            inner.orchestrator_notify.notified().await;
        }
        Some(deadline) => {
            let now = Instant::now();
            if deadline <= now {
                tokio::task::yield_now().await;
                return;
            }
            let dur = deadline.saturating_duration_since(now);
            tokio::select! {
                _ = tokio::time::sleep(dur) => {}
                _ = inner.orchestrator_notify.notified() => {}
            }
        }
    }
}

pub(crate) async fn run_loop(inner: Arc<Engine>) {
    let sem = Arc::new(tokio::sync::Semaphore::new(3));
    let bw_ms = inner.config.load().bandwidth_tick_ms.max(1);
    let mut t_bw = tokio::time::interval(Duration::from_millis(bw_ms));
    t_bw.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut t_save = tokio::time::interval(SAVE_INTERVAL);
    loop {
        if inner.shutting_down.load(Ordering::SeqCst) {
            break;
        }

        loop {
            let due = {
                let mut st = inner.seeding_state.lock();
                st.delay.pop_due(Instant::now())
            };
            if due.is_empty() {
                break;
            }
            for (tid, ev) in due {
                let inner2 = inner.clone();
                let sem2 = sem.clone();
                tokio::spawn(async move {
                    let Ok(_permit) = sem2.acquire_owned().await else {
                        return;
                    };
                    handle_queued_announce(inner2, tid, ev).await;
                });
            }
        }

        let next_deadline = {
            let st = inner.seeding_state.lock();
            st.delay.next_deadline()
        };

        tokio::select! {
            _ = t_bw.tick() => {
                inner.transfer_tick().await;
            }
            _ = t_save.tick() => inner.persist_dirty(),
            _ = orchestrator_wait(&inner, next_deadline) => {}
        }
    }
}

async fn auto_pause(inner: &Engine, tid: TorrentId, reason: StopReason) {
    if !is_active(inner, tid) {
        return;
    }
    if slots::leave_swarm(inner, tid, TorrentState::Stopped(reason)) {
        slots::announce_stopped(inner, tid).await;
    }
    try_fill_slots(inner).await;
    inner.persist_dirty();
}

/// The preset rule that stops this torrent now, if any.
pub(crate) fn pause_reason(inner: &Engine, tid: TorrentId) -> Option<StopReason> {
    if should_pause_tiny_swarm(inner, tid) {
        Some(StopReason::TinySwarm)
    } else if should_pause_no_leechers(inner, tid) {
        Some(StopReason::NoLeechers)
    } else if inner.has_reached_upload_ratio_limit(tid) {
        Some(StopReason::UploadRatio)
    } else {
        None
    }
}

/// Tracker error path: bump fail count; pause as `TrackerFailed` when the
/// limit is hit (slot is freed but the torrent stays in the engine, requiring
/// user resume), otherwise reschedule the same event after the last interval.
async fn handle_announce_error(inner: &Engine, tid: TorrentId, retry_event: AnnounceEvent) {
    if inner.bump_consecutive_fails(tid) >= MAX_CONSECUTIVE_FAILS {
        auto_pause(inner, tid, StopReason::TrackerFailed).await;
        return;
    }
    let iv = Duration::from_secs(u64::from(inner.last_interval_secs(tid)));
    schedule_next(inner, tid, retry_event, iv).await;
}

async fn handle_queued_announce(inner: Arc<Engine>, tid: TorrentId, ev: AnnounceEvent) {
    // Stopped while waiting for a permit.
    if !is_active(&inner, tid) {
        return;
    }
    let res = inner
        .exec_tracker_announce(tid, ev, &AnnounceQueryOverrides::default())
        .await;
    if ev == AnnounceEvent::Started && res.is_ok() {
        inner.register_bandwidth_for_torrent(tid);
    }
    // Stopped while this was in flight.
    if !is_active(&inner, tid) {
        inner.bandwidth.unregister_torrent(tid);
        return;
    }
    match res {
        Ok(out) => {
            inner.post_announce_success(tid, &out);
            if let Some(reason) = pause_reason(&inner, tid) {
                auto_pause(&inner, tid, reason).await;
                return;
            }
            inner.reset_consecutive_fails(tid);
            let jitter = inner
                .torrents
                .get(&tid)
                .map(|e| e.policy_snapshot().max_announce_jitter)
                .unwrap_or(0);
            let iv = Duration::from_secs(u64::from(tracker_reschedule_delay_secs(&out, jitter)));
            schedule_next(&inner, tid, AnnounceEvent::None, iv).await;
        }
        Err(_) => handle_announce_error(&inner, tid, ev).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn started_retry_replaces_a_regular_announce_only() {
        let engine = Engine::new_in_memory(crate::config::EngineConfig::default());
        let meta = slots::tests::meta("a", 1);
        let id = engine.add_torrent_metainfo(meta).await.unwrap();
        let queued = || engine.seeding_state.lock().delay.event_for(id);
        let hour = Duration::from_secs(3600);
        engine.seeding_state.lock().delay.remove_torrent(id);

        schedule_next(&engine, id, AnnounceEvent::None, hour).await;
        schedule_next(&engine, id, AnnounceEvent::Started, hour).await;
        assert_eq!(queued(), Some(AnnounceEvent::Started));
        schedule_next(&engine, id, AnnounceEvent::None, hour).await;
        assert_eq!(queued(), Some(AnnounceEvent::Started));
    }
}

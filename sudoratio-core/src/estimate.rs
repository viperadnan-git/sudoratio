//! When downloads finish and torrents reach their ratio targets.

use std::cmp::Reverse;
use std::collections::BinaryHeap;

use crate::bandwidth::typical_speed;
use crate::state::Engine;
use crate::torrent::{Estimate, Estimates, TorrentEntry, TorrentId, TorrentState, TransferPhase};

/// The wait of a stalled torrent, in seconds.
const NEVER: u64 = u64::MAX;

/// What one torrent still has to do, in seconds.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Work {
    pub download: u64,
    /// From the end of the download. `None` without a target: it then keeps its slot for good.
    pub target: Option<u64>,
}

fn secs(bytes: f64, speed: u64) -> u64 {
    if bytes <= 0.0 {
        0
    } else {
        // Saturates at `NEVER` when the speed is 0.
        (bytes / speed as f64).ceil() as u64
    }
}

pub(crate) fn finite(secs: u64) -> Option<u64> {
    (secs != NEVER).then_some(secs)
}

impl Engine {
    /// At current speeds, or the middle of the preset's range for what has not started.
    /// Leaves out what a torrent uploads while it downloads.
    pub(crate) fn work_left(&self, id: TorrentId, e: &TorrentEntry) -> Work {
        let policy = e.policy_snapshot();
        let state = e.lifecycle();
        let down = match state {
            TorrentState::Downloading => self.bandwidth.download_speed_for(id),
            _ => typical_speed(policy.min_download_speed, policy.max_download_speed),
        };
        let up = match state {
            TorrentState::Seeding => self.bandwidth.upload_speed_for(id),
            _ => typical_speed(policy.min_upload_speed, policy.max_upload_speed),
        };
        let left = match e.transfer_phase() {
            TransferPhase::Downloading => e.left(),
            TransferPhase::Seeding => 0,
        };
        let ratio = f64::from(policy.upload_ratio_target);
        let missing = ratio * e.size as f64 - e.uploaded() as f64;
        Work {
            download: secs(left as f64, down),
            target: (ratio >= 0.0).then(|| secs(missing, up)),
        }
    }
}

impl Estimate {
    fn add(&mut self, secs: u64) {
        self.pending += 1;
        match finite(secs) {
            None => self.stalled += 1,
            Some(s) => {
                self.first_secs = Some(self.first_secs.map_or(s, |first| first.min(s)));
                self.all_secs = Some(self.all_secs.map_or(s, |all| all.max(s)));
            }
        }
    }
}

impl Estimates {
    /// Plays one preset forward: `queued`, in order, take each slot as it frees up.
    pub(crate) fn add_preset(&mut self, slots: usize, active: &[Work], queued: &[Work]) {
        let mut busy = BinaryHeap::new();
        for w in active {
            busy.push(Reverse(self.add(0, *w)));
        }
        let mut start = 0;
        for w in queued {
            // More than one when the preset got fewer slots.
            while busy.len() >= slots.max(1) {
                start = busy.pop().map_or(start, |Reverse(end)| end);
            }
            busy.push(Reverse(self.add(start, *w)));
        }
    }

    /// Returns when the torrent gives its slot back.
    fn add(&mut self, start: u64, w: Work) -> u64 {
        let downloaded = start.saturating_add(w.download);
        if w.download > 0 {
            self.download.add(downloaded);
        }
        let end = downloaded.saturating_add(w.target.unwrap_or(NEVER));
        if w.target.is_some_and(|t| t > 0) {
            self.target.add(end);
        }
        end
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn estimates(slots: usize, active: &[Work], queued: &[Work]) -> Estimates {
        let mut e = Estimates::default();
        e.add_preset(slots, active, queued);
        e
    }

    fn summary(e: Estimate) -> (usize, usize, Option<u64>, Option<u64>) {
        (e.pending, e.stalled, e.first_secs, e.all_secs)
    }

    fn work(download: u64, target: u64) -> Work {
        Work {
            download,
            target: Some(target),
        }
    }

    #[test]
    fn queued_torrents_wait_for_a_slot() {
        // Slots free up at 10 and 35; the queued ones end at 10 + 20 and 30 + 5 + 1.
        let e = estimates(2, &[work(0, 10), work(5, 30)], &[work(0, 20), work(5, 1)]);
        assert_eq!(summary(e.target), (4, 0, Some(10), Some(36)));
        assert_eq!(summary(e.download), (2, 0, Some(5), Some(35)));
    }

    #[test]
    fn fewer_slots_than_active_torrents() {
        let e = estimates(1, &[work(0, 10), work(0, 30)], &[work(0, 5)]);
        assert_eq!(summary(e.target), (3, 0, Some(10), Some(35)));
    }

    #[test]
    fn stalled_torrents_hold_their_slot() {
        let one_free = estimates(2, &[work(0, NEVER), work(0, 10)], &[work(0, 5)]);
        assert_eq!(summary(one_free.target), (3, 1, Some(10), Some(15)));
        let none_free = estimates(1, &[work(0, NEVER)], &[work(0, 5)]);
        assert_eq!(summary(none_free.target), (2, 2, None, None));
    }

    #[test]
    fn no_target_is_not_pending_but_keeps_the_slot() {
        let forever = Work {
            download: 0,
            target: None,
        };
        let e = estimates(1, &[forever], &[work(5, 5)]);
        assert_eq!(summary(e.target), (1, 1, None, None));
        assert_eq!(summary(e.download), (1, 1, None, None));
        assert_eq!(summary(estimates(1, &[], &[]).target), (0, 0, None, None));
    }

    #[test]
    fn waits_round_up_and_stall_without_speed() {
        assert_eq!(secs(10.0, 4), 3);
        assert_eq!(secs(10.0, 0), NEVER);
        assert_eq!(secs(0.0, 0), 0);
        assert_eq!(secs(-5.0, 0), 0);
    }
}

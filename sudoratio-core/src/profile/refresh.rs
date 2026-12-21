//! Peer IDs and keys in use, one per torrent (as in real clients).

use dashmap::DashMap;

use super::schema::Renew;
use crate::torrent::AnnounceEvent;

pub(crate) struct IdCache<V>(DashMap<[u8; 20], V>);

impl<V> Default for IdCache<V> {
    fn default() -> Self {
        Self(DashMap::new())
    }
}

impl<V: Clone> IdCache<V> {
    #[cfg(test)]
    pub(crate) fn clear(&self) {
        self.0.clear();
    }

    pub(crate) fn forget_info_hash(&self, info_hash: &[u8; 20]) {
        self.0.remove(info_hash);
    }

    /// The torrent's value for this announce, made up when it has none or it is due.
    pub(crate) fn get(
        &self,
        info_hash: &[u8; 20],
        event: AnnounceEvent,
        renew: Renew,
        generate: impl FnOnce() -> V,
    ) -> V {
        if renew == Renew::OnStart && event == AnnounceEvent::Started {
            self.forget_info_hash(info_hash);
        }
        let value = self.0.entry(*info_hash).or_insert_with(generate).clone();
        if renew == Renew::OnStop && event == AnnounceEvent::Stopped {
            self.forget_info_hash(info_hash);
        }
        value
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_are_per_torrent_and_renewed_when_due() {
        use AnnounceEvent::{None, Started, Stopped};
        let events = [Started, None, Stopped, Started, None];
        for (renew, want) in [
            (Renew::Never, [1, 1, 1, 1, 1]),
            (Renew::OnStart, [1, 1, 1, 2, 2]),
            (Renew::OnStop, [1, 1, 1, 2, 2]),
        ] {
            let cache = IdCache::default();
            let mut n = 0;
            let mut next = |hash, event| {
                cache.get(&[hash; 20], event, renew, || {
                    n += 1;
                    n
                })
            };
            assert_eq!(events.map(|e| next(1, e)), want, "{renew:?}");
            assert_eq!(next(2, None), want[4] + 1, "{renew:?}");
        }
        // They differ when `started` is sent again without a `stopped`.
        for (renew, same) in [(Renew::OnStart, false), (Renew::OnStop, true)] {
            let cache = IdCache::default();
            let first = cache.get(&[1; 20], Started, renew, || 1);
            assert_eq!(first == cache.get(&[1; 20], Started, renew, || 2), same);
        }
    }
}

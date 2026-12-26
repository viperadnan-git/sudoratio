//! SQLite session persistence for presets, torrents, and announce traces.
//!
//! Owned by the engine: [`crate::Engine::new`] opens the DB, runs the schema, restores presets and
//! torrents, and routes write-throughs from every state-changing engine method.

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension};

use crate::preset::{PresetPolicy, PresetSnapshot};
use crate::torrent::{
    AnnounceEvent, AnnounceTrace, StopReason, StoredAnnounce, Torrent, TorrentId, TorrentRuntime,
    TorrentState, TrackersHttp,
};

const SCHEMA_VERSION: i32 = 2;

/// Announces kept per torrent.
const MAX_ANNOUNCES: i64 = 500;

const SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS preset (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    is_default INTEGER NOT NULL,
    policy_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS torrent (
    info_hash TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    left_bytes INTEGER NOT NULL,
    uploaded INTEGER NOT NULL,
    seeders INTEGER,
    leechers INTEGER,
    state TEXT NOT NULL,
    download_before_seed INTEGER NOT NULL,
    trackers TEXT NOT NULL,
    min_announce_interval INTEGER,
    tier_index INTEGER NOT NULL,
    intra_index INTEGER NOT NULL,
    announce_count INTEGER NOT NULL,
    last_announce_interval_seconds INTEGER NOT NULL,
    last_successful_announce_unix_ms INTEGER NOT NULL,
    consecutive_fails INTEGER NOT NULL,
    reason TEXT,
    queue_position INTEGER NOT NULL,
    added_at INTEGER NOT NULL,
    preset_id TEXT NOT NULL DEFAULT 'default',
    tracker_key TEXT,
    own_client TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS announce (
    info_hash TEXT NOT NULL REFERENCES torrent(info_hash) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    tracker_index INTEGER NOT NULL,
    event TEXT NOT NULL,
    announced_at INTEGER NOT NULL,
    success INTEGER NOT NULL,
    error_code TEXT,
    error_message TEXT,
    request TEXT NOT NULL,
    response TEXT NOT NULL,
    PRIMARY KEY (info_hash, seq)
) STRICT;
"#;

/// A failing tracker used to stop its torrents; now they keep retrying.
const UPGRADE_FROM_1: &str = r#"
ALTER TABLE torrent ADD COLUMN tracker_key TEXT;
ALTER TABLE torrent ADD COLUMN own_client TEXT;
ALTER TABLE torrent DROP COLUMN download_speed;
ALTER TABLE torrent DROP COLUMN upload_speed;
ALTER TABLE torrent DROP COLUMN announce_interval;
ALTER TABLE torrent DROP COLUMN last_announced_at;
DROP INDEX IF EXISTS torrent_by_preset;
DROP INDEX IF EXISTS announce_by_info_hash;
UPDATE torrent SET state = 'queued', reason = NULL WHERE reason = 'tracker_failed';
"#;

type Write = Box<dyn FnOnce(&Persistence) + Send>;

#[derive(Clone)]
pub(crate) struct Persistence {
    conn: Arc<Mutex<Connection>>,
    /// One writer thread, so queued writes land in order. `None` inside that thread.
    writes: Option<std::sync::mpsc::Sender<Write>>,
}

impl Persistence {
    fn with_writer(conn: Connection) -> Self {
        let conn = Arc::new(Mutex::new(conn));
        let (tx, rx) = std::sync::mpsc::channel::<Write>();
        let db = Self {
            conn: conn.clone(),
            writes: None,
        };
        std::thread::spawn(move || rx.into_iter().for_each(|write| write(&db)));
        Self {
            conn,
            writes: Some(tx),
        }
    }

    /// Queue a write and return at once. Failures are logged: memory is the source of truth.
    pub fn queue(
        &self,
        label: &'static str,
        f: impl FnOnce(&Persistence) -> Result<()> + Send + 'static,
    ) {
        self.send(Box::new(move |db| {
            if let Err(e) = f(db) {
                tracing::warn!(error = %e, op = label, "db write failed");
            }
        }));
    }

    fn send(&self, write: Write) {
        if let Some(tx) = &self.writes {
            let _ = tx.send(write);
        }
    }

    /// Wait until every write queued so far has landed.
    pub async fn flush(&self) {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.send(Box::new(move |_| {
            let _ = tx.send(());
        }));
        let _ = rx.await;
    }

    pub fn open(path: &Path) -> Result<Self> {
        let mut conn = Connection::open(path)
            .with_context(|| format!("open session database {}", path.display()))?;
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")?;
        conn.execute_batch(SCHEMA_SQL)?;
        let v: i32 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap_or(0);
        if v > SCHEMA_VERSION {
            anyhow::bail!("session db user_version {v} is newer than supported {SCHEMA_VERSION}");
        }
        if v < SCHEMA_VERSION {
            let tx = conn.transaction()?;
            if v == 1 {
                tx.execute_batch(UPGRADE_FROM_1)?;
            }
            tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
            tx.commit()?;
        }
        Ok(Self::with_writer(conn))
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        conn.execute_batch(SCHEMA_SQL)?;
        Ok(Self::with_writer(conn))
    }

    pub fn save_preset(&self, p: &PresetSnapshot) -> Result<()> {
        let conn = self.conn.lock().expect("session lock");
        let policy_json = serde_json::to_string(&p.policy)?;
        conn.execute(
            r#"INSERT INTO preset (id, name, color, is_default, policy_json, created_at, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
               ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name,
                 color = excluded.color,
                 is_default = excluded.is_default,
                 policy_json = excluded.policy_json,
                 updated_at = excluded.updated_at"#,
            params![
                p.id,
                p.name,
                p.color,
                p.is_default as i64,
                policy_json,
                p.created_at_ms as i64,
                p.updated_at_ms as i64,
            ],
        )?;
        Ok(())
    }

    pub fn delete_preset(&self, id: &str) -> Result<()> {
        let conn = self.conn.lock().expect("session lock");
        conn.execute("DELETE FROM preset WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn read_presets(&self) -> Result<Vec<PresetSnapshot>> {
        let conn = self.conn.lock().expect("session lock");
        let mut stmt = conn.prepare(
            r#"SELECT id, name, color, is_default, policy_json, created_at, updated_at
               FROM preset ORDER BY is_default DESC, id ASC"#,
        )?;
        let mut rows = stmt.query([])?;
        let mut out = Vec::new();
        while let Some(row) = rows.next()? {
            let policy_json: String = row.get(4)?;
            let policy: PresetPolicy =
                serde_json::from_str(&policy_json).with_context(|| "preset policy_json corrupt")?;
            out.push(PresetSnapshot {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                is_default: row.get::<_, i64>(3)? != 0,
                policy,
                created_at_ms: row.get::<_, i64>(5)? as u64,
                updated_at_ms: row.get::<_, i64>(6)? as u64,
            });
        }
        Ok(out)
    }

    pub fn save_torrent(&self, t: &Torrent) -> Result<()> {
        let info_hash = t
            .info_hash
            .as_ref()
            .context("save_torrent: missing info_hash")?;
        let mut conn = self.conn.lock().expect("session lock");
        let tx = conn.transaction()?;
        upsert_one(&tx, info_hash, t)?;
        tx.commit()?;
        Ok(())
    }

    pub fn delete_torrent(&self, info_hash: &str) -> Result<()> {
        let conn = self.conn.lock().expect("session lock");
        conn.execute(
            "DELETE FROM torrent WHERE info_hash = ?1",
            params![info_hash],
        )?;
        Ok(())
    }

    pub fn append_announce(&self, info_hash: &str, a: &AnnounceTrace) -> Result<()> {
        let mut conn = self.conn.lock().expect("session lock");
        let tx = conn.transaction()?;
        let next_seq: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(seq), -1) + 1 FROM announce WHERE info_hash = ?1",
                params![info_hash],
                |r| r.get(0),
            )
            .unwrap_or(0);
        insert_announce_row(&tx, info_hash, next_seq, a)?;
        tx.execute(
            "DELETE FROM announce WHERE info_hash = ?1 AND seq <= ?2",
            params![info_hash, next_seq - MAX_ANNOUNCES],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Newest first, strictly between the `after` and `before` cursors. Also returns how many
    /// the torrent has in all. A damaged one is skipped, but still counted.
    pub fn read_announces(
        &self,
        info_hash: &str,
        limit: usize,
        before: Option<i64>,
        after: Option<i64>,
    ) -> Result<(Vec<StoredAnnounce>, usize)> {
        let conn = self.conn.lock().expect("session lock");
        let total: i64 = conn.query_row(
            "SELECT COUNT(*) FROM announce WHERE info_hash = ?1",
            params![info_hash],
            |r| r.get(0),
        )?;
        let mut stmt = conn.prepare(
            r#"SELECT tracker_index, event, announced_at, success, error_code, error_message,
                  request, response, seq FROM announce
                  WHERE info_hash = ?1 AND seq < ?2 AND seq > ?3
                  ORDER BY seq DESC"#,
        )?;
        let mut rows = stmt.query(params![
            info_hash,
            before.unwrap_or(i64::MAX),
            after.unwrap_or(-1)
        ])?;
        let mut items = Vec::new();
        while items.len() < limit {
            let Some(row) = rows.next()? else { break };
            let seq = row.get(8)?;
            match map_announce_row(row) {
                Ok(trace) => items.push(StoredAnnounce { seq, trace }),
                Err(error) => {
                    tracing::warn!(info_hash, seq, %error, "skipping damaged announce");
                }
            }
        }
        Ok((items, total as usize))
    }

    pub fn read_torrents(&self) -> Result<Vec<Torrent>> {
        let conn = self.conn.lock().expect("session lock");
        let mut stmt = conn.prepare(
            r#"SELECT info_hash, name, size, left_bytes, uploaded,
               seeders, leechers, state, download_before_seed,
               trackers, min_announce_interval,
               tier_index, intra_index, announce_count, last_announce_interval_seconds,
               last_successful_announce_unix_ms, consecutive_fails, reason, queue_position,
               preset_id, tracker_key, own_client
               FROM torrent ORDER BY queue_position ASC, added_at ASC"#,
        )?;
        let mut rows = stmt.query([])?;
        let mut out = Vec::new();
        while let Some(row) = rows.next()? {
            let info_hash: String = row.get(0)?;
            let id = TorrentId::from_hex(&info_hash)
                .ok_or_else(|| anyhow::anyhow!("invalid info_hash hex: {info_hash}"))?;
            let trackers_json: String = row.get(9)?;
            let trackers: TrackersHttp =
                serde_json::from_str(&trackers_json).context("trackers json")?;
            let download_before_seed = row.get::<_, i64>(8)? != 0;
            let left = row.get::<_, i64>(3)? as u64;
            let reason: Option<String> = row.get(17)?;
            let reason = reason.as_deref().map(parse_stop_reason);
            let state = parse_state(&row.get::<_, String>(7)?, reason)?;
            let min_iv: Option<i64> = row.get(10)?;
            let info_hash_bytes = Some(id.0);
            let preset_id: String = row.get(19)?;
            out.push(Torrent {
                id,
                info_hash: Some(info_hash),
                preset_id,
                own_client: row.get(21)?,
                client: None,
                name: row.get(1)?,
                size: Some(row.get::<_, i64>(2)? as u64),
                downloaded: None,
                left: Some(left),
                uploaded: Some(row.get::<_, i64>(4)? as u64),
                download_speed: None,
                upload_speed: None,
                seeders: row
                    .get::<_, Option<i64>>(5)?
                    .and_then(|v| u32::try_from(v).ok()),
                leechers: row
                    .get::<_, Option<i64>>(6)?
                    .and_then(|v| u32::try_from(v).ok()),
                state,
                reason,
                download_before_seed,
                trackers,
                current_tracker: None,
                announce_interval: None,
                min_announce_interval: min_iv.map(|v| v as u32),
                last_announced_at: None,
                next_announce_at: None,
                eta_secs: None,
                tracker_failing: false,
                queue_position: row.get::<_, i64>(18)? as u32,
                runtime: TorrentRuntime {
                    info_hash_bytes,
                    tier_index: row.get::<_, i64>(11)? as usize,
                    intra_index: row.get::<_, i64>(12)? as usize,
                    announce_count: row.get::<_, i64>(13)? as u64,
                    last_announce_interval_seconds: row.get::<_, i64>(14)? as u32,
                    last_min_interval_seconds: min_iv.unwrap_or(0) as u32,
                    last_successful_announce_unix_ms: row.get::<_, i64>(15)? as u64,
                    consecutive_fails: row.get::<_, i64>(16)? as u32,
                    tracker_key: row.get(20)?,
                },
            });
        }
        Ok(out)
    }
}

fn upsert_one(tx: &rusqlite::Transaction<'_>, info_hash: &str, t: &Torrent) -> Result<()> {
    let trackers_json = serde_json::to_string(&t.trackers)?;
    let added_at: i64 = tx
        .query_row(
            "SELECT added_at FROM torrent WHERE info_hash = ?1",
            params![info_hash],
            |r| r.get::<_, i64>(0),
        )
        .optional()?
        .unwrap_or_else(|| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0)
        });
    tx.execute(
        r#"INSERT INTO torrent (
            info_hash, name, size, left_bytes, uploaded, seeders, leechers, state,
            download_before_seed, trackers, min_announce_interval, tier_index, intra_index,
            announce_count, last_announce_interval_seconds, last_successful_announce_unix_ms,
            consecutive_fails, reason, queue_position, added_at, preset_id, tracker_key,
            own_client
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18,
            ?19, ?20, ?21, ?22, ?23
        ) ON CONFLICT(info_hash) DO UPDATE SET
            name=excluded.name, size=excluded.size, left_bytes=excluded.left_bytes,
            uploaded=excluded.uploaded, seeders=excluded.seeders, leechers=excluded.leechers,
            state=excluded.state, download_before_seed=excluded.download_before_seed,
            trackers=excluded.trackers, min_announce_interval=excluded.min_announce_interval,
            tier_index=excluded.tier_index, intra_index=excluded.intra_index,
            announce_count=excluded.announce_count,
            last_announce_interval_seconds=excluded.last_announce_interval_seconds,
            last_successful_announce_unix_ms=excluded.last_successful_announce_unix_ms,
            consecutive_fails=excluded.consecutive_fails, reason=excluded.reason,
            queue_position=excluded.queue_position, preset_id=excluded.preset_id,
            tracker_key=excluded.tracker_key, own_client=excluded.own_client"#,
        params![
            info_hash,
            t.name,
            t.size.unwrap_or(0) as i64,
            t.left.unwrap_or(0) as i64,
            t.uploaded.unwrap_or(0) as i64,
            t.seeders.map(|v| v as i64),
            t.leechers.map(|v| v as i64),
            t.state.as_str(),
            t.download_before_seed as i64,
            trackers_json,
            t.min_announce_interval.map(|v| v as i64),
            t.runtime.tier_index as i64,
            t.runtime.intra_index as i64,
            t.runtime.announce_count as i64,
            t.runtime.last_announce_interval_seconds as i64,
            t.runtime.last_successful_announce_unix_ms as i64,
            t.runtime.consecutive_fails as i64,
            t.reason.map(|r| r.as_str()),
            t.queue_position as i64,
            added_at,
            t.preset_id,
            t.runtime.tracker_key,
            t.own_client,
        ],
    )?;
    Ok(())
}

fn insert_announce_row(
    tx: &rusqlite::Transaction<'_>,
    info_hash: &str,
    seq: i64,
    a: &AnnounceTrace,
) -> Result<()> {
    let req = serde_json::to_string(&a.request)?;
    let resp = serde_json::to_string(&a.response)?;
    tx.execute(
        r#"INSERT INTO announce (info_hash, seq, tracker_index, event, announced_at, success,
              error_code, error_message, request, response)
              VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"#,
        params![
            info_hash,
            seq,
            a.tracker_index as i64,
            event_str(a.event),
            a.announced_at as i64,
            a.success as i64,
            a.error_code,
            a.error_message,
            req,
            resp,
        ],
    )?;
    Ok(())
}

fn map_announce_row(r: &rusqlite::Row<'_>) -> Result<AnnounceTrace> {
    Ok(AnnounceTrace {
        tracker_index: r.get::<_, i64>(0)? as usize,
        event: parse_event(&r.get::<_, String>(1)?)?,
        announced_at: r.get::<_, i64>(2)? as u64,
        success: r.get::<_, i64>(3)? != 0,
        error_code: r.get(4)?,
        error_message: r.get(5)?,
        request: serde_json::from_str(&r.get::<_, String>(6)?).context("request json")?,
        response: serde_json::from_str(&r.get::<_, String>(7)?).context("response json")?,
    })
}

fn parse_state(s: &str, reason: Option<StopReason>) -> Result<TorrentState> {
    match s {
        "downloading" => Ok(TorrentState::Downloading),
        "seeding" => Ok(TorrentState::Seeding),
        "queued" => Ok(TorrentState::Queued),
        "stopped" => Ok(TorrentState::Stopped(reason.unwrap_or(StopReason::User))),
        _ => anyhow::bail!("unknown state {s:?}"),
    }
}

fn parse_stop_reason(s: &str) -> StopReason {
    match s {
        "upload_ratio" => StopReason::UploadRatio,
        "no_leechers" => StopReason::NoLeechers,
        "tiny_swarm" => StopReason::TinySwarm,
        _ => StopReason::User,
    }
}

fn event_str(e: AnnounceEvent) -> &'static str {
    match e {
        AnnounceEvent::None => "none",
        AnnounceEvent::Started => "started",
        AnnounceEvent::Stopped => "stopped",
        AnnounceEvent::Completed => "completed",
    }
}

fn parse_event(s: &str) -> Result<AnnounceEvent> {
    match s {
        "started" => Ok(AnnounceEvent::Started),
        "stopped" => Ok(AnnounceEvent::Stopped),
        "completed" => Ok(AnnounceEvent::Completed),
        "none" => Ok(AnnounceEvent::None),
        _ => anyhow::bail!("unknown announce event {s:?}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::torrent::{AnnounceRequestParams, AnnounceRequestTrace, AnnounceResponseTrace};

    const VERSION_1: &str = r#"
        CREATE TABLE torrent (
            info_hash TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL,
            left_bytes INTEGER NOT NULL, uploaded INTEGER NOT NULL,
            download_speed INTEGER NOT NULL, upload_speed INTEGER NOT NULL,
            seeders INTEGER, leechers INTEGER, state TEXT NOT NULL,
            download_before_seed INTEGER NOT NULL, trackers TEXT NOT NULL,
            announce_interval INTEGER, min_announce_interval INTEGER, last_announced_at INTEGER,
            tier_index INTEGER NOT NULL, intra_index INTEGER NOT NULL,
            announce_count INTEGER NOT NULL, last_announce_interval_seconds INTEGER NOT NULL,
            last_successful_announce_unix_ms INTEGER NOT NULL, consecutive_fails INTEGER NOT NULL,
            reason TEXT, queue_position INTEGER NOT NULL, added_at INTEGER NOT NULL,
            preset_id TEXT NOT NULL DEFAULT 'default'
        ) STRICT;
        CREATE INDEX torrent_by_preset ON torrent(preset_id);
        INSERT INTO torrent VALUES ('0707070707070707070707070707070707070707', 'old', 9, 3, 5,
            1, 2, 7, 8, 'stopped', 1, '{"tiers":[["http://t/a"]]}', 60, 30, 99, 1, 2, 4, 1800,
            123, 6, 'tracker_failed', 11, 5, 'linux');
        PRAGMA user_version = 1;
    "#;

    #[test]
    fn an_older_database_is_upgraded_with_its_torrents() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("session.sqlite3");
        let old = Connection::open(&path).unwrap();
        old.execute_batch(VERSION_1).unwrap();
        drop(old);
        for _ in 0..2 {
            let db = Persistence::open(&path).unwrap();
            let t = db.read_torrents().unwrap().remove(0);
            // Written back and read again, every column must land in its own place.
            db.save_torrent(&t).unwrap();
            let t = db.read_torrents().unwrap().remove(0);
            assert_eq!((t.name.as_str(), t.preset_id.as_str()), ("old", "linux"));
            assert_eq!((t.size, t.left, t.uploaded), (Some(9), Some(3), Some(5)));
            assert_eq!((t.seeders, t.leechers), (Some(7), Some(8)));
            assert_eq!(t.state, TorrentState::Queued);
            assert_eq!(t.trackers.tiers, [["http://t/a"]]);
            assert_eq!((t.queue_position, t.download_before_seed), (11, true));
            let r = t.runtime;
            assert_eq!((r.tier_index, r.intra_index, r.announce_count), (1, 2, 4));
            assert_eq!(r.last_announce_interval_seconds, 1800);
            assert_eq!(r.last_min_interval_seconds, 30);
            assert_eq!(r.last_successful_announce_unix_ms, 123);
            assert_eq!(r.consecutive_fails, 6);
            assert_eq!(r.tracker_key, None);
            assert_eq!(t.own_client, None);
        }
        // The same columns as a new database, in any order.
        let columns = |conn: &Connection| {
            let sql = "SELECT group_concat(name) FROM (SELECT name FROM
                pragma_table_info('torrent') UNION SELECT name FROM sqlite_schema ORDER BY 1)";
            conn.query_row(sql, [], |r| r.get::<_, String>(0)).unwrap()
        };
        let new = Connection::open_in_memory().unwrap();
        new.execute_batch(SCHEMA_SQL).unwrap();
        assert_eq!(columns(&Connection::open(&path).unwrap()), columns(&new));
    }

    #[test]
    fn announce_history_is_limited_and_survives_a_damaged_row() {
        let db = Persistence::open_in_memory().unwrap();
        let hash = "07".repeat(20);
        db.conn
            .lock()
            .unwrap()
            .execute_batch(&format!(
                "INSERT INTO torrent VALUES ('{hash}', 't', 1, 0, 0, NULL, NULL, 'seeding', 0,
                 '{{}}', NULL, 0, 0, 0, 1, 0, 0, NULL, 0, 0, 'default', NULL, NULL)"
            ))
            .unwrap();
        let params = AnnounceRequestParams {
            port: 1,
            uploaded: 0,
            downloaded: 0,
            left: 0,
            event: AnnounceEvent::None,
        };
        let trace = AnnounceTrace {
            tracker_index: 0,
            event: AnnounceEvent::None,
            announced_at: 1,
            success: true,
            error_code: None,
            error_message: None,
            request: AnnounceRequestTrace {
                method: "GET".into(),
                protocol: "http".into(),
                url: String::new(),
                headers: vec![],
                params,
            },
            response: AnnounceResponseTrace {
                status: 200,
                headers: vec![],
                body: serde_json::Value::Null,
            },
        };
        for _ in 0..MAX_ANNOUNCES + 3 {
            db.append_announce(&hash, &trace).unwrap();
        }
        let page = |before, after| {
            let (items, total) = db.read_announces(&hash, 2, before, after).unwrap();
            (items.iter().map(|a| a.seq).collect::<Vec<_>>(), total)
        };
        let seqs = |before| page(before, None);
        assert_eq!(seqs(None), (vec![502, 501], 500));
        assert_eq!(page(None, Some(501)), (vec![502], 500));
        assert_eq!(seqs(Some(5)), (vec![4, 3], 500));
        assert_eq!(seqs(Some(3)), (vec![], 500));

        let damage = "UPDATE announce SET response = '{' WHERE seq = 501";
        db.conn.lock().unwrap().execute_batch(damage).unwrap();
        // The page is still full, which is how clients know that there is more.
        assert_eq!(seqs(None), (vec![502, 500], 500));
    }
}

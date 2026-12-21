# Architecture

```
web (React)  ──HTTP──▶  sudoratio-server (axum)  ──▶  sudoratio-core  ──▶  trackers, peers
                        API, auth, embedded UI        engine, storage
```

| Part | Responsibility |
| --- | --- |
| [`sudoratio-core`](../sudoratio-core) | The engine. Has no HTTP server or UI. |
| [`sudoratio-server`](../sudoratio-server) | Flags, authentication, HTTP API and static files |
| [`web`](../web) | React UI, built by Vite and embedded in the server binary |

## Engine modules

| Module | Responsibility |
| --- | --- |
| `engine`, `state` | Public API and shared state |
| `scheduler` | Active slots, the announce queue and automatic stops |
| `announce` | Builds requests, parses responses and records both |
| `bandwidth` | Simulated speeds and totals |
| `wire` | Peer listener, dialer and handshake |
| `profile` | Client profile format and bundled profiles |
| `preset` | Per-group policy |
| `persistence`, `config_io`, `profile_store` | Storage |

`Engine` is one shared struct, defined in `state.rs`. Its methods are spread over `impl Engine` blocks in `engine.rs` (the public API), `state.rs` and `announce/mod.rs`. State lives in memory, and the methods that change it write it through to SQLite, on one writer thread that keeps the order. Counters are saved every minute and at shutdown, so a crash loses at most a minute of them.

`Engine::new(config, None)` gives an in-memory engine with the bundled profiles, which suits tests. `Engine::new_in_memory` skips the profiles.

### Announce flow

One loop, `scheduler::run_loop`, drives the engine. It sends announces as they fall due and updates the bandwidth totals on each tick.

1. Due entries leave the delay queue and go to `exec_tracker_announce`.
2. On success, the torrent is checked against the automatic stop rules and scheduled again.
3. On failure, the same event is retried, with [growing delays](protocol.md#announce-timing).

`scheduler/slots.rs` owns starting, stopping and queueing. [Protocol behaviour](protocol.md) describes the rules the engine follows.

### Presets

Every torrent belongs to a preset, which holds its speed limits, slot count, stop rules and optional client profile. The preset and its torrents share one `ArcSwap` policy, so edits apply live.

Moving a torrent between presets that resolve to different clients is rejected, because a real client never changes its peer ID mid-session. A preset pinned to a missing profile keeps its pin and uses the default until the profile is back; `Engine::usable_pin` resolves this.

### Client profiles

A client is one TOML file: base fields plus `[[variant]]` blocks merged over them, giving IDs like `qbittorrent@5.3.1`. Bundled files are in `sudoratio-core/src/profile/bundled/files` and registered in `bundled/mod.rs`.

The base describes current versions, and older variants override it. Users can add a file for a bundled client that contains only new variants. These inherit the bundled base fields.

Peer IDs are exactly 20 raw bytes (`PeerId`), not text, because some clients use bytes above `0x7F`. Announces and handshakes use the same one.

## Frontend

Server state goes through the polling TanStack Query hooks in `web/src/lib/queries.ts`. Form-shaped types are zod schemas in `schemas.ts`. `components/ui` holds shadcn components, and `routeTree.gen.ts` is generated.

Release builds run the frontend build from `sudoratio-server/build.rs` and embed the result. Debug builds embed whatever is in `web/dist`, or a placeholder page, unless `SUDORATIO_BUILD_WEB=1` is set.

## Storage

```
<config-dir>/
├── config.json         engine settings
├── session.sqlite3     presets, torrents and announce history
└── clients/*.toml      client profiles you registered
```

Under Docker this is the `sudoratio-data` volume. Announce history is kept until its torrent is removed, so the database grows over time.

There are no SQLite migrations. `SCHEMA_VERSION` only blocks opening a newer database, and `CREATE TABLE IF NOT EXISTS` does not alter an existing table. Preset policies are stored as JSON.

## Embedding the engine

`sudoratio-core` works without the server. It is not on crates.io, so depend on it through Git:

```toml
sudoratio-core = { git = "https://github.com/viperadnan-git/sudoratio" }
```

```rust
use sudoratio_core::{parse_metainfo, Engine, EngineConfig};

async fn run() -> anyhow::Result<()> {
    // Use None instead of a path to keep everything in memory.
    let engine = Engine::new(EngineConfig::default(), Some("./data".into())).await?;
    engine.set_active_profile("qbittorrent@5.3.1".into()).await?;
    engine.start_peer_listener("[::]:51413".parse()?).await?;

    let mut announces = engine.subscribe_announces();
    let torrent = parse_metainfo(&std::fs::read("example.torrent")?)?;
    engine.add_torrent_metainfo(torrent).await?;

    if let Some((id, trace)) = announces.recv().await {
        println!("{id}: {trace:?}");
    }

    engine.shutdown().await; // sends `stopped` for active torrents
    Ok(())
}
```

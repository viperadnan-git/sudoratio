# Configuration

Each server setting is a flag with a matching environment variable. [`.env.sample`](../.env.sample) also lists the Docker, logging and build variables.

Flags win over environment variables, which win over the saved `config.json`.

## Server

| Flag | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `--password` | `SUDORATIO_PASSWORD` | required | Password for the UI and API. The server does not start without one. |
| `--listen` | `SUDORATIO_LISTEN` | `0.0.0.0:8787` | UI and API address |
| `--config-dir` | `SUDORATIO_CONFIG_DIR` | `.sudoratio` | Where [state](architecture.md#storage) is stored |
| `--http-api-concurrency` | `SUDORATIO_HTTP_API_CONCURRENCY` | `16384` | API requests handled at once; the rest wait |
| `--peer-listen` | `SUDORATIO_PEER_LISTEN` | `[::]:51413` | Peer listener address, IPv4 and IPv6. Empty turns it off; port `0` picks a free port. |

## Engine

These are saved to `config.json` and can be changed with `PATCH /api/v1/config`. Only `announce_port` applies immediately; the others need a restart.

| Flag | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `--announce-port` | `SUDORATIO_ANNOUNCE_PORT` | peer listener port | Port sent to trackers, if it differs from the local one |
| `--bandwidth-tick-ms` | `SUDORATIO_BANDWIDTH_TICK_MS` | `5000` | How often simulated totals are updated |
| `--max-concurrent-announces` | `SUDORATIO_MAX_CONCURRENT_ANNOUNCES` | `16` | Announces in flight at once; `0` means no limit. Scheduled announces are also limited to 3. |
| `--http-tracker-connect-timeout-secs` | `SUDORATIO_HTTP_TRACKER_CONNECT_TIMEOUT_SECS` | library default | Tracker connection timeout |
| `--http-tracker-request-timeout-secs` | `SUDORATIO_HTTP_TRACKER_REQUEST_TIMEOUT_SECS` | `60` | Whole tracker request timeout. A `stopped` announce always gets 10 seconds. |
| `--http-tracker-max-idle-per-host` | `SUDORATIO_HTTP_TRACKER_MAX_IDLE_PER_HOST` | library default | Idle connections kept per tracker |
| `--http-tracker-max-redirects` | `SUDORATIO_HTTP_TRACKER_MAX_REDIRECTS` | library default | Redirects followed |
| `--http-tcp-keepalive-secs` | `SUDORATIO_HTTP_TCP_KEEPALIVE_SECS` | library default | TCP keepalive |
| `--http-pool-idle-timeout-secs` | `SUDORATIO_HTTP_POOL_IDLE_TIMEOUT_SECS` | library default | How long idle connections are kept |

The library is [reqwest](https://docs.rs/reqwest/latest/reqwest/struct.ClientBuilder.html).

## Presets

Every torrent belongs to a preset. Changes apply to all of its torrents without a restart. Speeds are in KB/s (1 KB = 1000 bytes).

| Field | Default | Purpose |
| --- | --- | --- |
| `min_upload_speed`, `max_upload_speed` | `27`, `183` | Simulated upload range per torrent |
| `min_download_speed`, `max_download_speed` | `800`, `1200` | Simulated download range per torrent |
| `max_active_torrents` | `5` | Active torrents in this preset; the rest are queued |
| `upload_ratio_target` | `3.0` | Stop at this ratio of upload to torrent size; negative means never |
| `pause_torrent_with_zero_leechers` | `false` | Stop torrents that have no leechers |
| `pause_torrent_with_zero_leechers_grace` | `10800` | Seconds without leechers before stopping |
| `min_swarm_seeders_to_seed` | `0` | Stop if the tracker reports fewer seeders; `0` turns it off |
| `max_announce_jitter` | `8` | Up to this many random seconds added to each announce interval |
| `client_profile_id` | none | Client profile, such as `qbittorrent@5.3.1`. None uses the active profile. |

The active profile is `deluge@2.2.0` at every start. To keep another one across restarts, set it on the preset.

## Reachability

For peers to connect, the peer port must be open at every layer: cloud firewall, host firewall, router port forwarding and container port mapping. Port forwarding does not work behind carrier-grade NAT (CGNAT).

The connectivity check in the UI tests the port through `ifconfig.co`, which sees your public IP address.

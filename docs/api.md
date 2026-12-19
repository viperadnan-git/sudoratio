# HTTP API

JSON under `/api/v1`. Every endpoint except `/health` needs the [bearer token](../README.md#http-api). Most errors return `{"code": "...", "message": "..."}`.

## Torrents

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/torrents` | List. Query: `offset`, `limit` (max 200), `preset_id` |
| `POST` | `/torrents` | Add. Multipart: `file`, optional `preset_id` and `download_before_seed` |
| `GET` | `/torrents/{info_hash}` | Get one |
| `PATCH` | `/torrents/{info_hash}` | Set `uploaded`, `downloaded` or `left`, in bytes |
| `DELETE` | `/torrents/{info_hash}` | Remove it and its announce history |
| `POST` | `/torrents/{info_hash}/pause` | Pause |
| `POST` | `/torrents/{info_hash}/resume` | Resume |
| `POST` | `/torrents/{info_hash}/preset` | Move to another preset: `{"preset_id": "..."}` |
| `POST` | `/torrents/{info_hash}/announce` | Announce now; the torrent must be active |
| `GET` | `/torrents/{info_hash}/announces` | Announce history, newest first. Query: `offset`, `limit` (max 200) |

A manual announce takes an `event` (`none`, `started`, `stopped` or `completed`) and optional `overrides` for `uploaded`, `downloaded`, `left` and `port`:

```json
{ "event": "none", "overrides": { "uploaded": 1048576 } }
```

## Presets

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/presets` | List, with torrent counts and speeds |
| `POST` | `/presets` | Create: `name`, `color`, optional `id` and `policy` |
| `GET` | `/presets/defaults` | Default policy |
| `GET` | `/presets/{id}` | Get one |
| `PATCH` | `/presets/{id}` | Change `name`, `color` or any [`policy` field](configuration.md#presets) |
| `DELETE` | `/presets/{id}` | Delete. Query: `reassign_to`, required if it has torrents |

## Client profiles

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/clients` | List |
| `POST` | `/clients` | Register or extend a client: `{"toml": "..."}` |
| `GET` | `/clients/{client}/source` | Get its TOML |
| `DELETE` | `/clients/{client}` | Remove the versions you registered; bundled ones stay |
| `POST` | `/clients/variants/{id}/activate` | Make `client@version` the active profile until restart |

## Server

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Status and version, without a token |
| `GET` | `/stats` | Totals. Query: `preset_id` |
| `GET` | `/system` | CPU, memory and data-disk usage, against container limits when set |
| `GET` | `/config` | Current [engine settings](configuration.md#engine) |
| `PATCH` | `/config` | Change them |
| `GET` | `/config/defaults` | Default engine settings |
| `POST` | `/diagnostics/connectivity` | Check that the peer port is reachable, through `ifconfig.co`. Optional `port` |

# HTTP API

JSON under `/api/v1`. Every endpoint except `/health` needs the [bearer token](../README.md#http-api). Most errors return `{"code": "...", "message": "..."}`.

## Torrents

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/torrents` | List. Query: [below](#listing-torrents) |
| `POST` | `/torrents` | Add. Multipart: `file`, optional `preset_id` and `download_before_seed` |
| `GET` | `/torrents/{info_hash}` | Get one. `current_tracker` is where its next announce goes; it changes when one fails |
| `PATCH` | `/torrents/{info_hash}` | Set `uploaded`, `downloaded` or `left`, in bytes. These are our totals: the tracker is told the change only if the torrent is active, because each [session](protocol.md#announce-timing) starts from zero |
| `GET` | `/torrents/{info_hash}/announces` | The last 500 announces, newest first. Query: `limit` (max 200), and a `seq` from an earlier response as `before` (older) or `after` (newer) |
| `POST` | `/torrents/pause` | Pause |
| `POST` | `/torrents/resume` | Resume |
| `POST` | `/torrents/delete` | Remove, with their announce history |
| `POST` | `/torrents/preset` | Move to another preset: add `"preset_id"` |
| `POST` | `/torrents/announce` | Announce now; they must be active |

### Listing torrents

| Query | Value |
| --- | --- |
| `preset_id` | Only this preset |
| `status` | `active`, `queued`, `stopped`, or `attention` (active, but its trackers keep failing) |
| `search` | Part of the name, in any case |
| `sort` | `queue` (default), `name`, `state`, `size`, `ratio`, `upload_speed`, `download_speed`, `seeders` or `next_announce` |
| `desc` | `true` to reverse |
| `offset`, `limit` | Page; 50 by default |

`total` in the response counts every match, not only the page.

### Torrent actions

The last five endpoints take a list, so one torrent is a list of one:

```json
{ "info_hashes": ["aabbccddeeff00112233445566778899aabbccdd"] }
```

They do what they can and answer `200` with the torrents they could not change. An empty list means all went well:

```json
{ "failed": [{ "info_hash": "...", "code": "torrent_not_found", "message": "Torrent not found" }] }
```

A manual announce takes an `event` (`none`, `started`, `stopped` or `completed`) and optional `overrides` for `uploaded`, `downloaded`, `left` and `port`. Overrides apply to that request only:

```json
{ "info_hashes": ["..."], "event": "none", "overrides": { "uploaded": 1048576 } }
```

## Presets

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/presets` | List, with torrent counts and speeds |
| `POST` | `/presets` | Create: `name`, `color`, optional `id` and `policy` |
| `GET` | `/presets/defaults` | Default policy |
| `GET` | `/presets/{id}` | Get one |
| `PATCH` | `/presets/{id}` | Change `name`, `color` or any [`policy` field](configuration.md#presets). `null` clears `client_profile_id` or `proxy` |
| `DELETE` | `/presets/{id}` | Delete. Query: `reassign_to`, required if it has torrents |

## Client profiles

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/clients` | List |
| `POST` | `/clients` | Create a client: `{"toml": "..."}`. The name must be free |
| `PUT` | `/clients/{client}` | Replace the file of a client you created: `{"toml": "..."}` |
| `DELETE` | `/clients/{client}` | Delete the versions you added; bundled ones stay |
| `GET` | `/clients/{client}/source` | Get its TOML, the bundled file if there is one |
| `POST` | `/clients/{client}/versions` | Add a version to any client: `{"version": "...", "settings": "..."}` |
| `GET` | `/clients/{client}/versions/{version}` | Get a version in the same form |
| `PUT` | `/clients/{client}/versions/{version}` | Change a version you added. Presets follow a new version number |
| `DELETE` | `/clients/{client}/versions/{version}` | Delete a version you added. Presets that used it go back to the active client |
| `POST` | `/clients/variants/{id}/activate` | Make `client@version` the active profile until restart |

`settings` is the TOML of one version without its `[version."…"]` header. The [client file reference](configuration.md#client-files) lists every setting. When you get a version, `starter` holds settings for a new version that inherits from it.

## Server

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Status and version, without a token |
| `GET` | `/stats` | Totals. Query: `preset_id`. The `*_secs` estimates are left out when nothing is pending, and `null` when stalled |
| `GET` | `/system` | CPU, memory and data-disk usage, against container limits when set |
| `GET` | `/config` | Current [engine settings](configuration.md#engine) |
| `PATCH` | `/config` | Change them |
| `GET` | `/config/defaults` | Default engine settings |
| `POST` | `/diagnostics/connectivity` | Check that the peer port is reachable, through `ifconfig.co`. Optional `port` |

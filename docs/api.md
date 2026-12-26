# HTTP API

JSON under `/api/v1`. Every endpoint except `/health` needs the [bearer token](../README.md#http-api). Most errors return `{"code": "...", "message": "..."}`. Browser apps on any origin can call it (CORS).

## Torrents

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/torrents` | List. Query: [below](#listing-torrents) |
| `POST` | `/torrents` | Add. Multipart: `file`, optional `preset_id`, `client` (its own, as `client@version`) and `download_before_seed`. Up to 32 MB |
| `GET` | `/torrents/{info_hash}` | Get one. `current_tracker` is where its next announce goes; it changes when one fails |
| `PATCH` | `/torrents/{info_hash}` | Set `uploaded`, `downloaded` or `left`, in bytes. These are our totals: the tracker is told the change only if the torrent is active, because each [session](protocol.md#announce-timing) starts from zero |
| `GET` | `/torrents/{info_hash}/announces` | The last 500 announces, newest first. Query: `limit` (max 200), and a `seq` from an earlier response as `before` (older) or `after` (newer) |
| `POST` | `/torrents/pause` | Pause |
| `POST` | `/torrents/resume` | Resume |
| `POST` | `/torrents/delete` | Remove, with their announce history |
| `POST` | `/torrents/preset` | Move to another preset: add `"preset_id"` |
| `POST` | `/torrents/client` | Give torrents their own `client`, as `client@version`. `null` makes them follow their preset again |
| `POST` | `/torrents/announce` | Announce now; they must be active |

An active torrent has `eta_secs`: seconds, at its current speed, until its download finishes or, when seeding, it reaches its ratio target. It is left out when the torrent is stalled or has no target.

### Listing torrents

| Query | Value |
| --- | --- |
| `preset_id` | Only this preset |
| `status` | `active`, `queued`, `stopped`, or `attention` (active, but its trackers keep failing) |
| `search` | Words, or parts of words, that must all be in the name, in any order and case |
| `sort` | `queue` (default), `name`, `state`, `size`, `ratio`, `upload_speed`, `download_speed`, `seeders` or `next_announce` |
| `desc` | `true` to reverse |
| `offset`, `limit` | Page; 50 by default |

`total` in the response counts every match, not only the page.

### Torrent actions

The last six endpoints take a list, so one torrent is a list of one:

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
| `PATCH` | `/presets/{id}` | Change `name`, `color` or any [`policy` field](configuration.md#presets). `null` clears `client_profile_id` or `proxy`. See [`keep_clients`](#changing-clients) |
| `DELETE` | `/presets/{id}` | Delete. Query: `reassign_to`, the preset its torrents move to; `default` if left out |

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
| `PUT` | `/clients/{client}/versions/{version}` | Change a version you added. Whatever uses it follows a new version number |
| `DELETE` | `/clients/{client}/versions/{version}` | Delete a version you added. Presets that used it go back to the default client, and torrents to that of their preset |

`settings` is the TOML of one version without its `[version."…"]` header. The [client file reference](configuration.md#client-files) lists every setting. When you get a version, `starter` holds settings for a new version that inherits from it.

### Changing clients

A torrent announces as its `own_client`, else the client of its preset, else the `default_client` of the [engine settings](configuration.md#default-client). The `client` of a torrent is the one in use.

An active torrent that gets another client [stops and starts again](protocol.md#announce-timing), and the request waits for that. To give a preset or the default a new client without changing the torrents that follow it, add `"keep_clients": true` next to the change. They get the client they had as their `own_client`:

```json
{ "default_client": "qbittorrent@5.3.1", "keep_clients": true }
```

## Server

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Status and version, without a token |
| `GET` | `/stats` | Totals and [estimates](#estimates). Query: `preset_id` |
| `GET` | `/system` | CPU, memory and data-disk usage, against container limits when set |
| `GET` | `/config` | Current [engine settings](configuration.md#engine) |
| `PATCH` | `/config` | Change them. For `default_client`, see [`keep_clients`](#changing-clients) |
| `GET` | `/config/defaults` | Default engine settings |
| `POST` | `/diagnostics/connectivity` | Check that the peer port is reachable, through `ifconfig.co`. Optional `port` |

### Estimates

`/stats` has one estimate for reaching the ratio target and one for finishing the download. Each covers active and queued torrents; stopped ones are left out:

```json
{
  "estimates": {
    "target": { "pending": 14, "stalled": 0, "first_secs": 23249, "all_secs": 1240000 },
    "download": { "pending": 6, "stalled": 6, "first_secs": null, "all_secs": null }
  }
}
```

| Field | Value |
| --- | --- |
| `pending` | Torrents still on their way there |
| `stalled` | How many of them would never get there, because they or the torrents ahead of them make no progress |
| `first_secs`, `all_secs` | Seconds until the first and the last get there, without the stalled ones. `null` when that leaves none |

Active torrents count at their current speed. Queued ones start when a slot of their preset frees up, at the middle of its speed range. More estimates and fields may be added, so ignore the ones you don't know.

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

These are saved to `config.json` and can be changed with `PATCH /api/v1/config`. `announce_port`, the request timeout and the redirect limit apply immediately; the others need a restart.

| Flag | Environment variable | Default | Purpose |
| --- | --- | --- | --- |
| `--announce-port` | `SUDORATIO_ANNOUNCE_PORT` | peer listener port | Port sent to trackers, if it differs from the local one |
| `--bandwidth-tick-ms` | `SUDORATIO_BANDWIDTH_TICK_MS` | `5000` | How often simulated totals are updated |
| `--max-concurrent-announces` | `SUDORATIO_MAX_CONCURRENT_ANNOUNCES` | `16` | Announces in flight at once; `0` means no limit. |
| `--http-tracker-connect-timeout-secs` | `SUDORATIO_HTTP_TRACKER_CONNECT_TIMEOUT_SECS` | library default | Tracker connection timeout |
| `--http-tracker-request-timeout-secs` | `SUDORATIO_HTTP_TRACKER_REQUEST_TIMEOUT_SECS` | `60` | Whole tracker request timeout. A `stopped` announce always gets 10 seconds. |
| `--http-tracker-max-idle-per-host` | `SUDORATIO_HTTP_TRACKER_MAX_IDLE_PER_HOST` | library default | Idle connections kept per tracker |
| `--http-tracker-max-redirects` | `SUDORATIO_HTTP_TRACKER_MAX_REDIRECTS` | `10` | Redirects followed |
| `--http-tcp-keepalive-secs` | `SUDORATIO_HTTP_TCP_KEEPALIVE_SECS` | library default | TCP keepalive |
| `--http-pool-idle-timeout-secs` | `SUDORATIO_HTTP_POOL_IDLE_TIMEOUT_SECS` | library default | How long idle connections are kept |

The library is [reqwest](https://docs.rs/reqwest/latest/reqwest/struct.ClientBuilder.html).

### API URL

**Settings → Engine → Advanced → API URL** makes the web UI control another sudoratio server, such as one you are developing. It is saved in the browser, not on the server. Changing it signs you out, and the login page can switch back. A UI opened over HTTPS can't use an `http://` server, because browsers block it.

### Default client

`default_client` is `deluge@2.2.0_2.1.3` until you change it on the Clients page, under Settings, or with the [API](api.md#changing-clients). It has no flag; the choice is saved in `config.json`. Presets and torrents that choose their own client don't use it.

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
| `client_profile_id` | none | Client profile, such as `qbittorrent@5.3.1`. None uses the [default client](#default-client). |
| `proxy` | none | [Proxy](#proxies) for tracker requests |

### Proxies

A preset's `proxy` carries its announces, its scrapes and the public IP lookup behind `{ip}` and `{ipv6}`. If the proxy fails, the request fails; it is never sent directly instead.

| URL | Tracker names are looked up by |
| --- | --- |
| `http://host:8080`, `https://host:8443` | The proxy |
| `socks5h://host:1080`, `socks4a://host:1080` | The proxy |
| `socks5://host:1080`, `socks4://host:1080` | This server's DNS |

Add a login as `scheme://user:password@host:port`, with special characters percent-encoded. SOCKS4 proxies ignore it, and reach IPv4 trackers only. It is saved as plain text in `session.sqlite3`.

Torrents in a preset with a proxy do not dial peers, because that would show peers the server's own address. The port they announce is still the server's, so peers can only connect if the proxy forwards it.

Presets without a proxy use the system's: `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY`. Those do not stop peers from being dialled.

## Client files

A client file defines how one BitTorrent client announces. Add your own on the Clients page, with the [API](api.md#client-profiles), or as `<config-dir>/clients/<client>.toml` before a start. The [bundled files](../sudoratio-core/src/profile/bundled/files) are good examples.

```toml
client = "my-client"
name = "My client"

[version."1.0"]
user_agent = "my-client/1.0"
query = "info_hash={infohash}&peer_id={peerid}&port={port}&uploaded={uploaded}&downloaded={downloaded}&left={left}&event={event}&numwant={numwant}&key={key}&compact=1"
numwant = 200
headers = ["User-Agent: {user_agent}", "Accept-Encoding: gzip"]
peer_id = { prefix = "-MC1000-", random = "alphanumeric", renew = "on_stop" }
key = { random = "hex8", case = "upper", renew = "never" }
url_encoding = { unreserved = "-._~", hex = "lower" }

[version."1.1"]
inherits = "1.0"
user_agent = "my-client/1.1"
peer_id.prefix = "-MC1100-"
```

`client` is the ID, `name` is what the UI shows. Put version numbers in quotes. A file named after a bundled client adds versions to it, and these can inherit from the bundled ones.

| Setting | Purpose |
| --- | --- |
| `inherits` | A version to take everything else from. Tables merge; other settings, `headers` included, are replaced as a whole. |
| `user_agent` | Required in every version, never inherited |
| `query` | Announce query. A parameter is left out when its `{event}`, `{trackerid}`, `{ip}` or `{ipv6}` has no value. |
| `numwant` | Value of `{numwant}` |
| `numwant_seeding` | The same when nothing is left to download. Default: `numwant`. |
| `numwant_on_stop` | The same for `stopped` announces. Default `0`. |
| `headers` | `"Name: value"`, sent in this order. One must contain `{user_agent}`. `Host` is sent first, unless `"Host: {host}"` is in the list. |
| `peer_id.prefix` | Start of the peer ID, 1 to 19 characters. Required in every version, never inherited. |
| `peer_id.random` | The rest, up to 20 bytes: `alphanumeric`, `url_safe` (also `_~()!.*-`), `bytes` (any but zero) or `transmission_checksum` |
| `key.random` | `hex8`, `hex8_trimmed` (no leading zeros), `hex_int31` (31-bit number in hex), `hex8_int31` (the same, padded to 8 digits) or `alphanumeric8`. Leave out `key` if the query has no `{key}`. |
| `key.case` | `upper` or `lower`. By default hex is lower case and `alphanumeric8` is mixed. |
| `peer_id.renew`, `key.renew` | When a torrent gets a new one: `never`, `on_start` or `on_stop`. A server restart always brings a new one. |
| `key.keep_on_restart` | `true` keeps the key across server restarts; needs `renew = "never"`. Default `false`. |
| `peer_id.shared`, `key.shared` | `true` uses one for all torrents of this client, as µTorrent does. Needs `renew = "never"`. Default `false`. |
| `url_encoding.unreserved` | Characters sent as they are, besides letters and digits |
| `url_encoding.hex` | Case of the percent-encoding: `upper` or `lower` |
| `handshake_reserved` | The 8 reserved bytes of the peer handshake, as 16 hex digits. Default `0000000000100000`. |
| `scrape` | When it sends [scrape requests](protocol.md#scrape): `never`, `transmission` or `on_load`. Default `never`. |

Query placeholders: `{infohash}`, `{peerid}`, `{port}`, `{uploaded}`, `{downloaded}`, `{left}`, `{event}`, `{numwant}`, `{key}`, `{trackerid}`, `{ip}`, `{ipv6}`.

`user_agent` and `headers` can also use `{os}`, `{java}` and `{locale}`, taken from `OS_NAME`, `JAVA_VERSION` and `LOCALE` or detected.

## Reachability

For peers to connect, the peer port must be open at every layer: cloud firewall, host firewall, router port forwarding and container port mapping. Port forwarding does not work behind carrier-grade NAT (CGNAT).

The connectivity check in the UI tests the port through `ifconfig.co`, which sees your public IP address.

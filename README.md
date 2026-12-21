<div align="center">

<img src="web/public/favicon.svg" alt="sudoratio" width="140" height="140" />

# sudoratio

**A self-hosted BitTorrent client simulator for testing trackers, with a modern web UI.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square)](LICENSE)
[![Rust](https://img.shields.io/badge/rust-1.95+-orange.svg?style=flat-square)](https://www.rust-lang.org)
[![Build](https://img.shields.io/github/actions/workflow/status/viperadnan-git/sudoratio/ci.yml?branch=main&style=flat-square&label=build)](https://github.com/viperadnan-git/sudoratio/actions/workflows/ci.yml)
[![Docker Image Size](https://img.shields.io/docker/image-size/viperadnan/sudoratio/latest?style=flat-square&logo=docker&label=image%20size)](https://hub.docker.com/r/viperadnan/sudoratio)

[Quick Start](#quick-start) · [Configuration](#configuration) · [Protocol coverage](#protocol-coverage) · [Architecture](docs/architecture.md) · [API](docs/api.md) · [Development](#development) · [Disclaimer](#disclaimer)

</div>

---

sudoratio announces `.torrent` files to their trackers using the request format of a chosen BitTorrent client, and reports **simulated** transfer statistics. It never transfers piece data, so the upload and download totals it reports do not correspond to real traffic. It also completes peer handshakes, inbound and outbound, in plaintext or with protocol encryption (MSE/PE).

It is built for studying the tracker protocol and for testing how a tracker handles inaccurate client reports. **Use it only with trackers you run or have permission to test.** See the [disclaimer](#disclaimer).

## Highlights

- **Single binary.** Rust server with the web UI embedded.
- **Bandwidth simulation.** Configurable per-torrent speed ranges that respond to swarm state.
- **Client profiles.** Declarative TOML, extensible at runtime.
- **Presets.** Group torrents under separate client and bandwidth policies. A torrent can also have its own client.
- **Announce history.** Inspect recent tracker requests and responses per torrent.
- **Embeddable core.** The engine is a standalone crate with no HTTP server or UI.

## Quick Start

### Docker (recommended)

```bash
echo "SUDORATIO_PASSWORD=$(openssl rand -hex 24)" > .env
docker compose up -d
```

Open <http://localhost:8787> and sign in with the password from `.env`.

Images are also published to `ghcr.io/viperadnan-git/sudoratio`; set `SUDORATIO_IMAGE` in `.env` to use them. The `main` tag follows the latest commit; `latest` is the newest stable release.

### From source

Requires Rust and [Bun](https://bun.sh).

```bash
cargo build --release --bin sudoratio-server

./target/release/sudoratio-server \
  --config-dir ./data \
  --listen 127.0.0.1:8787 \
  --password changeme
```

## Configuration

Server settings are flags or `SUDORATIO_*` environment variables. Bandwidth and seeding policies belong to presets and are edited in the web UI or through the API. See [configuration](docs/configuration.md) for every setting and its default.

All state lives in `--config-dir` (the `sudoratio-data` volume under Docker). Back it up to keep your torrents, settings and custom profiles.

Peers connect on the `--peer-listen` port, which must be reachable through your firewall, router and container port mapping.

## Protocol coverage

| BEP | Title | Status | Notes |
| --- | --- | --- | --- |
| [3](https://www.bittorrent.org/beps/bep_0003.html) | BitTorrent protocol | Partial | HTTP(S) announces and peer handshakes. No piece exchange. |
| [7](https://www.bittorrent.org/beps/bep_0007.html) | IPv6 tracker extension | Partial | Reads `peers6`, and listens and dials over IPv6. |
| [10](https://www.bittorrent.org/beps/bep_0010.html) | Extension protocol | Declared only | Sets the handshake bit but sends no extended messages. |
| [12](https://www.bittorrent.org/beps/bep_0012.html) | Multitracker | Yes | Shuffles each tier and moves a working tracker to the front. |
| [23](https://www.bittorrent.org/beps/bep_0023.html) | Compact peer lists | Yes | Also reads the original dictionary form. |
| [27](https://www.bittorrent.org/beps/bep_0027.html) | Private torrents | By design | Peers come only from trackers, for every torrent. |
| [5](https://www.bittorrent.org/beps/bep_0005.html), [11](https://www.bittorrent.org/beps/bep_0011.html), [14](https://www.bittorrent.org/beps/bep_0014.html) | DHT, PEX, local discovery | No | |
| [9](https://www.bittorrent.org/beps/bep_0009.html) | Magnet links and metadata | No | Needs a `.torrent` file. |
| [15](https://www.bittorrent.org/beps/bep_0015.html) | UDP trackers | No | |
| [48](https://www.bittorrent.org/beps/bep_0048.html) | Scrape | HTTP(S) only | Sent by the Transmission profiles, when an announce response lacks the swarm counts. |
| [29](https://www.bittorrent.org/beps/bep_0029.html), [52](https://www.bittorrent.org/beps/bep_0052.html) | uTP, BitTorrent v2 | No | v2-only torrents are rejected. |

[Protocol behaviour](docs/protocol.md) covers announce timing, the bandwidth model, peer connections and known limitations.

## Client Profiles

A profile defines how announces are formatted: peer ID, tracker key, query parameters, headers and URL encoding. Profile IDs use the form `client@version`.

The bundled profiles are in [`profile/bundled/files`](sudoratio-core/src/profile/bundled/files). Each version can inherit from another and set only what changed. Add your own on the Clients page or with the [API](docs/api.md#client-profiles); the [client file reference](docs/configuration.md#client-files) lists every setting.

## HTTP API

Endpoints are under `/api/v1` and listed in the [API reference](docs/api.md). All except `/health` need an `Authorization: Bearer <token>` header, where the token is the hex-encoded password:

```bash
curl -H "Authorization: Bearer $(printf %s "$SUDORATIO_PASSWORD" | xxd -p | tr -d '\n')" \
  http://localhost:8787/api/v1/stats
```

The token is an encoding of the password, not a hash. Put the server behind HTTPS if it is reachable from outside your network.

## Development

| Path | Contents |
| --- | --- |
| [`sudoratio-core`](sudoratio-core) | Engine: scheduling, announces, bandwidth simulation, peer handshakes |
| [`sudoratio-server`](sudoratio-server) | HTTP API, authentication, embedded UI |
| [`web`](web) | React frontend |

```bash
# Backend
cargo run -p sudoratio-server -- --config-dir ./data --password dev

# Frontend (proxies /api to :8787)
cd web && bun install && bun run dev

# Checks
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cd web && bun run tsc --noEmit
```

See [architecture](docs/architecture.md) for how the parts fit together and how to embed the engine.

### Releasing

Set `version` in `Cargo.toml`, run `cargo check` to update `Cargo.lock`, and commit. Then push a matching tag:

```bash
git tag -s v1.2.3 -m v1.2.3 && git push origin v1.2.3
```

CI runs again, then the images and GitHub release are published. Tags with a suffix, such as `v1.2.3-rc.1`, become prereleases.

## Disclaimer

sudoratio is for **education, research and authorized testing only**.

It sends trackers statistics that are not real. Doing that on a tracker you do not control breaks the rules of most private trackers and can get your account banned. The author does not endorse using it to gain ratio or to get around any tracker's rules.

You are responsible for how you use this software, including following tracker rules and the law where you live. It comes with no warranty; see the [license](LICENSE).

To report a vulnerability or abuse, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

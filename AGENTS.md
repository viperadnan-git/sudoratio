# AGENTS.md

Guidance for coding agents working in this repository.

## Commands

```bash
# Backend (API on :8787; a password is required)
cargo run -p sudoratio-server -- --config-dir .sudoratio --password dev

# Frontend (:3000, proxies /api to SUDORATIO_BACKEND, default http://127.0.0.1:8787)
cd web && bun install && bun run dev

# Checks run by CI
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cd web && bun run check && bun run tsc --noEmit && bun run test && bun run build

# One test, by name substring
cargo test -p sudoratio-core checksum_known_vectors
```

- Use `bun` for everything in `web/`. `bun run check --write` fixes formatting and import order. Frontend tests cover the helpers in `web/src/lib` only.
- Debug builds don't build the UI: the server embeds whatever is in `web/dist`, or a placeholder page. Release builds, or `SUDORATIO_BUILD_WEB=1`, run the frontend build.

## Read first

| Topic | Where |
| --- | --- |
| What the project does, and releasing | [README.md](README.md) |
| Structure, announce flow, presets, client profiles, storage | [docs/architecture.md](docs/architecture.md) |
| Announce and handshake rules | [docs/protocol.md](docs/protocol.md) |
| Flags, environment variables, preset settings and client files | [docs/configuration.md](docs/configuration.md) |
| Updating client profiles | [docs/updating-clients.md](docs/updating-clients.md) |
| HTTP API | [docs/api.md](docs/api.md) |

Put reference material in those files and link to it. Keep only commands and rules here.

## Rules

- Keep `sudoratio-core` usable without the server.
- Call `persist_dirty` after an engine mutation; otherwise it is saved up to a minute later.
- Change torrent state only through `scheduler/slots.rs`.
- Read preset profile pins through `Engine::usable_pin`. Announce with the client in the torrent's state, and call `Engine::switch_clients` after a change that can give torrents another one.
- A SQLite schema change needs its own upgrade step. New `PresetPolicy` fields need `#[serde(default)]`.
- To support a new client version, add a `[version."…"]` table that inherits from the closest one. Bundled files list versions oldest first. Follow [docs/updating-clients.md](docs/updating-clients.md).
- Never remove a bundled version, and don't change its behaviour except to correct it. Users' versions can inherit from it.
- Client file settings stay strict: refuse unknown keys and values, and resolve every setting to a named type.
- UI components: check shadcn first (`bunx shadcn@latest add <name>` in `web/`), then restyle the installed file in `web/src/components/ui`. Never hand-roll a component shadcn has. Change its `cn` import to `@/lib/utils` and remove the `cn` package it adds.
- Colours, fonts and surfaces (`panel`, `raised`, `ticks`) live in `web/src/styles.css`. Use them instead of one-off values.

## Keep in sync

- API field: the server route, `web/src/lib/types.ts` or `schemas.ts`, and `docs/api.md`.
- Flag or environment variable: `cli.rs`, `.env.sample`, `docker-compose.yml` if relevant, and `docs/configuration.md`.
- Client file setting: `profile/client_doc.rs`, the template in `clients.tsx`, and `docs/configuration.md`.
- Announce or handshake behaviour: `docs/protocol.md`.

## Commits

- Use Conventional Commits, in the imperative mood, with no trailing period.
- Aim for a subject of 50 characters. Never exceed 72, including the `type(scope):` prefix; GitHub truncates longer ones.
- Add a body only when needed: after a blank line, wrapped at 72 characters, saying what changed and why.
- Subjects become the release notes, so write them for users. See `.github/workflows/release.yml` for the types left out.

# Ditto App (`ditto-app`)

Main user-facing client for Ditto — Progressive Web App (PWA), Electron desktop app (`desktop/`), Capacitor iOS/Android apps (`ios/`, `android/`), and SSR auth service (`apps/auth/`). Powered by [`ditto-assistant/backend`](https://github.com/ditto-assistant/backend) and live at [heyditto.ai](https://heyditto.ai).

## Stack

| Layer                     | Technology                                                                    |
| ------------------------- | ----------------------------------------------------------------------------- |
| Framework & build         | SolidJS 2 (`2.0.0-rc.19`), Solid Router 2, Vite 8, TypeScript 5.9 (`tsgo`)    |
| Runtime / package manager | Bun (`bun.lock`), Node 22/24/26                                               |
| Styling & UI              | Tailwind CSS 4, Kobalte 2, custom Ditto brand tokens ([DESIGN.md](DESIGN.md)) |
| State & data              | TanStack Solid Query 6 (`6.0.0-rc.5`) + IndexedDB persistence, Zod 4          |
| Desktop & mobile          | Electron 43 (`desktop/`), Capacitor 8 (`ios/`, `android/`)                    |
| PWA & Auth                | `vite-plugin-pwa`, Firebase Auth (web + native)                               |
| Lint / format / test      | `oxlint`, `oxfmt`, `tsgo`, `faircopy`, Vitest 5, Playwright, Maestro          |

## Quick Start

### Prerequisites

- [Bun](https://bun.sh/) and Node `22+`
- [Google Cloud SDK](https://cloud.google.com/sdk/docs/install) (`gcloud`) for team local-QA Firebase config
- [Just](https://github.com/casey/just) (optional)

### Setup & Dev

```bash
gcloud auth login YOUR_NAME@omniaura.ai
bun install --frozen-lockfile
just setup-local-qa           # pulls local-QA Firebase config from Secret Manager (or ./scripts/setup-local-qa.sh)
just start                    # Vite dev server against staging (or `just start-local` / `bun run start` for local backend)
```

For UI work without a live backend, use the built-in mock simulator:

```bash
bun run simulator             # mock backend + Solid Pulse / Scenario Sim devtools
```

External contributors: read [CLA.md](CLA.md) and post the acceptance comment on your PR. Without team Firebase access, copy `.env.example` → `.env.development.local` and `.env.firebase.example` → `.env.firebase` with your own Firebase project (see [docs/local-qa.md](docs/local-qa.md)).

## Common Commands

Defined in [package.json](package.json) and [Justfile](Justfile):

```bash
# Core validation baseline (maintained green on main; run heavy suites on Boat)
bun run format:check          # oxfmt --check (`bun run format` to write)
bun run lint                  # oxlint -c .oxlintrc.json (`bun run lint:fix`)
bun run typecheck             # tsgo -p . && tsgo -p apps/auth
bun run test                  # vitest run (never run against symlinked node_modules)
bun run test:lint-rules       # custom lint rule unit tests
bun run capabilities:check    # verify capability manifest + tests

# Builds & preview
bun run build                 # production web/PWA build (`build/`)
bun run build:simulator       # built simulator bundle
bun run serve                 # preview built output

# Auth SSR, Desktop (Electron), Mobile (Capacitor)
bun run dev:auth              # SSR auth app (apps/auth)
bun run desktop:dev           # Electron desktop dev
bun run desktop:typecheck     # tsgo -p tsconfig.desktop.json
bun run desktop:build         # build Electron runtime + desktop bundle
bun run cap:sync              # sync web build to ios/ and android/
bun run test-accounts:local   # seed local preview test accounts against local backend
```

## Repository Layout

| Path               | Purpose                                                                                                                                                                                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`             | Core SolidJS app (`screens/`, `components/`, `hooks/`, `api/`, `contexts/`, `lib/`, `devtools/`, `desktop/`, `capabilities/`, `i18n/`)                                                                                                                               |
| `apps/auth/`       | SSR authentication service (`docs/auth-ssr.md`, `docs/auth-release.md`)                                                                                                                                                                                              |
| `desktop/`         | Electron main/preload runtime, provider bundles, local channels, and desktop tests                                                                                                                                                                                   |
| `ios/`, `android/` | Capacitor 8 native mobile shells (versions derived automatically from tags/`package.json`)                                                                                                                                                                           |
| `simulator/`       | Local mock backend, scenarios, and doc-screen capture pipeline                                                                                                                                                                                                       |
| `scripts/`         | Build/release scripts, Firebase auth-domain/referrer sync, and Playwright/simulator harnesses (`scripts/tests/`)                                                                                                                                                     |
| `patches/`         | Checked-in `patchedDependencies` for Solid 2 / Solid Query 6 / Kobalte / VAD                                                                                                                                                                                         |
| `docs/`            | Local QA ([docs/local-qa.md](docs/local-qa.md)), release guides ([docs/desktop-release.md](docs/desktop-release.md), [docs/android-release.md](docs/android-release.md), [docs/ios-release.md](docs/ios-release.md), [docs/release-notes.md](docs/release-notes.md)) |
| `.agents/skills/`  | App-specific coding-agent skills                                                                                                                                                                                                                                     |

## PR Previews, Releases & Security

- **Unified PR previews**: By default, Firebase PR previews target the production API (no backend provisioned, no minted accounts). Add `[backend:main]` or `[backend:<branch>]` in the PR title (plus optional `[console:<branch>]`, `[landing:<branch>]`, `[backroom:<branch>]`) to deploy an isolated preview at `https://pr-N-app.heyditto.ai` paired with `pr-N-api.heyditto.ai` and a trimmed tester database; staff fetch test logins via Backroom from the PR's preview comment. Use `[backend:preview/pr-N]` to share an existing preview backend.
- **CI & Releases**: `.github/workflows/ci-fast.yml` runs `oxfmt --check`, `oxlint`, and `tsgo` on JS/TS PRs while heavier CI workflows remain paused under DITTO-843. Merges to `main` deploy to Firebase Hosting and cut `semantic-release` tags (`vX.Y.Z`) from conventional PR titles (`.github/workflows/pr-title.yml`). Android and iOS versions are derived automatically from tags/`package.json` — never hand-edit version numbers.
- **Security & Firebase config**: Enforcement is server-side (Firebase Security Rules + Firebase Auth + API key restrictions). Refresh team env files with `./scripts/sync-dev-env-secret.sh`; audit Firebase authorized domains and API key referrers via `bun run firebase:auth-domains` and `bun run firebase:api-referrers:{dev,prod}`.
- **Hosted MCP**: Ditto exposes user memory at `https://api.heyditto.ai/mcp` (Streamable HTTP + OAuth 2.1, or `Bearer ditto_mcp_<key>` created in **Settings → Connections**). Quick install for Claude Code: `claude mcp add --transport http ditto https://api.heyditto.ai/mcp`.

## Agent Guidance

Read [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md) (plus `.agents/skills/`) before editing. Critical invariants:

- **Solid 2 + Solid Query v6 projection proxies**: `query.data`, `queryData()`, and `untrackedQueryData()` return live store proxies — always detach with `snapshot()` (or `deep()`) before storing in a signal, draft, selection, or pagination cursor/query option. Test query/pagination code against a real `QueryClientProvider`.
- **Solid 2 lifetimes**: `Show` disposes its child scope when falsy; `Show keyed` remounts on identity changes; use `For keyed={...}` for stable row DOM identity.
- **PR titles**: use `<type>(<scope>)?: <subject>` (with optional `[backend:...]` marker) so `pr-title.yml` and `semantic-release` stay accurate.
- **Admin/Developer consoles live in `ditto-assistant/console`**, not here — `ditto-app` only links out to `admin.heyditto.ai` and `developer.heyditto.ai`.
- **CI pause**: run affected Vitest/simulator checks on an Omni Aura Boat VM and record exact commands and scope in the PR.

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) and [CLA.md](CLA.md).

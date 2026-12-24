<div align="center">

<a href="https://heyditto.ai">
  <img src="public/assets/brand-kit/svg/ditto-app-icon-tide-dark.svg" alt="Ditto" width="88" height="88" />
</a>

# Ditto

**Open-source AI agent app for macOS Desktop, Web, iOS, and Android.**

One proactive, always-on AI agent for your chats, cloud computers, local devices, coding workflows, and shared long-term memory.

<p>
  <a href="https://heyditto.ai"><strong>Website</strong></a> ·
  <a href="https://heyditto.ai/downloads"><strong>Download for Mac</strong></a> ·
  <a href="https://apps.apple.com/us/app/heyditto/id6762637869"><strong>App Store (iOS)</strong></a> ·
  <a href="https://play.google.com/store/apps/details?id=ai.omniaura.ditto"><strong>Google Play (Android)</strong></a> ·
  <a href="https://assistant.heyditto.ai"><strong>Web App</strong></a> ·
  <a href="https://heyditto.ai/docs"><strong>Docs</strong></a> ·
  <a href="https://heyditto.ai/docs/ditto-cli"><strong>CLI</strong></a>
</p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-0a6f80.svg" alt="Apache 2.0 License" /></a>
  <a href="https://github.com/ditto-assistant/ditto-desktop-releases/releases/latest"><img src="https://img.shields.io/github/v/release/ditto-assistant/ditto-desktop-releases?label=macOS%20Desktop&color=001128" alt="Latest macOS Desktop Release" /></a>
  <a href="https://apps.apple.com/us/app/heyditto/id6762637869"><img src="https://img.shields.io/badge/iOS-App%20Store-000000?logo=apple&logoColor=white" alt="Download on the App Store" /></a>
  <a href="https://play.google.com/store/apps/details?id=ai.omniaura.ditto"><img src="https://img.shields.io/badge/Android-Google%20Play-01875f?logo=googleplay&logoColor=white" alt="Get it on Google Play" /></a>
  <a href="https://www.npmjs.com/package/@heyditto/cli"><img src="https://img.shields.io/npm/v/%40heyditto%2Fcli?label=%40heyditto%2Fcli&color=3adaf2" alt="@heyditto/cli on npm" /></a>
  <a href="https://x.com/heydittoai"><img src="https://img.shields.io/badge/X-@heydittoai-000000?logo=x&logoColor=white" alt="Follow @heydittoai on X" /></a>
  <a href="https://www.youtube.com/@heyditto"><img src="https://img.shields.io/badge/YouTube-@heyditto-ff0000?logo=youtube&logoColor=white" alt="Watch Ditto on YouTube" /></a>
</p>

</div>

---

## Download Ditto

Get Ditto on your desktop, phone, browser, or terminal. All official downloads and platform guides live at **[heyditto.ai/downloads](https://heyditto.ai/downloads)**.

| Platform                | Download                                                                                                                                                               | Requirements & Notes                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **macOS Desktop**       | [**Download for Mac**](https://heyditto.ai/downloads) · [Latest GitHub Release (DMG / ZIP)](https://github.com/ditto-assistant/ditto-desktop-releases/releases/latest) | Apple silicon (M1 and newer), macOS 13+. Developer ID signed & Apple notarized, with `SHA256SUMS.txt`. |
| **iOS (iPhone & iPad)** | [**Download on the App Store**](https://apps.apple.com/us/app/heyditto/id6762637869)                                                                                   | Native Capacitor iOS app.                                                                              |
| **Android**             | [**Get it on Google Play**](https://play.google.com/store/apps/details?id=ai.omniaura.ditto)                                                                           | Native Capacitor Android app.                                                                          |
| **Web App (PWA)**       | [**Open Ditto in your browser**](https://assistant.heyditto.ai)                                                                                                        | Works on Windows, Linux, Intel Macs, and any modern browser.                                           |
| **Terminal CLI**        | `npm install -g @heyditto/cli` · [CLI Docs](https://heyditto.ai/docs/ditto-cli) · [GitHub](https://github.com/ditto-assistant/ditto-cli)                               | Node 22+ (`heyditto` binary). Also via Homebrew: `brew install ditto-assistant/tap/heyditto`.          |
| **Windows Desktop**     | Build from source (`desktop/`) or use the [Web App](https://assistant.heyditto.ai)                                                                                     | Signed Windows x64 NSIS installers are in active development.                                          |

Verify any signed macOS desktop release checksum from [`ditto-desktop-releases`](https://github.com/ditto-assistant/ditto-desktop-releases/releases/latest):

```bash
shasum -a 256 -c SHA256SUMS.txt
```

Connect your coding agent or MCP client to Ditto Memory in one command ([MCP Server Docs](https://heyditto.ai/docs/mcp-server)):

```bash
claude mcp add --transport http ditto https://api.heyditto.ai/mcp
```

---

## Why Ditto

`ditto-app` is the open-source client behind **[Hey Ditto](https://heyditto.ai)** — shipping as a native Electron desktop app (`desktop/`), Progressive Web App (`src/`), Capacitor iOS/Android mobile apps (`ios/`, `android/`), browser companion (`extensions/ditto-companion/`), and SSR auth service (`apps/auth/`).

- **Native, local-first messaging on Desktop**: Instead of burning tokens driving web chats through computer-use screenshots, Ditto Desktop ships native local integrations for Discord, Telegram, and Google Messages. Your credentials and chat sessions stay encrypted on your desktop — not in the cloud — while your authorized agents read, search, summarize, and draft replies across **Discord, Telegram, Slack, WhatsApp, GroupMe, and Gmail**.
- **Cloud computers + local desktop relay**: Launch live cloud computers (powered by Cathedral compute) and pair them with your local Ditto Desktop device. Watch the browser live, take over at any time, route cloud computer traffic through your local network when needed, and keep control with consequential-action approvals, per-device pause/revoke, and one-tap **Stop all computers**.
- **One shared long-term memory across every tool**: Every chat, email, document, and agent shares one persistent knowledge graph with citations back to the original source conversation. Organize personal and team work into isolated **Spaces**, [import your history from ChatGPT, Claude, or Gemini](https://heyditto.ai/import), and export a signed portable Ditto Passport whenever you want.
- **Coding agents, Ditto Code & MCP**: Launch `heyditto claude`, `heyditto codex`, `heyditto cursor`, `heyditto grok`, or `heyditto opencode` through Ditto Router with multi-provider failover, run fast local code reviews, move live sessions across machines with Teleport, and share memory with any MCP-compatible agent.
- **Scheduled workflows, voice & multi-model routing**: Schedule recurring briefings and background workflows, talk in real time with voice and live camera mode, and route across frontier and open models backed by [Bittensor Subnet 118](https://heyditto.ai/bittensor) and [DittoBench](https://heyditto.ai/dittobench).

---

## Explore Ditto

| Category                     | Links                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Product**                  | [Home](https://heyditto.ai) · [Downloads](https://heyditto.ai/downloads) · [Web App](https://assistant.heyditto.ai) · [Memory](https://heyditto.ai/product/memory) · [Chats](https://heyditto.ai/product/chats) · [Computers](https://heyditto.ai/product/computers) · [Workflows](https://heyditto.ai/product/workflows) · [Ditto Code & CLI](https://heyditto.ai/product/code) · [Voice](https://heyditto.ai/product/voice) |
| **Integrations & Migration** | [App Integrations](https://heyditto.ai/integrations) · [Import from ChatGPT, Claude & Gemini](https://heyditto.ai/import) · [Agent Integrations](https://heyditto.ai/docs/agent-integrations) · [Demos](https://heyditto.ai/demos)                                                                                                                                                                                            |
| **Documentation**            | [Docs Hub](https://heyditto.ai/docs) · [Getting Started](https://heyditto.ai/docs/getting-started) · [Ditto CLI](https://heyditto.ai/docs/ditto-cli) · [MCP Server](https://heyditto.ai/docs/mcp-server)                                                                                                                                                                                                                      |
| **Platform & Community**     | [Pricing](https://heyditto.ai/pricing) · [DittoBench](https://heyditto.ai/dittobench) · [Bittensor Subnet 118](https://heyditto.ai/bittensor) · [Blog](https://heyditto.ai/blog) · [X (@heydittoai)](https://x.com/heydittoai) · [YouTube](https://www.youtube.com/@heyditto)                                                                                                                                                 |
| **Trust & Legal**            | [Privacy Policy](https://heyditto.ai/privacy) · [Terms of Service](https://heyditto.ai/terms) · [Security Policy](SECURITY.md) · [Apache 2.0 License](LICENSE)                                                                                                                                                                                                                                                                |

---

## Open-Source Ecosystem

| Repository                                                                                            | Description                                                                                                      |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [`ditto-assistant/ditto-app`](https://github.com/ditto-assistant/ditto-app)                           | Open-source Desktop (Electron), Web (PWA), iOS & Android (Capacitor) client (this repo)                          |
| [`ditto-assistant/ditto-desktop-releases`](https://github.com/ditto-assistant/ditto-desktop-releases) | Signed & notarized macOS desktop downloads and `SHA256SUMS.txt`                                                  |
| [`ditto-assistant/ditto-cli`](https://github.com/ditto-assistant/ditto-cli)                           | `@heyditto/cli` (`heyditto`) — memory, Router, coding-agent launcher, local code review, and connected MCP tools |
| [`ditto-assistant/ditto-plugins`](https://github.com/ditto-assistant/ditto-plugins)                   | Official agent plugins for Claude Code, Cursor, Codex, Grok, Copilot, and Antigravity                            |
| [`ditto-assistant/ditto-subnet`](https://github.com/ditto-assistant/ditto-subnet)                     | Bittensor Subnet 118 validator, miner, DittoBench scorer, and platform monorepo                                  |
| [`ditto-assistant/ditto-harness`](https://github.com/ditto-assistant/ditto-harness)                   | Portable Go + Rust agent & memory harness with embedded vector retrieval                                         |
| [`ditto-assistant/ditto-hermes`](https://github.com/ditto-assistant/ditto-hermes)                     | Ditto Memory skill for Nous Research Hermes Agent                                                                |
| [`ditto-assistant/ditto-clawhub`](https://github.com/ditto-assistant/ditto-clawhub)                   | Ditto skill for OpenClaw / ClawHub                                                                               |
| [`ditto-assistant/ditto-mcp-servers`](https://github.com/ditto-assistant/ditto-mcp-servers)           | Open-source MCP servers for Ditto Assistant                                                                      |
| [`ditto-assistant/homebrew-tap`](https://github.com/ditto-assistant/homebrew-tap)                     | Official Homebrew tap (`brew install ditto-assistant/tap/heyditto`)                                              |

---

## Tech Stack

| Layer                     | Technology                                                                 |
| ------------------------- | -------------------------------------------------------------------------- |
| Framework & build         | SolidJS 2 (`2.0.0-rc.19`), Solid Router 2, Vite 8, TypeScript 5.9 (`tsgo`) |
| Runtime & package manager | [Bun](https://bun.sh/) (`bun.lock`), Node `22+`                            |
| Styling & UI              | Tailwind CSS 4, Kobalte 2, Ditto brand tokens ([DESIGN.md](DESIGN.md))     |
| State & data              | TanStack Solid Query 6 (`6.0.0-rc.5`) + IndexedDB persistence, Zod 4       |
| Desktop & mobile          | Electron 43 (`desktop/`), Capacitor 8 (`ios/`, `android/`)                 |
| PWA & auth                | `vite-plugin-pwa`, Firebase Auth (web + native), SSR auth (`apps/auth/`)   |
| Lint, format & test       | `oxlint`, `oxfmt`, `tsgo`, `faircopy`, Vitest 5, Playwright, Maestro       |

---

## Quick Start (Fork & Develop Locally)

`ditto-app` is Apache 2.0 licensed — happy forking! You can run the full UI locally in seconds with the built-in mock simulator, with **zero backend or cloud credentials required**.

### Prerequisites

- [Bun](https://bun.sh/) and Node `22+`
- [Just](https://github.com/casey/just) (optional)

### 1. Run with the Built-in Mock Simulator (Recommended for Contributors)

```bash
git clone https://github.com/ditto-assistant/ditto-app.git
cd ditto-app
bun install --frozen-lockfile
bun run simulator             # starts Vite + mock backend + Solid Pulse / Scenario Sim devtools
```

### 2. Run Against Your Own Firebase Project

Copy `.env.example` → `.env.development.local` and `.env.firebase.example` → `.env.firebase`, populate your Firebase project keys, and start the dev server:

```bash
bun run start                 # Vite dev server against local backend
bun run desktop:dev           # Electron desktop app in dev mode
```

### 3. Build for Web, Desktop, or Mobile

```bash
bun run build                 # production web / PWA build (`build/`)
bun run desktop:build         # Electron desktop main, preload & renderer bundle
bun run cap:sync              # sync web build into `ios/` and `android/`
```

<details>
<summary><strong>Omni Aura internal team setup (Secret Manager local-QA config)</strong></summary>

Team members with `ditto-app-dev` Secret Manager access can pull the shared local-QA Firebase config (see [docs/local-qa.md](docs/local-qa.md)):

```bash
gcloud auth login YOUR_NAME@omniaura.ai
bun install --frozen-lockfile
just setup-local-qa           # or ./scripts/setup-local-qa.sh
just start                    # Vite dev server against staging (or `just start-local`)
```

</details>

---

## Common Commands

Defined in [package.json](package.json) and [Justfile](Justfile):

```bash
# Core validation baseline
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
bun run dev:auth              # SSR auth app (`apps/auth`)
bun run desktop:dev           # Electron desktop dev
bun run desktop:typecheck     # tsgo -p tsconfig.desktop.json
bun run desktop:build         # build Electron runtime + desktop bundle
bun run cap:sync              # sync web build to `ios/` and `android/`
bun run test-accounts:local   # seed local preview test accounts against local backend
```

---

## Repository Layout

| Path               | Purpose                                                                                                                                |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`             | Core SolidJS app (`screens/`, `components/`, `hooks/`, `api/`, `contexts/`, `lib/`, `devtools/`, `desktop/`, `capabilities/`, `i18n/`) |
| `desktop/`         | Electron main/preload runtime, native local channels (Discord, Telegram, Google Messages), security boundary, and desktop tests        |
| `ios/`, `android/` | Capacitor 8 native mobile shells (versions derived automatically from tags/`package.json`)                                             |
| `apps/auth/`       | SSR authentication service ([docs/auth-ssr.md](docs/auth-ssr.md), [docs/auth-release.md](docs/auth-release.md))                        |
| `extensions/`      | Ditto Browser Companion Chrome extension ([docs/ditto-companion-chrome-web-store.md](docs/ditto-companion-chrome-web-store.md))        |
| `simulator/`       | Local mock backend, interactive scenarios, and doc-screen capture pipeline                                                             |
| `scripts/`         | Build/release scripts, Firebase auth-domain/referrer sync, and Playwright/simulator harnesses                                          |
| `patches/`         | Checked-in `patchedDependencies` for Solid 2 / Solid Query 6 / Kobalte / VAD                                                           |
| `docs/`            | Architecture, local QA, and release guides — see [docs/README.md](docs/README.md)                                                      |
| `.agents/skills/`  | App-specific coding-agent skills                                                                                                       |

---

## Architecture, Releases & Security

- **Packaged Desktop security model**: Packaged Ditto Desktop builds load signed local renderer assets over a custom `ditto-desktop://app` scheme rather than wrapping a remote web origin. Local messaging and app vaults are stored under Electron `userData` and OS Keychain. See [docs/desktop-release.md](docs/desktop-release.md) and [docs/desktop-oauth-signin.md](docs/desktop-oauth-signin.md).
- **Hosted MCP**: Ditto exposes user memory at `https://api.heyditto.ai/mcp` (Streamable HTTP + OAuth 2.1, or `Bearer ditto_mcp_<key>` created in **Settings → Connections**).
- **Releases & versioning**: Merges to `main` deploy to Firebase Hosting and cut `semantic-release` tags (`vX.Y.Z`) from conventional PR titles (`.github/workflows/pr-title.yml`). Signed macOS releases publish to [`ditto-assistant/ditto-desktop-releases`](https://github.com/ditto-assistant/ditto-desktop-releases). Android and iOS versions are derived automatically from tags/`package.json`. See [docs/versioning-and-releases.md](docs/versioning-and-releases.md).
- **PR previews**: By default, Firebase PR previews target the production API. Maintainers can add `[backend:main]` or `[backend:<branch>]` in the PR title for an isolated preview environment; see [docs/pr-previews.md](docs/pr-previews.md).
- **Security disclosures**: Please report vulnerabilities responsibly via [SECURITY.md](SECURITY.md) rather than opening a public issue.

---

## Contributing & Agent Guidance

Contributions are welcome! Read [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), and [CLA.md](CLA.md) before opening a pull request. External contributors accept the CLA by posting the acceptance comment on their PR.

If you are using a coding agent in this repository, read [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md) (plus `.agents/skills/`) before editing. Key invariants:

- **Solid 2 + Solid Query v6 projection proxies**: `query.data`, `queryData()`, and `untrackedQueryData()` return live store proxies — always detach with `snapshot()` (or `deep()`) before storing in a signal, draft, selection, or pagination cursor/query option.
- **Solid 2 lifetimes**: `Show` disposes its child scope when falsy; `Show keyed` remounts on identity changes; use `For keyed={...}` for stable row DOM identity.
- **Conventional PR titles**: Use `<type>(<scope>)?: <subject>` so `pr-title.yml` and `semantic-release` stay accurate.
- **Consoles live separately**: Org admin (`admin.heyditto.ai`) and developer (`developer.heyditto.ai`) consoles live in `ditto-assistant/console`.

---

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) and [CLA.md](CLA.md).

Built by [Omni Aura](https://heyditto.ai).

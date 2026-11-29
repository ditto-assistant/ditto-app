# Ditto App

Ditto is a personal AI assistant with a long-term memory, a knowledge graph, and a growing set of tools. This repository is the main user-facing Progressive Web App (PWA) and Capacitor mobile app. The backend that powers it lives in [`ditto-assistant/backend`](https://github.com/ditto-assistant/backend).

Live at [heyditto.ai](https://heyditto.ai).

## Unified PR previews

A branch preview uses `https://pr-N-app.heyditto.ai`, where N is the **ditto-app PR number**. Staff can get preview credentials in Backroom using the link in the PR's preview comment. The matching platform/admin consoles reuse that session at `https://pr-N-platform.heyditto.ai` and `https://pr-N-admin.heyditto.ai`; `api` and `share` use the same naming pattern. Firebase/Workers build URLs remain deployment upstreams; use the canonical first-party URLs for shared-session QA.

The PR title selects `[backend:branch]` and optionally `[console:branch]`, `[landing:branch]`, and `[backroom:branch]`. Console defaults to a resolved main commit. Landing and Backroom remain unlinked without explicit markers. Every requested service must already have a successful build for its resolved SHA before linking; the workflow reports those revisions and tests app-to-console login and reload in Chromium, landing signed-in links, Backroom membership restrictions, and the share account roster. Firebase preview channels can change, so the workflow records the deployment revision verified at link time.

A frontend-only preview on the shared QA lane keeps its Firebase URL. The lane must report a trimmed tester database before a preview can use it. Preview credentials are never valid on production. Rebuilding only the frontend against the same healthy backend SHA preserves the preview database and its QA setup.

## What Ditto can do

- **Long-term memory** — conversations, files, and facts are retained across sessions instead of starting from scratch every time.
- **Knowledge graph** — memories are linked into subjects and a graph of related concepts, with a visual network explorer.
- **Agentic chat** — the assistant can spawn research, art, and coding sub-agents that use tools in the background and return summarized results.
- **Realtime voice** — live conversation mode with speech-to-text and text-to-speech.
- **Web search & link reading** — Brave, Google, Perplexity, Desearch, Firecrawl, and Jina integrations surface live information.
- **Image generation & editing** — DALL·E, Black Forest Labs, and other image models are available from the chat or a dedicated art mode.
- **Artifacts & scripts** — generate and run web apps, OpenSCAD 3D models, and other reusable artifacts.
- **Google integrations** — optional connections to Gmail, Google Docs, Drive, Sheets, Calendar, and Home.
- **MCP memory access** — expose your Ditto memory to Claude, Cursor, VS Code, and any other MCP-compatible client.
- **Subscriptions & tokens** — Stripe and RevenueCat handle subscriptions and token top-ups.

## Frontend stack

| Layer                         | Technology                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| Framework                     | [SolidJS](https://www.solidjs.com/) 1.9 + [Vite](https://vitejs.dev/)                    |
| Language                      | TypeScript 5.9                                                                           |
| Runtime / package manager     | [Bun](https://bun.sh/)                                                                   |
| Styling                       | Tailwind CSS 4, Kobalte primitives, custom design tokens                                 |
| State & data fetching         | TanStack Solid Query with IndexedDB persistence                                          |
| Validation                    | Zod 4                                                                                    |
| Native apps                   | Capacitor 8 (iOS & Android) with native camera, clipboard, and push-notification plugins |
| PWA                           | `vite-plugin-pwa` with service-worker caching and installable manifest                   |
| Auth                          | Firebase Auth (web + native)                                                             |
| Knowledge-graph visualization | Sigma.js                                                                                 |
| Lint / format / typecheck     | oxlint, oxfmt, tsgo, Husky                                                               |
| Testing                       | Vitest, Playwright                                                                       |

The codebase is organized around `src/components`, `src/screens`, `src/hooks`, `src/api`, and `src/lib`. It currently contains roughly 500 source files plus 130+ test files.

## Backend stack

Ditto's backend is a Go 1.26 monolith in the [`backend`](https://github.com/ditto-assistant/backend) repository.

| Layer               | Technology                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------- |
| Language            | Go 1.26                                                                                       |
| APIs                | REST (v1–v5), Swagger docs, realtime WebSocket endpoints                                      |
| MCP server          | Streamable HTTP, legacy SSE, and OAuth discovery at `api.heyditto.ai/mcp`                     |
| Auth                | Firebase Auth middleware, admin auth, geoblocking                                             |
| SQLite database     | Turso / LibSQL for services, models, pricing, migrations, and user data                       |
| Vector database     | PostgreSQL + pgvector for the knowledge graph and embeddings                                  |
| Job queue           | River, backed by Postgres (`cmd/worker` drains the queue)                                     |
| LLM routing         | OpenRouter, OpenAI, Anthropic, Google Gemini, Mistral, Cerebras, Llama.cpp, and GCP Vertex AI |
| Search              | Brave, Google, Perplexity, Desearch                                                           |
| Link reading        | Firecrawl, Jina                                                                               |
| Image gen           | Black Forest Labs, DALL·E                                                                     |
| Speech              | ElevenLabs TTS, Google TTS, Whisper STT                                                       |
| File storage        | Backblaze B2, Hippius, AWS S3 SDK, session caches                                             |
| Billing             | Stripe + RevenueCat                                                                           |
| Email               | Resend                                                                                        |
| Analytics / tracing | Plausible, Datadog Orchestrion                                                                |
| Infra               | Cloud Run, Hetzner `dittobox`, Docker, Firebase                                               |

## Quick start for contributors

### Prerequisites

- [Bun](https://bun.sh/)
- [Google Cloud SDK](https://cloud.google.com/sdk/docs/install) (`gcloud`)
- [Just](https://github.com/casey/just) command runner (optional)
- An Omniaura Google account with access to the dedicated local-QA config secret

### Setup

```bash
# Authenticate with Google Cloud
gcloud auth login YOUR_NAME@omniaura.ai

# Install dependencies
bun install --frozen-lockfile

# Pull the dedicated local-QA Firebase config from Secret Manager
just setup-local-qa

# Start the dev server
just
```

Without Just:

```bash
bun install --frozen-lockfile
./scripts/setup-local-qa.sh
bun run vite --mode staging
```

### Useful commands

```bash
just start          # Vite dev server
just build          # Production build
just setup-local-qa # Refresh local-QA Firebase config without printing the key
just dev-setup      # Compatibility alias for local-QA config setup
just lint           # oxlint
just test           # vitest run
just format         # oxfmt
```

Or use `bun` directly:

```bash
bun run start
bun run build
bun run lint
bun test
```

### For external contributors

Read the [Contributor License Agreement](CLA.md) and post its acceptance statement as a comment on your pull request.

See [local QA setup](docs/local-qa.md) for supported ports, Google popup
sign-in, account selection and troubleshooting. Local-QA setup does not require
Firebase CLI, API Keys admin access or Application Default Credentials. A local
backend has its own bootstrap requirements.

If you do not have access to the team's Firebase project:

1. Create your own Firebase project at [Firebase Console](https://console.firebase.google.com/).
2. Copy `.env.example` to `.env.development.local`.
3. Copy `.env.firebase.example` to `.env.firebase`.
4. Add your own Firebase credentials and setup metadata.
5. You will also need your own backend services.

## Security architecture

Real security is enforced server-side, not by hiding client-side API keys.

1. **Firebase Security Rules** are the primary enforcement layer for data access.
2. **Firebase Auth** gates sign-in and identity.
3. **API key restrictions** separate a development key (localhost referrers only) from the production key.
   The production web key ships in every web build, including PWAs cached in the field, so it has
   no referrer allowlist; it is restricted to the Firebase Auth, token and messaging APIs instead.
4. **Domain / referrer checks** add friction but are bypassable, so they are treated as defense-in-depth only.

Team members can refresh local env files from GCP Secret Manager:

```bash
./scripts/sync-dev-env-secret.sh
```

To rotate the bundled local env files, update the local files and upload a new Secret Manager version:

```bash
./scripts/upload-dev-env-secret.sh
```

Defaults:

- Project: `ditto-app-dev`
- Secret: `ditto-app-dev-env-files`

Override with `DITTO_DEV_ENV_SECRET_PROJECT`, `DITTO_DEV_ENV_SECRET_NAME`, `DITTO_DEV_ENV_SECRET_VERSION`, or `DITTO_DEV_ENV_SOURCE_DIR`.

### Firebase Auth authorized domains

Permanent expected domains live in `scripts/firebase-auth-authorized-domains.json`.

Check for drift:

```bash
bun run firebase:auth-domains
```

Apply missing expected domains:

```bash
bun run firebase:auth-domains:apply
```

Firebase API key browser referrers are tracked separately in `scripts/firebase-api-key-referrers.json`.

Check development key referrers:

```bash
bun run firebase:api-referrers:dev
```

Apply missing development key referrers:

```bash
bun run firebase:api-referrers:dev:apply
```

Check that the production key remains API-target-only:

```bash
bun run firebase:api-referrers:prod
```

## MCP integration

Ditto exposes your long-term memory as an MCP server, so any MCP-capable client can read and write memory across every agent and app.

- **Streamable HTTP / OAuth**: `https://api.heyditto.ai/mcp`
- **Legacy SSE**: `https://api.heyditto.ai/mcp/sse`
- **Discovery card**: `https://api.heyditto.ai/.well-known/mcp/server.json`

Authentication is either OAuth 2.1 sign-in (Claude.ai, Claude Desktop, Claude Code, ChatGPT connectors, VS Code) or a static `ditto_mcp_` API key (Cursor and other static-credential clients). Create a key in the app under **Settings → Connections**.

### One-command install

**Claude Code**

```bash
claude mcp add --transport http ditto https://api.heyditto.ai/mcp
```

For a static key:

```bash
claude mcp add --transport http ditto https://api.heyditto.ai/mcp \
  --header "Authorization: Bearer ditto_mcp_<your-key>"
```

**Cursor**

Add to `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "ditto": {
      "url": "https://api.heyditto.ai/mcp",
      "headers": { "Authorization": "Bearer ditto_mcp_<your-key>" }
    }
  }
}
```

Or use the device-authorization flow where the client supports it.

**Claude Desktop / VS Code**

Add a remote MCP server with URL `https://api.heyditto.ai/mcp`; both complete the OAuth flow in-app.

### Available MCP tools

Once connected, clients can query `memory://capabilities` for the live tool list, scopes, and limits. Tools include memory search, subject lookup, memory creation, and knowledge-graph navigation.

## Simulator

The `simulator/` directory contains a local mock backend and scenario profiles for developing and testing the UI without the real backend. Use it for rapid iteration on screens, theming, and snapshot generation.

```bash
bun run simulator
```

## License

Ditto App is licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) for attribution.

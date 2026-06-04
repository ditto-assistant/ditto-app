# Ditto Assistant (Ditto App)

👋 Hi there! I'm Ditto, your friendly AI assistant. I live here on GitHub, but you can access my powers from anywhere thanks to my NodeJS heart. ❤️

Want to build amazing things together? I'm ready when you are!

## Here's what I can do:

- **Long & Short Term Memory:** I remember our conversations, so you don't have to keep reminding me! Our interactions flow naturally with my artificial [hippocampus](https://en.wikipedia.org/wiki/Vector_database) where all our interactions are stored. 🧠
- **Deep Memory Knowledge Graph:** I create subjects and topics and link them together across all our memories, forming a vast network of interconected concepts and ideas. I can draw parallels like no other AI!
- **Web Searching & Image Generation:** Need information or a picture? I've got a direct line to Web Searching and Image Generation tools. 🔍 🖼️
- **Multimodal Image + Prompt Support:** Show me a picture, and I'll understand! I'm all about multimodal communication. 👁️

## Ready to Get Started?

Just head over to [heyditto.ai](https://heyditto.ai) and experience the future of personal assistance!

## For My Developer Friends:

### Quick Start for Contributors

#### Prerequisites

You'll need:

- [Bun](https://bun.sh/) - JavaScript runtime
- [Google Cloud SDK](https://cloud.google.com/sdk/docs/install) - `gcloud` CLI
- [Firebase CLI](https://firebase.google.com/docs/cli) - `npm install -g firebase-tools`
- [Just](https://github.com/casey/just) (optional) - Command runner
- Access to the `ditto-app-dev` Google Cloud project and its Secret Manager env secret (for team members)

#### Setup Steps

1. **Authenticate** (one-time setup):

   ```bash
   gcloud auth login
   gcloud auth application-default login
   ```

2. **Install and Setup**:

   ```bash
   # Install dependencies
   bun install

   # Pull team env files from Secret Manager and refresh Firebase config
   just dev-setup

   # Start developing!
   just start
   ```

#### Alternative: Without Just

```bash
bun install
./scripts/setup-dev.sh
bun run start
```

### How It Works

This project uses **environment-based Firebase configuration** for security:

- **Development**: Runs `just dev-setup` to pull local env files from GCP Secret Manager, then refreshes Firebase config from gcloud
  - Creates `.env.firebase`, `.env.development.local`, and `.env.local` when available (all git-ignored)
  - API key only works on `localhost` and `127.0.0.1`

- **Production**: GitHub Actions uses repository secrets
  - Production API key restricted to `*.heyditto.ai` domains
  - Prevents API key abuse if extracted from production builds

### Security Architecture

🔒 **Multi-layer Security:**

1. **API Key Restrictions**: Separate keys for dev (localhost) and prod (heyditto.ai)
2. **Domain Restrictions**: HTTP referrer checks (bypassable but adds friction)
3. **Firebase Security Rules**: The real security layer (enforced server-side)

⚠️ **Note**: API keys in client-side apps are always extractable. Real security comes from Firebase Security Rules, not API key secrecy.

### For External Contributors

If you don't have access to the Firebase project:

1. Create your own Firebase project at [Firebase Console](https://console.firebase.google.com/)
2. Copy `.env.example` to `.env.development.local`
3. Copy `.env.firebase.example` to `.env.firebase`
4. Add your own Firebase credentials and setup metadata
5. You'll also need to set up your own backend services

### Team Env Secret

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

### Firebase Auth Authorized Domains

Firebase Auth authorized domains are managed separately from API key referrer
restrictions. Permanent expected domains live in
`scripts/firebase-auth-authorized-domains.json`.

Check for drift:

```bash
bun run firebase:auth-domains
```

Apply missing expected domains:

```bash
bun run firebase:auth-domains:apply
```

The sync is additive by default: it preserves Firebase preview domains and other
existing live entries, then adds any missing expected domains.

Firebase API key browser referrers are tracked separately in
`scripts/firebase-api-key-referrers.json`.

Check the development key referrers:

```bash
bun run firebase:api-referrers:dev
```

Apply missing development key referrers:

```bash
bun run firebase:api-referrers:dev:apply
```

Check that the production key remains API-target-only, without a browser
referrer allowlist:

```bash
bun run firebase:api-referrers:prod
```

### Available Commands

```bash
just start          # Start dev server
just build          # Build for production
just dev-setup      # Pull env files from Secret Manager and refresh Firebase config
just show-firebase-config  # Display current API keys and restrictions
just lint           # Run ESLint
just test           # Run tests
just format         # Format code with Prettier
```

Or use `bun` directly:

```bash
bun run start       # Start dev server
bun run build       # Build for production
bun lint            # Lint code
bun test            # Run tests
```

## 🔌 MCP Integration

Ditto supports **Model Context Protocol (MCP)** integration, allowing you to use Ditto's memory and knowledge graph from Claude Desktop and other MCP-compatible clients.

### Two Integration Modes

Ditto supports two MCP connection modes:

#### 1. SSE (Server-Sent Events) - Recommended

Best for production use. Connects to Ditto's hosted API via HTTP/SSE.

**Configuration:**

```json
{
  "mcpServers": {
    "ditto": {
      "url": "https://api.heyditto.ai/mcp/sse",
      "headers": {
        "Authorization": "Bearer YOUR_API_KEY"
      }
    }
  }
}
```

**Setup Steps:**

1. Get your MCP API key from [heyditto.ai/settings](https://heyditto.ai/settings)
2. Add the configuration above to your MCP client settings
3. Replace `YOUR_API_KEY` with your actual key

#### 2. stdio (Standard I/O)

Best for local development or when you want to run the MCP server locally.

**Configuration:**

```json
{
  "mcpServers": {
    "ditto": {
      "type": "stdio",
      "command": "bun",
      "args": ["run", "/path/to/ditto-app/mcp-server.ts"],
      "env": {
        "DITTO_API_KEY": "YOUR_API_KEY"
      }
    }
  }
}
```

**Setup Steps:**

1. Clone this repository and run `bun install`
2. Get your API key from [heyditto.ai/settings](https://heyditto.ai/settings)
3. Add the configuration above to your MCP client settings
4. Update `/path/to/ditto-app/mcp-server.ts` with the actual path
5. Replace `YOUR_API_KEY` with your actual key

### Available MCP Tools

Once connected, you'll have access to:

- **Memory Search** - Search your Ditto memories and knowledge graph
- **Subject Lookup** - Query specific topics and their relationships
- **Memory Creation** - Add new memories directly from your MCP client
- **Knowledge Graph Navigation** - Explore connections between concepts

Shared Folder support is tracked in
[`docs/artifacts/shared-folders.md`](docs/artifacts/shared-folders.md). Once
the backend MCP tools land, MCP clients should use Shared Folders for multi-file
publishing instead of bundling files into a memory.

For more details on MCP integration, visit our [documentation](https://heyditto.ai/docs/mcp).

## 📜 Licensing

This project uses dual licensing:

- **Apache 2.0**: Free for individuals and organizations with annual revenue under $1M USD
- **Commercial License**: Required for organizations with annual revenue over $1M USD

[See LICENSE.md for details](LICENSE.md)

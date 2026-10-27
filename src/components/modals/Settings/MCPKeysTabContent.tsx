import {
  Check,
  ClipboardCopy,
  ExternalLink,
  Key,
  Plus,
  Trash2,
} from "@/components/v2/V2AppIcons"
import {
  Component,
  createEffect,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { useQueryClient } from "@tanstack/solid-query"
import { createChatAgent } from "@/api/chatAgents"
import { MCPAPIKeyListItem } from "@/api/mcpKeys"
import {
  AgentConnectionForm,
  type AgentConnectionValue,
  agentConnectionValueValid,
  defaultAgentConnectionValue,
  NEW_AGENT_ID,
} from "@/components/agents/AgentConnectionForm"
import MCPCleanupCard from "@/components/agents/MCPCleanupCard"
import NewKeyDisplay from "@/components/MCPKeys/NewKeyDisplay"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  V2SettingsDisclosure,
  V2SettingsEmpty,
  V2SettingsGroup,
  V2SettingsRow,
} from "@/components/v2/V2SettingsPrimitives"
import { useFeature } from "@/hooks/useFeatures"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { CHAT_AGENTS_QUERY_KEY, useChatAgents } from "@/hooks/useChatAgents"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT, Var } from "@/i18n"
import {
  getMCPKeyDisplayName,
  useCreateMCPKey,
  useMCPKeysList,
  useRevokeMCPKey,
} from "@/hooks/useMCPKeys"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  SiClaude,
  SiCursor,
  SiGemini,
  SiGrok,
  SiOpenai,
  SiOpencode,
} from "@/lib/brand-icons"
import { getCurrentMCPURL } from "@/lib/mcpUrls"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"

function formatDate(date: Date): string {
  // Wrap in new Date() to unwrap SolidJS store proxies —
  // Date.prototype methods require a real Date (not a Proxy)
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(date))
}

function formatRelativeDate(date: Date): string {
  const real = new Date(date)
  const now = new Date()
  const diffMs = now.getTime() - real.getTime()
  const diffMins = Math.floor(diffMs / (1000 * 60))
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))

  if (diffMins < 1) return "just now"
  if (diffMins < 60) return `${diffMins}m ago`
  if (diffHours < 24) return `${diffHours}h ago`
  if (diffDays < 7) return `${diffDays}d ago`
  return formatDate(date)
}

const KeyRow: Component<{
  keyItem: MCPAPIKeyListItem
  onRevoke: (keyItem: MCPAPIKeyListItem) => void
}> = (props) => {
  const t = useT()
  const isRevoked = () => !!props.keyItem.revokedAt

  return (
    <V2SettingsRow
      class={cn(isRevoked() && "opacity-50")}
      icon={<Key class="h-4 w-4" />}
      title={
        <span class="flex items-center gap-2">
          <span>{props.keyItem.name || t(msg("Unnamed Key"))}</span>
          <Show when={isRevoked()}>
            <span class="text-xs font-medium text-destructive">
              <T>Revoked</T>
            </span>
          </Show>
        </span>
      }
      description={
        <span class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            <T>
              Created <Var>{formatDate(props.keyItem.createdAt)}</Var>
            </T>
          </span>
          <Show when={props.keyItem.lastUsedAt}>
            {(lastUsed) => (
              <span>
                <T>
                  Last used <Var>{formatRelativeDate(lastUsed())}</Var>
                </T>
              </span>
            )}
          </Show>
        </span>
      }
      action={
        <Show when={!isRevoked()}>
          <Button
            variant="ghost"
            size="sm"
            class="h-11 w-11 p-0 text-muted-foreground hover:text-destructive"
            onClick={() => props.onRevoke(props.keyItem)}
            aria-label={t(msg("Revoke key {{name}}"), {
              name: props.keyItem.name || t(msg("Unnamed Key")),
            })}
          >
            <Trash2 class="h-4 w-4" />
          </Button>
        </Show>
      }
    />
  )
}

// Simple syntax highlighter for JSON and bash
function highlightCode(code: string, lang: "json" | "bash" | "toml"): string {
  if (lang === "json") {
    return code
      .replace(
        /"([^"]+)":/g,
        '<span class="text-blue-800 dark:text-blue-300">"$1"</span>:'
      ) // Keys
      .replace(
        /:\s*"([^"]*)"/g,
        ': <span class="text-green-800 dark:text-green-300">"$1"</span>'
      ) // String values
      .replace(
        /:\s*(true|false|null)/g,
        ': <span class="text-purple-800 dark:text-purple-300">$1</span>'
      ) // Booleans/null
      .replace(/([{}[\],])/g, '<span class="text-muted-foreground">$1</span>') // Punctuation
  } else if (lang === "toml") {
    return code
      .replace(
        /(\[[^\]]+\])/g,
        '<span class="text-purple-800 dark:text-purple-300">$1</span>'
      ) // Section headers
      .replace(
        /^(\w+)\s*=/gm,
        '<span class="text-blue-800 dark:text-blue-300">$1</span> ='
      ) // Keys
      .replace(
        /"([^"]*)"/g,
        '<span class="text-green-800 dark:text-green-300">"$1"</span>'
      ) // String values
  } else if (lang === "bash") {
    // For bash, highlight URLs first to prevent fragmenting them
    // Use placeholder to protect URLs from subsequent replacements
    const urlPlaceholders: string[] = []
    let processed = code.replace(/(https?:\/\/[^\s\\]+)/g, (match) => {
      const placeholder = `__URL_${urlPlaceholders.length}__`
      urlPlaceholders.push(
        `<span class="text-green-800 dark:text-green-300">${match}</span>`
      )
      return placeholder
    })

    // Apply other syntax highlighting
    processed = processed
      .replace(
        /(claude|codex|grok|opencode|printf|touch|grep|source|export|mcp|add|list|login|auth|remove|doctor|--transport|--url|http|--header|--bearer-token-env-var)/g,
        '<span class="text-blue-800 dark:text-blue-300">$1</span>'
      ) // Commands and flags
      .replace(
        /(Bearer|Authorization|DITTO_MCP_API_KEY)/g,
        '<span class="text-yellow-900 dark:text-yellow-300">$1</span>'
      ) // Auth keywords

    // Restore URL placeholders with their highlighted versions
    urlPlaceholders.forEach((highlighted, index) => {
      processed = processed.replace(`__URL_${index}__`, highlighted)
    })

    return processed
  }
  return code
}

const CodeBlock: Component<{
  code: string
  label?: string
  lang?: "json" | "bash" | "toml"
}> = (props) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)

  const handleCopy = async () => {
    if (await copyTextToClipboard(props.code)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const highlightedCode = () => {
    if (props.lang) {
      return highlightCode(props.code, props.lang)
    }
    return props.code
  }

  return (
    <div class="relative min-w-0 max-w-full group">
      <pre
        data-v2-code-syntax
        class="max-w-full bg-muted p-3 rounded text-xs font-mono overflow-x-auto whitespace-pre"
      >
        <Show when={props.lang} fallback={<span>{props.code}</span>}>
          <code innerHTML={highlightedCode()} />
        </Show>
      </pre>
      <Button
        variant="ghost"
        size="sm"
        class="absolute top-2 right-2 h-7 w-7 p-0 opacity-0 group-hover:opacity-100 transition-opacity"
        onClick={handleCopy}
        aria-label={props.label || t(msg("Copy code"))}
      >
        <Show when={copied()} fallback={<ClipboardCopy class="h-3.5 w-3.5" />}>
          <Check class="h-3.5 w-3.5 text-green-500" />
        </Show>
      </Button>
    </div>
  )
}

interface CopyFieldProps {
  label: string
  value: string
  hint?: string
  secret?: boolean
  copyable?: boolean
}

const CopyField: Component<CopyFieldProps> = (props) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  const copyable = () => props.copyable !== false

  const handleCopy = async () => {
    if (await copyTextToClipboard(props.value)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  // Flat label/value pair (no per-field box). Copyable values get a chip +
  // copy button; read-only values render as plain mono text so the panel
  // reads as a spec sheet rather than a stack of cards.
  return (
    <div class="min-w-0">
      <div class="mb-1 flex items-center justify-between gap-2">
        <span class="v2-settings-field-label text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {props.label}
        </span>
        <Show when={copyable()}>
          <Button
            variant="ghost"
            size="sm"
            class="h-11 w-11 p-0 text-muted-foreground hover:text-foreground sm:h-8 sm:w-8"
            onClick={handleCopy}
            aria-label={t(msg("Copy {{label}}"), { label: props.label })}
          >
            <Show
              when={copied()}
              fallback={<ClipboardCopy class="h-3.5 w-3.5" />}
            >
              <Check class="h-3.5 w-3.5 text-green-500" />
            </Show>
          </Button>
        </Show>
      </div>
      <Show
        when={copyable()}
        fallback={
          <span
            class={cn(
              "block break-all font-mono text-xs text-foreground",
              props.secret && "text-muted-foreground"
            )}
          >
            {props.value}
          </span>
        }
      >
        <code
          class={cn(
            "block select-all break-all rounded bg-muted px-2.5 py-2 font-mono text-xs text-foreground",
            props.secret && "text-muted-foreground"
          )}
        >
          {props.value}
        </code>
      </Show>
      <Show when={props.hint}>
        <p class="mt-1 text-[11px] leading-4 text-muted-foreground">
          {props.hint}
        </p>
      </Show>
    </div>
  )
}

interface SetupIntegration {
  id: string
  /** Heading shown in the detail panel, e.g. "Claude Code". */
  label: string
  /** Short label shown in the surface segmented control, e.g. "Web". */
  surfaceLabel: string
  description: string
  docsUrl: string
  fields: CopyFieldProps[]
  guidance?: CopyFieldProps[]
  steps: string[]
  codeLabel?: string
  code?: string
  lang?: "json" | "bash" | "toml"
  /** External action, e.g. "Open Grok connectors". */
  cta?: {
    label: string
    url: string
  }
  /** Show a "Create an API key" CTA on the primary view (for non-OAuth flows). */
  needsApiKey?: boolean
  /**
   * Pre-filled key name used when creating an API key inline from this
   * integration. Surfaced in the CTA so users know what gets created.
   */
  suggestedKeyName?: string
  advanced?: {
    title: string
    description: string
    codeLabel: string
    code: string
    lang?: "json" | "bash" | "toml"
    /** Inner fields rendered above the code block (e.g. header value). */
    fields?: CopyFieldProps[]
    /** Show a "Create an API key" CTA inside this disclosure. */
    needsApiKey?: boolean
    suggestedKeyName?: string
  }
}

interface SetupProvider {
  id: string
  /** Provider name shown in the primary tab row, e.g. "Claude". */
  label: string
  icon: Component<{ class?: string }>
  /** One or more surfaces. A segmented control appears when there are 2+. */
  surfaces: SetupIntegration[]
}

const GROK_CONNECTORS_URL = "https://grok.com/connectors"

const SetupInstructions: Component<{
  apiKey?: string
  newlyCreatedKey?: string | null
  onDismissNewKey?: () => void
  /** Create an API key inline with the given pre-filled name. */
  onCreateKeyInline?: (name: string) => void
  isCreatingKey?: boolean
}> = (props) => {
  const t = useT()
  const auth = useAuth()
  const [activeProviderId, setActiveProviderId] = createSignal("claude")
  // Remember which surface was last viewed per provider so switching providers
  // and coming back keeps your place (e.g. you picked "Claude Code" under Claude).
  const [surfaceByProvider, setSurfaceByProvider] = createSignal<
    Record<string, string>
  >({})

  const apiKeyPlaceholder = () => props.apiKey || "YOUR_API_KEY"
  const bearerHeaderValue = () => `Bearer ${apiKeyPlaceholder()}`

  const cursorConfig = () => `{
  "mcpServers": {
    "ditto": {
      "url": "${getCurrentMCPURL()}",
      "headers": {
        "Authorization": "Bearer ${apiKeyPlaceholder()}"
      }
    }
  }
}`

  const antigravityConfig = () => `{
  "mcpServers": {
    "ditto": {
      "serverUrl": "${getCurrentMCPURL()}",
      "headers": {
        "Authorization": "Bearer ${apiKeyPlaceholder()}"
      }
    }
  }
}`

  const claudeCodeCommand = () =>
    `claude mcp add --transport http ditto ${getCurrentMCPURL()}`

  const claudeCodeTokenCommand =
    () => `claude mcp add --transport http ditto ${getCurrentMCPURL()} \\
  --header "Authorization: Bearer ${apiKeyPlaceholder()}"`

  // OAuth-first: `codex mcp add` starts the login flow. No env var, no bearer flag.
  const codexCliCommand = () =>
    `codex mcp add ditto --url ${getCurrentMCPURL()}`

  // Advanced fallback: persist the bearer token in the user's shell rc file
  // so Codex can resolve it whenever it starts the MCP server.
  const codexCliTokenCommand = () =>
    `if [ -n "$ZSH_VERSION" ]; then rc="$HOME/.zshrc"; else rc="$HOME/.bashrc"; fi
line='export DITTO_MCP_API_KEY="${apiKeyPlaceholder()}"'
touch "$rc"
grep -qxF "$line" "$rc" || printf '\\n%s\\n' "$line" >> "$rc"
export DITTO_MCP_API_KEY="${apiKeyPlaceholder()}"
codex mcp remove ditto >/dev/null 2>&1 || true
codex mcp add ditto --url ${getCurrentMCPURL()} --bearer-token-env-var DITTO_MCP_API_KEY
codex mcp list`

  // Inline the bearer token directly in config.toml — no separate env var.
  const codexConfig = () => `[mcp_servers.ditto]
url = "${getCurrentMCPURL()}"
bearer_token = "${apiKeyPlaceholder()}"`

  // OAuth-first: opencode mcp add then opencode mcp auth. No env var, no bearer flag.
  const opencodeCliCommand = () => `opencode mcp add
# When prompted, enter the following:
# Name: ditto
# Type: Remote (SSE)
# URL: ${getCurrentMCPURL()}

opencode mcp auth ditto
opencode mcp list`

  // Advanced fallback: inline the bearer token in the Authorization header
  const opencodeCliTokenCommand = () => `opencode mcp add
# When prompted, enter:
# Name: ditto
# Type: Remote (SSE)
# URL: ${getCurrentMCPURL()}
# Add header: Authorization = Bearer ${apiKeyPlaceholder()}`

  // OAuth-first: Grok CLI opens a browser flow on first use.
  const grokCliCommand = () =>
    `grok mcp add --transport http ditto ${getCurrentMCPURL()}`

  // Advanced fallback: static bearer header (repeatable --header).
  const grokCliTokenCommand = () =>
    `grok mcp add --transport http ditto ${getCurrentMCPURL()} --header "Authorization: Bearer ${apiKeyPlaceholder()}"`

  // X login is how Ditto users typically share an identity with grok.com.
  // We cannot mint their Grok teamId; /mcps in Grok CLI opens this same page
  // with the team already selected.
  const hasXAccount = () =>
    auth
      .user()
      ?.providerData?.some(
        (provider) => provider.providerId === "twitter.com"
      ) ?? false

  // Integrations grouped by provider. Multi-surface providers (Claude, Codex)
  // render a secondary segmented control; single-surface providers show the
  // detail directly. Provider order is OAuth-first / most-common-first.
  const providers = (): SetupProvider[] => [
    {
      id: "claude",
      label: "Claude",
      icon: SiClaude,
      surfaces: [
        {
          id: "claude-ai",
          surfaceLabel: t(msg("Web")),
          label: "Claude.ai",
          description: t(
            msg(
              "Connect Ditto as a remote custom connector in Claude.ai. OAuth handles sign-in, so no API key is required."
            )
          ),
          docsUrl:
            "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
          fields: [{ label: t(msg("URL")), value: getCurrentMCPURL() }],
          guidance: [
            {
              label: t(msg("Connector name")),
              value: "Ditto",
              copyable: false,
            },
          ],
          steps: [
            t(msg("Open Claude.ai Settings > Connectors.")),
            t(msg("Choose Add custom connector.")),
            t(
              msg(
                "Paste the Ditto MCP URL and complete the OAuth sign-in flow."
              )
            ),
          ],
        },
        {
          id: "claude-desktop",
          surfaceLabel: t(msg("Desktop")),
          label: "Claude Desktop",
          description: t(
            msg(
              "Add Ditto as a remote custom connector in Claude Desktop. OAuth handles sign-in, so no API key is required."
            )
          ),
          docsUrl:
            "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
          fields: [{ label: t(msg("URL")), value: getCurrentMCPURL() }],
          guidance: [
            {
              label: t(msg("Connector name")),
              value: "Ditto",
              copyable: false,
            },
          ],
          steps: [
            t(msg("Open Claude Desktop Settings > Connectors.")),
            t(msg("Choose MCP, then add a custom connector.")),
            t(msg("Paste the Ditto MCP URL and sign in with OAuth.")),
          ],
          advanced: {
            title: t(msg("Advanced: local JSON config")),
            description: t(
              msg(
                "Use this only if OAuth is unavailable or you want a token-backed config at ~/Library/Application Support/Claude/claude_desktop_config.json."
              )
            ),
            codeLabel: t(msg("Copy Claude Desktop JSON")),
            code: cursorConfig(),
            lang: "json",
            needsApiKey: true,
            suggestedKeyName: "claude-desktop",
          },
        },
        {
          id: "claude-code",
          surfaceLabel: "Claude Code",
          label: "Claude Code",
          description: t(
            msg(
              "Add Ditto from a terminal, then authenticate with OAuth from Claude Code."
            )
          ),
          docsUrl: "https://code.claude.com/docs/en/mcp",
          fields: [],
          guidance: [
            { label: t(msg("Server name")), value: "ditto", copyable: false },
            { label: t(msg("Transport")), value: "http", copyable: false },
            {
              label: t(msg("URL")),
              value: getCurrentMCPURL(),
              copyable: false,
            },
            { label: t(msg("Auth")), value: "OAuth", copyable: false },
          ],
          steps: [
            t(
              msg(
                "Run the command below in the project where you use Claude Code."
              )
            ),
            t(msg("Open Claude Code and run /mcp.")),
            t(msg("Choose Ditto and complete the browser OAuth flow.")),
          ],
          codeLabel: t(msg("Copy Claude Code command")),
          code: claudeCodeCommand(),
          lang: "bash",
          advanced: {
            title: t(msg("Advanced: token command")),
            description: t(
              msg(
                "Use this only if OAuth is unavailable or you need a long-lived service token."
              )
            ),
            codeLabel: t(msg("Copy Claude Code token command")),
            code: claudeCodeTokenCommand(),
            lang: "bash",
            needsApiKey: true,
            suggestedKeyName: "claude-code",
          },
        },
      ],
    },
    {
      id: "codex",
      label: "Codex",
      icon: SiOpenai,
      surfaces: [
        {
          id: "codex-cli",
          surfaceLabel: t(msg("CLI")),
          label: "Codex CLI",
          description: t(
            msg(
              "Register Ditto once in the CLI and authenticate via OAuth. Codex shares this MCP config with the IDE extension."
            )
          ),
          docsUrl: "https://developers.openai.com/codex/mcp",
          fields: [],
          guidance: [
            { label: t(msg("Server name")), value: "ditto", copyable: false },
            {
              label: t(msg("URL")),
              value: getCurrentMCPURL(),
              copyable: false,
            },
            { label: t(msg("Auth")), value: "OAuth (PKCE)", copyable: false },
          ],
          steps: [
            t(
              msg(
                "Run the command below to register Ditto and start the OAuth sign-in flow."
              )
            ),
            t(
              msg(
                "If you previously registered with a bearer token, run codex mcp remove ditto first — Codex skips the OAuth handshake when an Authorization header is already configured."
              )
            ),
          ],
          codeLabel: t(msg("Copy Codex CLI command")),
          code: codexCliCommand(),
          lang: "bash",
          advanced: {
            title: t(msg("Advanced: bearer-token fallback")),
            description: t(
              msg(
                "Use this only if OAuth is unavailable or you need a long-lived service token. This adds the token to your zsh or bash rc file, exports it for the current shell, then registers Codex with the env var fallback."
              )
            ),
            codeLabel: t(msg("Copy Codex CLI token command")),
            code: codexCliTokenCommand(),
            lang: "bash",
            needsApiKey: true,
            suggestedKeyName: "codex-cli",
          },
        },
        {
          id: "codex-app",
          surfaceLabel: t(msg("App")),
          label: "Codex App",
          description: t(
            msg(
              "The Codex app does not yet support OAuth for custom MCP servers — connect with a bearer token. Use the CLI surface for OAuth."
            )
          ),
          docsUrl: "https://developers.openai.com/codex/app/settings",
          fields: [
            { label: t(msg("Name")), value: "Ditto" },
            { label: t(msg("URL")), value: getCurrentMCPURL() },
            { label: t(msg("Header key")), value: "Authorization" },
            {
              label: t(msg("Header value")),
              value: bearerHeaderValue(),
              secret: !props.apiKey,
            },
          ],
          guidance: [
            {
              label: t(msg("Transport")),
              value: "Streamable HTTP",
              hint: t(msg("Select this option in the segmented control.")),
              copyable: false,
            },
          ],
          steps: [
            t(msg("Open Codex Settings with Cmd + ,.")),
            t(
              msg(
                "Choose Integrations & MCP > Add custom MCP. Name it Ditto, select Streamable HTTP, and paste the URL."
              )
            ),
            t(
              msg(
                "Under Headers, add Key Authorization with the Bearer value below, then click Save."
              )
            ),
          ],
          needsApiKey: true,
          suggestedKeyName: "codex-app",
          advanced: {
            title: t(msg("Advanced: config.toml")),
            description: t(
              msg(
                "Edit Codex's config.toml directly instead of the app form. The bearer token is inlined — no separate env var."
              )
            ),
            codeLabel: t(msg("Copy config.toml snippet")),
            code: codexConfig(),
            lang: "toml",
            needsApiKey: true,
            suggestedKeyName: "codex-app",
          },
        },
      ],
    },
    {
      id: "grok",
      label: "Grok",
      icon: SiGrok,
      surfaces: [
        {
          id: "grok-cloud",
          surfaceLabel: t(msg("Cloud")),
          label: "Grok Cloud",
          description: hasXAccount()
            ? t(
                msg(
                  "You're signed in with X. Open Grok connectors to add Ditto as a custom MCP connector, or manage the connectors already on your Grok account. OAuth handles sign-in, so no API key is required."
                )
              )
            : t(
                msg(
                  "Add Ditto as a custom connector on grok.com so Grok web and the Grok app can use your memory. OAuth handles sign-in, so no API key is required. Grok CLI's /mcps command opens this same page."
                )
              ),
          docsUrl: "https://docs.x.ai/grok/connectors",
          fields: [{ label: t(msg("URL")), value: getCurrentMCPURL() }],
          guidance: [
            {
              label: t(msg("Connector name")),
              value: "Ditto",
              copyable: false,
            },
            {
              label: t(msg("Type")),
              value: t(msg("Custom")),
              copyable: false,
            },
            { label: t(msg("Auth")), value: "OAuth", copyable: false },
          ],
          steps: [
            t(
              msg(
                "Open grok.com/connectors — the same page Grok CLI opens from /mcps."
              )
            ),
            t(msg("Choose New Connector, then Custom.")),
            t(
              msg(
                "Name it Ditto, paste the MCP URL, and complete the OAuth sign-in flow."
              )
            ),
          ],
          cta: {
            label: hasXAccount()
              ? t(msg("Manage Grok connectors"))
              : t(msg("Open Grok connectors")),
            url: GROK_CONNECTORS_URL,
          },
        },
        {
          id: "grok-cli",
          surfaceLabel: t(msg("CLI")),
          label: "Grok CLI",
          description: t(
            msg(
              "Register Ditto in Grok CLI over streamable HTTP. Grok opens a browser OAuth flow on first use, then stores the token locally."
            )
          ),
          docsUrl: "https://docs.x.ai/build/features/mcp-servers",
          fields: [],
          guidance: [
            { label: t(msg("Server name")), value: "ditto", copyable: false },
            {
              label: t(msg("Transport")),
              value: "http",
              copyable: false,
            },
            {
              label: t(msg("URL")),
              value: getCurrentMCPURL(),
              copyable: false,
            },
            { label: t(msg("Auth")), value: "OAuth", copyable: false },
          ],
          steps: [
            t(msg("Run the command below in a terminal.")),
            t(msg("Complete the browser OAuth flow on first use.")),
            t(
              msg(
                "Confirm Ditto appears in grok mcp list, or open /mcps in the TUI."
              )
            ),
          ],
          codeLabel: t(msg("Copy Grok CLI command")),
          code: grokCliCommand(),
          lang: "bash",
          advanced: {
            title: t(msg("Advanced: bearer-token fallback")),
            description: t(
              msg(
                "Use this only if OAuth is unavailable or you need a long-lived service token. Grok accepts a repeatable --header flag."
              )
            ),
            codeLabel: t(msg("Copy Grok CLI token command")),
            code: grokCliTokenCommand(),
            lang: "bash",
            needsApiKey: true,
            suggestedKeyName: "grok-cli",
          },
        },
      ],
    },
    {
      id: "opencode",
      label: "OpenCode",
      icon: SiOpencode,
      surfaces: [
        {
          id: "opencode",
          surfaceLabel: t(msg("CLI")),
          label: "OpenCode CLI",
          description: t(
            msg(
              "Register Ditto in OpenCode CLI and authenticate via OAuth. OpenCode manages the MCP server configuration automatically."
            )
          ),
          docsUrl: "https://opencode.ai/docs/cli/#add",
          fields: [],
          guidance: [
            { label: t(msg("Server name")), value: "ditto", copyable: false },
            { label: t(msg("Type")), value: "Remote (SSE)", copyable: false },
            {
              label: t(msg("URL")),
              value: getCurrentMCPURL(),
              copyable: false,
            },
            { label: t(msg("Auth")), value: "OAuth", copyable: false },
          ],
          steps: [
            t(msg("Run opencode mcp add and follow the interactive prompts.")),
            t(
              msg(
                "When asked for Name, enter ditto. For Type, select Remote (SSE). For URL, paste the Ditto MCP URL."
              )
            ),
            t(msg("Run opencode mcp auth ditto to authenticate with OAuth.")),
            t(msg("Confirm Ditto appears in opencode mcp list.")),
          ],
          codeLabel: t(msg("Copy OpenCode CLI command")),
          code: opencodeCliCommand(),
          lang: "bash",
          advanced: {
            title: t(msg("Advanced: bearer-token fallback")),
            description: t(
              msg(
                "Use this only if OAuth is unavailable or you need a long-lived service token. Add the Authorization header when prompted during mcp add."
              )
            ),
            codeLabel: t(msg("Copy OpenCode CLI token command")),
            code: opencodeCliTokenCommand(),
            lang: "bash",
            needsApiKey: true,
            suggestedKeyName: "opencode-cli",
          },
        },
      ],
    },
    {
      id: "cursor",
      label: "Cursor",
      icon: SiCursor,
      surfaces: [
        {
          id: "cursor",
          surfaceLabel: "Cursor",
          label: "Cursor",
          description: t(
            msg(
              "Add Ditto as a remote MCP server in Cursor. Use OAuth when Cursor prompts for authentication."
            )
          ),
          docsUrl: "https://cursor.com/docs/mcp",
          fields: [{ label: t(msg("URL")), value: getCurrentMCPURL() }],
          guidance: [
            { label: t(msg("Server name")), value: "ditto", copyable: false },
            {
              label: t(msg("Transport")),
              value: "Streamable HTTP",
              copyable: false,
            },
            { label: t(msg("Auth")), value: "OAuth", copyable: false },
          ],
          steps: [
            t(msg("Open Cursor Settings > MCP.")),
            t(msg("Add a new remote MCP server named Ditto.")),
            t(msg("Paste the Ditto MCP URL and complete the OAuth prompt.")),
          ],
          advanced: {
            title: t(msg("Advanced: token JSON config")),
            description: t(
              msg(
                "Use this only if OAuth is unavailable or you need a token-backed config file."
              )
            ),
            codeLabel: t(msg("Copy Cursor JSON")),
            code: cursorConfig(),
            lang: "json",
            needsApiKey: true,
            suggestedKeyName: "cursor",
          },
        },
      ],
    },
    {
      id: "antigravity",
      label: "Antigravity",
      icon: SiGemini,
      surfaces: [
        {
          id: "antigravity",
          surfaceLabel: "Antigravity",
          label: "Antigravity",
          description: t(
            msg(
              "Antigravity uses serverUrl for remote MCP servers, but the auth header is the same."
            )
          ),
          docsUrl: "https://antigravity.google/docs/mcp",
          fields: [],
          guidance: [
            {
              label: t(msg("Config path")),
              value: "~/.gemini/antigravity/mcp_config.json",
              copyable: false,
            },
            { label: "serverUrl", value: getCurrentMCPURL(), copyable: false },
            {
              label: t(msg("Header key")),
              value: "Authorization",
              copyable: false,
            },
            {
              label: t(msg("Header value")),
              value: bearerHeaderValue(),
              secret: !props.apiKey,
              copyable: false,
            },
          ],
          steps: [
            t(msg("Open the Antigravity MCP config file.")),
            t(msg("Paste the JSON below.")),
            t(msg("Restart Antigravity.")),
          ],
          codeLabel: t(msg("Copy Antigravity JSON")),
          code: antigravityConfig(),
          lang: "json",
          needsApiKey: true,
          suggestedKeyName: "antigravity",
        },
      ],
    },
  ]

  const activeProvider = () =>
    providers().find((provider) => provider.id === activeProviderId()) ??
    providers()[0]

  // The active surface within the active provider, defaulting to the first.
  const activeIntegration = () => {
    const provider = activeProvider()
    const selectedId = surfaceByProvider()[provider.id]
    return (
      provider.surfaces.find((surface) => surface.id === selectedId) ??
      provider.surfaces[0]
    )
  }

  const selectSurface = (surfaceId: string) =>
    setSurfaceByProvider((prev) => ({
      ...prev,
      [activeProvider().id]: surfaceId,
    }))

  const handleInlineCreate = (suggestedName: string) => {
    track("mcp_keys", {
      action: "create",
      context: `setup_${activeIntegration().id}`,
    })
    props.onCreateKeyInline?.(suggestedName)
  }

  const DocsButton: Component = () => (
    <Button
      as="a"
      href={activeIntegration().docsUrl}
      target="_blank"
      rel="noopener noreferrer"
      variant="outline"
      size="sm"
      class="h-8 shrink-0 px-2 text-xs"
    >
      <T>Docs</T>
      <ExternalLink class="h-3.5 w-3.5" />
    </Button>
  )

  const CreateKeyCta: Component<{ suggestedName: string }> = (ctaProps) => (
    <Show when={!props.apiKey && props.onCreateKeyInline}>
      <div class="flex items-center justify-between gap-3 rounded-md border border-dashed border-primary/40 bg-primary/5 px-3 py-2">
        <div class="min-w-0 text-xs">
          <div class="font-medium text-foreground">
            <T>Need an API key?</T>
          </div>
          <div class="text-muted-foreground">
            <T>We'll create one named</T>{" "}
            <code class="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
              {ctaProps.suggestedName}
            </code>{" "}
            <T>and plug it into the snippets below.</T>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          class="h-7 shrink-0 px-2 text-xs"
          onClick={() => handleInlineCreate(ctaProps.suggestedName)}
          disabled={props.isCreatingKey}
        >
          <Show
            when={props.isCreatingKey}
            fallback={
              <>
                <Plus class="h-3.5 w-3.5 mr-1" />
                <T>Create API key</T>
              </>
            }
          >
            <T>Creating...</T>
          </Show>
        </Button>
      </div>
    </Show>
  )

  return (
    <V2SettingsGroup
      title={<T>Setup Instructions</T>}
      bodyClass="min-w-0 max-w-full space-y-4 p-4"
    >
      <Show when={props.newlyCreatedKey}>
        {(key) => (
          <NewKeyDisplay
            apiKey={key()}
            onDismiss={() => props.onDismissNewKey?.()}
          />
        )}
      </Show>

      <div class="flex w-full min-w-0 max-w-full gap-2 overflow-x-auto pb-1">
        <For each={providers()}>
          {(provider) => (
            <button
              type="button"
              aria-pressed={
                activeProvider().id === provider.id ? "true" : "false"
              }
              class={cn(
                "flex min-w-max shrink-0 items-center gap-2 whitespace-nowrap rounded-md border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                activeProvider().id === provider.id
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-background hover:bg-muted"
              )}
              onClick={() => setActiveProviderId(provider.id)}
            >
              <Dynamic component={provider.icon} class="h-4 w-4 shrink-0" />
              {provider.label}
            </button>
          )}
        </For>
      </div>

      <div class="space-y-4">
        <Show
          when={activeProvider().surfaces.length > 1}
          fallback={
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 space-y-1">
                <div class="flex items-center gap-2">
                  <Dynamic
                    component={activeProvider().icon}
                    class="h-5 w-5 text-foreground"
                  />
                  <h4 class="text-sm font-semibold">
                    {activeIntegration().label}
                  </h4>
                </div>
                <p class="text-xs leading-5 text-muted-foreground">
                  {activeIntegration().description}
                </p>
              </div>
              <DocsButton />
            </div>
          }
        >
          {/* Full-width surface tabs double as the section heading, so no
                separate title is needed (avoids the duplicate-header look). */}
          <div class="space-y-3">
            <div
              role="group"
              aria-label={t(msg("{{provider}} surface"), {
                provider: activeProvider().label,
              })}
              class="flex min-w-0 max-w-full border-b border-border"
            >
              <For each={activeProvider().surfaces}>
                {(surface) => (
                  <button
                    type="button"
                    aria-pressed={
                      activeIntegration().id === surface.id ? "true" : "false"
                    }
                    class={cn(
                      "v2-mcp-surface-tab -mb-px flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-none border-b-2 bg-transparent px-2 py-2.5 text-center text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:min-h-0 sm:flex-none sm:px-4",
                      activeIntegration().id === surface.id
                        ? "border-primary text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground"
                    )}
                    onClick={() => selectSurface(surface.id)}
                  >
                    {surface.surfaceLabel}
                  </button>
                )}
              </For>
            </div>
            <div class="flex items-start justify-between gap-3">
              <p class="min-w-0 text-xs leading-5 text-muted-foreground">
                {activeIntegration().description}
              </p>
              <DocsButton />
            </div>
          </div>
        </Show>

        <ol class="space-y-1 text-xs leading-5 text-muted-foreground">
          <For each={activeIntegration().steps}>
            {(step, index) => (
              <li>
                <span class="mr-2 font-mono text-[11px] text-primary">
                  {index() + 1}.
                </span>
                {step}
              </li>
            )}
          </For>
        </ol>

        <Show when={activeIntegration().guidance?.length}>
          <div class="grid gap-2 md:grid-cols-2">
            <For each={activeIntegration().guidance}>
              {(field) => <CopyField {...field} />}
            </For>
          </div>
        </Show>

        <Show when={activeIntegration().fields.length > 0}>
          <div class="space-y-2">
            <div class="text-xs font-medium text-muted-foreground">
              <T>Copy these values</T>
            </div>
            <div class="grid gap-2 md:grid-cols-2">
              <For each={activeIntegration().fields}>
                {(field) => <CopyField {...field} />}
              </For>
            </div>
          </div>
        </Show>

        <Show when={activeIntegration().cta}>
          {(cta) => (
            <Button
              as="a"
              href={cta().url}
              target="_blank"
              rel="noopener noreferrer"
              variant="outline"
              size="sm"
              class="h-11 w-full justify-center px-3 text-xs sm:h-8 sm:w-auto"
            >
              {cta().label}
              <ExternalLink class="h-3.5 w-3.5" />
            </Button>
          )}
        </Show>

        <Show when={activeIntegration().code}>
          {(code) => (
            <div class="space-y-2">
              <div class="text-xs font-medium text-muted-foreground">
                {activeIntegration().codeLabel}
              </div>
              <CodeBlock
                code={code()}
                label={activeIntegration().codeLabel}
                lang={activeIntegration().lang}
              />
            </div>
          )}
        </Show>

        <Show
          when={
            activeIntegration().needsApiKey &&
            activeIntegration().suggestedKeyName
          }
        >
          <CreateKeyCta
            suggestedName={activeIntegration().suggestedKeyName ?? "ditto"}
          />
        </Show>

        <Show when={activeIntegration().advanced}>
          {(advanced) => (
            <details class="rounded-md border p-3">
              <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
                {advanced().title}
              </summary>
              <p class="mt-2 text-xs leading-5 text-muted-foreground">
                {advanced().description}
              </p>
              <Show when={advanced().fields?.length}>
                <div class="mt-3 grid gap-2 md:grid-cols-2">
                  <For each={advanced().fields}>
                    {(field) => <CopyField {...field} />}
                  </For>
                </div>
              </Show>
              <div class="mt-3 space-y-2">
                <div class="text-xs font-medium text-muted-foreground">
                  {advanced().codeLabel}
                </div>
                <CodeBlock
                  code={advanced().code}
                  label={advanced().codeLabel}
                  lang={advanced().lang}
                />
              </div>
              <Show
                when={advanced().needsApiKey && advanced().suggestedKeyName}
              >
                <div class="mt-3">
                  <CreateKeyCta
                    suggestedName={advanced().suggestedKeyName ?? "ditto"}
                  />
                </div>
              </Show>
            </details>
          )}
        </Show>
      </div>
    </V2SettingsGroup>
  )
}

const MCPKeysTabContent: Component<{ autoOpenCreate?: boolean }> = (props) => {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const activeKgID = useActiveGraphKgID()
  const keysQuery = useMCPKeysList()
  const createKeyMutation = useCreateMCPKey()
  const revokeKeyMutation = useRevokeMCPKey()
  const { showConfirmationDialog } = useConfirmationDialog()

  const autoRoutingEnabled = useFeature("mcp_auto_routing")
  const [preferAutomatic, setPreferAutomatic] = createSignal(true)
  const autoRouting = () => autoRoutingEnabled() && preferAutomatic()
  const [newKeyName, setNewKeyName] = createSignal("")
  // Where the key writes (agent), how long it lives and its session cooldown —
  // the same connection fields the OAuth consent screen offers.
  const [connection, setConnection] = createSignal<AgentConnectionValue>(
    defaultAgentConnectionValue({ duration: "never" })
  )
  const [showCreateForm, setShowCreateForm] = createSignal(
    !!props.autoOpenCreate
  )
  // Only the create-key form shows the agent picker, so the agents query runs
  // once that form is open: a cold query on the always-mounted tab would put
  // the settings panel through a pending state (and a scroll reset) on load.
  const agentsQuery = useChatAgents({ enabled: showCreateForm })
  const [agentRecords, setAgentRecords] = createStore<{
    items: NonNullable<typeof agentsQuery.data>["agents"]
  }>({ items: [] })
  const [agentsResolved, setAgentsResolved] = createSignal(false)
  const agents = () => (agentsResolved() ? agentRecords.items : undefined)
  const [newlyCreatedKey, setNewlyCreatedKey] = createSignal<string | null>(
    null
  )
  // Where the key was created from, so the confirmation banner renders in the
  // same container the user acted in: "manual" -> Manage API Keys card,
  // "inline" -> Setup Instructions card. See #1509.
  const [keyCreationSource, setKeyCreationSource] = createSignal<
    "manual" | "inline" | null
  >(null)
  const [keysExpanded, setKeysExpanded] = createSignal(!!props.autoOpenCreate)
  const [keyRecords, setKeyRecords] = createStore<{
    items: MCPAPIKeyListItem[]
  }>({ items: [] })
  const [keysResolved, setKeysResolved] = createSignal(false)
  let dataUID = auth.user()?.uid
  let dataKgID = activeKgID()

  createEffect(
    () => [
      auth.user()?.uid,
      activeKgID(),
      keysQuery.dataUpdatedAt,
      agentsQuery.dataUpdatedAt,
      keysQuery.error,
      agentsQuery.error,
      keysQuery.isSuccess,
      agentsQuery.isSuccess,
      keysQuery.isPlaceholderData,
      agentsQuery.isPlaceholderData,
    ],
    () => {
      const uid = auth.user()?.uid
      const kgID = activeKgID()
      void keysQuery.dataUpdatedAt
      void agentsQuery.dataUpdatedAt
      const keysError = keysQuery.error
      const agentsError = agentsQuery.error
      if (kgID !== dataKgID) {
        dataKgID = kgID
        setAgentRecords((state) => {
          state.items = []
        })
        setAgentsResolved(false)
        setConnection(defaultAgentConnectionValue({ duration: "never" }))
      }
      if (
        !uid ||
        uid !== dataUID ||
        hasErrorStatus(keysError, 401) ||
        hasErrorStatus(keysError, 403) ||
        hasErrorStatus(agentsError, 401) ||
        hasErrorStatus(agentsError, 403)
      ) {
        dataUID = uid
        setKeyRecords((state) => {
          state.items = []
        })
        setAgentRecords((state) => {
          state.items = []
        })
        setKeysResolved(false)
        setAgentsResolved(false)
        setNewKeyName("")
        setConnection(defaultAgentConnectionValue({ duration: "never" }))
        setShowCreateForm(false)
        setNewlyCreatedKey(null)
        setKeyCreationSource(null)
        if (
          !uid ||
          hasErrorStatus(keysError, 401) ||
          hasErrorStatus(keysError, 403) ||
          hasErrorStatus(agentsError, 401) ||
          hasErrorStatus(agentsError, 403)
        )
          return
      }
      const keysData = uid
        ? queryClient.getQueryData<NonNullable<typeof keysQuery.data>>([
            "mcpKeys",
            uid,
          ])
        : undefined
      const agentsData = uid
        ? queryClient.getQueryData<NonNullable<typeof agentsQuery.data>>([
            CHAT_AGENTS_QUERY_KEY,
            activeKgID() ?? "",
            uid,
          ])
        : undefined
      if (keysQuery.isSuccess && !keysQuery.isPlaceholderData && keysData) {
        setKeyRecords((state) => {
          reconcile(keysData.keys ?? [], (item) => item.id)(state.items)
        })
        setKeysResolved(true)
      }
      if (
        agentsQuery.isSuccess &&
        !agentsQuery.isPlaceholderData &&
        agentsData
      ) {
        setAgentRecords((state) => {
          reconcile(agentsData.agents ?? [], (item) => item.id)(state.items)
        })
        setAgentsResolved(true)
      }
    }
  )

  const dismissNewKey = () => {
    setNewlyCreatedKey(null)
    setKeyCreationSource(null)
  }

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let newKeyNameInputRef: HTMLInputElement | undefined

  // Auto-expand the keys card whenever a key was just created so the list
  // (and the dismissable banner above) stay in sync.
  createEffect(
    () => newlyCreatedKey(),
    () => {
      if (newlyCreatedKey()) {
        setKeysExpanded(true)
      }
    }
  )

  // Focus the name input when the create form opens.
  createEffect(
    () => showCreateForm(),
    () => {
      if (showCreateForm() && newKeyNameInputRef) {
        newKeyNameInputRef.focus()
      }
    }
  )

  const activeKeys = () => {
    return keyRecords.items.filter((k) => !k.revokedAt)
  }

  const handleCreateKey = async () => {
    const name = newKeyName().trim() || undefined
    const conn = connection()
    if (!autoRouting() && !agentConnectionValueValid(conn)) return
    try {
      track("mcp_keys", { action: "create" })
      let agentId: string | undefined = autoRouting() ? undefined : conn.agentId
      if (!autoRouting() && conn.agentId === NEW_AGENT_ID) {
        const created = await createChatAgent({
          name: conn.newAgentName.trim(),
        })
        if (created.err || !created.ok) {
          throw created.err ?? new Error("Failed to create agent")
        }
        agentId = created.ok.id
      }
      const result = await createKeyMutation.mutate({
        name,
        expiresIn: conn.duration,
        agentId,
        sessionCooldownSeconds: autoRouting()
          ? undefined
          : conn.cooldownSeconds,
      })
      if (result.key) {
        setKeyCreationSource("manual")
        setNewlyCreatedKey(result.key)
      }
      setNewKeyName("")
      setConnection(defaultAgentConnectionValue({ duration: "never" }))
      setShowCreateForm(false)
    } catch {
      // Error handled by mutation hook
    }
  }

  const handleRevokeKey = (keyItem: MCPAPIKeyListItem) => {
    const keyName = getMCPKeyDisplayName(keyItem.name)
    showConfirmationDialog({
      title: t(msg("Revoke API Key")),
      content: t(
        msg(
          'Are you sure you want to revoke "{{name}}"? Any MCP clients using it will lose access immediately.'
        ),
        { name: keyName }
      ),
      confirmLabel: t(msg("Revoke")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        track("mcp_keys", { action: "revoke" })
        revokeKeyMutation.mutate({ id: keyItem.id, name: keyItem.name })
      },
      variant: "destructive",
    })
  }

  const handleCreateKeyInline = async (name: string) => {
    try {
      track("mcp_keys", { action: "create", context: `inline_${name}` })
      const result = await createKeyMutation.mutate(name)
      if (result.key) {
        setKeyCreationSource("inline")
        setNewlyCreatedKey(result.key)
      }
    } catch {
      // Error handled by mutation hook
    }
  }

  return (
    <Switch>
      <Match when={auth.isLoading()}>
        <V2SettingsGroup
          title={<Skeleton class="h-6 w-32" />}
          bodyClass="space-y-4 p-4"
        >
          <Skeleton class="h-12 w-full" />
          <Skeleton class="h-12 w-full" />
        </V2SettingsGroup>
      </Match>
      <Match when={!auth.user()}>
        <V2SettingsGroup title={<T>API keys</T>}>
          <V2SettingsEmpty
            icon={<Key class="h-5 w-5" />}
            title={<T>Sign in required</T>}
            description={<T>Please log in to manage your MCP API keys.</T>}
          />
        </V2SettingsGroup>
      </Match>
      <Match when={auth.user()}>
        <div class="min-w-0 max-w-full space-y-6">
          <MCPCleanupCard />
          {/* Setup Instructions — expanded by default, primary view */}
          <SetupInstructions
            apiKey={newlyCreatedKey() || undefined}
            newlyCreatedKey={
              keyCreationSource() === "inline" ? newlyCreatedKey() : null
            }
            onDismissNewKey={dismissNewKey}
            onCreateKeyInline={handleCreateKeyInline}
            isCreatingKey={createKeyMutation.isPending}
          />

          {/* Manage API Keys — collapsed by default, used for revoke + manual create */}
          <V2SettingsDisclosure
            open={keysExpanded()}
            onOpenChange={setKeysExpanded}
            label={t(msg("Toggle API key management"))}
            title={<T>Manage API Keys</T>}
            description={
              <T>View and revoke keys, or create a custom-named one.</T>
            }
            icon={<Key class="h-4 w-4" />}
            action={
              <span class="flex items-center gap-2">
                <Show when={keysExpanded() && !showCreateForm()}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowCreateForm(true)}
                  >
                    <Plus class="h-4 w-4 mr-1" />
                    <T>Create Key</T>
                  </Button>
                </Show>
                <Show when={keysExpanded() && showCreateForm()}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowCreateForm(false)}
                  >
                    <T>Cancel</T>
                  </Button>
                </Show>
              </span>
            }
            contentClass="space-y-4 p-4"
          >
            {/* Create Form */}
            <Show when={showCreateForm()}>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleCreateKey()
                }}
                class="space-y-4 rounded-lg border border-border/60 p-3"
              >
                <div class="flex items-center gap-2">
                  <Input
                    ref={newKeyNameInputRef}
                    placeholder={t(msg("Key name (optional)"))}
                    aria-label={t(msg("API key name"))}
                    value={newKeyName()}
                    onInput={(e) => setNewKeyName(e.currentTarget.value)}
                    class="h-9"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={
                      createKeyMutation.isPending ||
                      (!autoRouting() &&
                        !agentConnectionValueValid(connection()))
                    }
                  >
                    <Show
                      when={createKeyMutation.isPending}
                      fallback={<T>Create</T>}
                    >
                      <T>Creating...</T>
                    </Show>
                  </Button>
                </div>
                <Show when={autoRoutingEnabled()}>
                  <label class="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={preferAutomatic()}
                      onChange={(e) =>
                        setPreferAutomatic(e.currentTarget.checked)
                      }
                    />
                    <T>Automatically organize saved memories</T>
                  </label>
                  <p class="text-xs text-muted-foreground">
                    <T>
                      Related work stays together in MCP sessions. A new agent
                      is created when needed.
                    </T>
                  </p>
                </Show>
                <AgentConnectionForm
                  showAgent={!autoRouting()}
                  showCooldown={!autoRouting()}
                  idPrefix="mcp-key"
                  value={connection()}
                  onChange={setConnection}
                  agents={agents()}
                  hideName
                />
              </form>
            </Show>

            {/* Newly created key confirmation — shown here, in the same
                    container the user created it from (see #1509). */}
            <Show when={keyCreationSource() === "manual" && newlyCreatedKey()}>
              {(key) => (
                <NewKeyDisplay apiKey={key()} onDismiss={dismissNewKey} />
              )}
            </Show>

            {/* Keys List */}
            <Switch
              fallback={
                <Show when={!showCreateForm()}>
                  <V2SettingsEmpty
                    icon={<Key class="h-5 w-5" />}
                    title={<T>No API keys yet</T>}
                    description={
                      <T>Create one to connect legacy MCP clients to Ditto</T>
                    }
                  />
                </Show>
              }
            >
              <Match when={!keysResolved() && keysQuery.isPending}>
                <div class="space-y-2">
                  <Skeleton class="h-12 w-full" />
                  <Skeleton class="h-12 w-full" />
                </div>
              </Match>
              <Match when={keysQuery.isError && activeKeys().length === 0}>
                <ErrorState
                  title={t(msg("Couldn't load your API keys"))}
                  message={t(
                    msg(
                      "Something went wrong fetching your API keys. Check your connection and try again."
                    )
                  )}
                  onRetry={() => keysQuery.refetch()}
                />
              </Match>
              <Match when={activeKeys().length > 0}>
                <div class="space-y-2">
                  <For each={activeKeys()}>
                    {(keyItem) => (
                      <KeyRow keyItem={keyItem} onRevoke={handleRevokeKey} />
                    )}
                  </For>
                </div>
              </Match>
            </Switch>
          </V2SettingsDisclosure>
        </div>
      </Match>
    </Switch>
  )
}

export default MCPKeysTabContent

import {
  Check,
  ChevronDown,
  ClipboardCopy,
  ExternalLink,
  Key,
  Plus,
  Trash2,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createSignal,
  createUniqueId,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { useQueryClient } from "@tanstack/solid-query"
import { MCPAPIKeyListItem } from "@/api/mcpKeys"
import {
  AgentConnectionForm,
  type AgentConnectionValue,
  defaultAgentConnectionValue,
} from "@/components/agents/AgentConnectionForm"
import NewKeyDisplay from "@/components/MCPKeys/NewKeyDisplay"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  SettingsDisclosure,
  SettingsEmpty,
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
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
  SiCodex,
  SiCursor,
  SiGemini,
  SiGrok,
  SiOpenai,
  SiOpencode,
} from "@/lib/brand-icons"
import { getCurrentMCPURL } from "@/lib/mcpUrls"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"
import "./MCPKeysTabContent.css"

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

function useTransientCopied(durationMs = 2000) {
  const [copied, setCopied] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => {
    if (timer !== undefined) clearTimeout(timer)
  })

  const markCopied = () => {
    if (timer !== undefined) clearTimeout(timer)
    setCopied(true)
    timer = setTimeout(() => {
      setCopied(false)
      timer = undefined
    }, durationMs)
  }

  return { copied, markCopied }
}

const KeyRow: Component<{
  keyItem: MCPAPIKeyListItem
  onRevoke: (keyItem: MCPAPIKeyListItem) => void
}> = (props) => {
  const t = useT()
  const isRevoked = () => !!props.keyItem.revokedAt

  return (
    <SettingsRow
      class={cn("settings-row-compact-action", isRevoked() && "opacity-50")}
      icon={<Key class="h-4 w-4" />}
      title={
        <span class="flex items-center gap-2">
          <span>{props.keyItem.name || t(msg("Unnamed key"))}</span>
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
              name: props.keyItem.name || t(msg("Unnamed key")),
            })}
          >
            <Trash2 class="h-4 w-4" />
          </Button>
        </Show>
      }
    />
  )
}

const MCPServerURLHero: Component = () => {
  const t = useT()
  const headingId = createUniqueId()
  const { copied, markCopied } = useTransientCopied(2200)
  const mcpURL = () => getCurrentMCPURL()

  const handleCopyURL = async () => {
    if (await copyTextToClipboard(mcpURL())) {
      track("mcp_keys", { action: "copy", context: "mcp_url" })
      markCopied()
    } else {
      toast.error(t(msg("Failed to copy to clipboard")))
    }
  }

  return (
    <section
      class="mcp-url-hero"
      aria-labelledby={headingId}
      data-testid="mcp-url-hero"
    >
      <div class="mcp-url-hero-head">
        <h3 id={headingId} class="mcp-url-hero-title">
          <T>MCP Server URL</T>
        </h3>
        <p class="mcp-url-hero-subtitle">
          <T>
            Paste this URL into any app that supports MCP. OAuth handles
            sign-in, so most apps need no API key.
          </T>
        </p>
      </div>

      <div class="mcp-url-hero-bar" data-copied={copied() ? "true" : "false"}>
        <code class="mcp-url-hero-code" data-testid="mcp-server-url">
          {mcpURL()}
        </code>
        <button
          type="button"
          class="mcp-url-copy-btn"
          data-copied={copied() ? "true" : "false"}
          data-testid="mcp-copy-url-button"
          onClick={handleCopyURL}
          aria-label={
            copied() ? t(msg("Copied MCP URL")) : t(msg("Copy MCP URL"))
          }
        >
          <Show
            when={copied()}
            fallback={
              <>
                <ClipboardCopy class="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  <T>Copy URL</T>
                </span>
              </>
            }
          >
            <Check class="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <T>Copied</T>
            </span>
          </Show>
        </button>
      </div>

      <dl class="mcp-url-specs">
        <div class="mcp-url-spec">
          <dt>
            <T>Name</T>
          </dt>
          <dd>Ditto</dd>
        </div>
        <div class="mcp-url-spec">
          <dt>
            <T>Transport</T>
          </dt>
          <dd>Streamable HTTP</dd>
        </div>
        <div class="mcp-url-spec">
          <dt>
            <T>Auth</T>
          </dt>
          <dd>OAuth</dd>
        </div>
      </dl>

      <span class="sr-only" aria-live="polite">
        <Show when={copied()}>
          <T>MCP URL copied to clipboard</T>
        </Show>
      </span>
    </section>
  )
}

// Simple syntax highlighter for JSON, TOML, and bash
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
  const { copied, markCopied } = useTransientCopied(2000)

  const handleCopy = async () => {
    if (await copyTextToClipboard(props.code)) {
      markCopied()
    } else {
      toast.error(t(msg("Failed to copy to clipboard")))
    }
  }

  const highlightedCode = () => {
    if (props.lang) {
      return highlightCode(props.code, props.lang)
    }
    return props.code
  }

  return (
    <div class="mcp-code-block">
      <div class="mcp-code-block-header">
        <span class="mcp-code-block-label">
          {props.label || t(msg("Snippet"))}
        </span>
        <button
          type="button"
          class="mcp-inline-copy-btn"
          data-copied={copied() ? "true" : "false"}
          onClick={handleCopy}
          aria-label={props.label || t(msg("Copy code"))}
        >
          <Show
            when={copied()}
            fallback={
              <>
                <ClipboardCopy
                  class="h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  <T>Copy</T>
                </span>
              </>
            }
          >
            <Check class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              <T>Copied</T>
            </span>
          </Show>
        </button>
      </div>
      <pre data-v2-code-syntax class="mcp-code-block-pre">
        <Show when={props.lang} fallback={<span>{props.code}</span>}>
          <code innerHTML={highlightedCode()} />
        </Show>
      </pre>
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
  const { copied, markCopied } = useTransientCopied(2000)
  const copyable = () => props.copyable !== false

  const handleCopy = async () => {
    if (await copyTextToClipboard(props.value)) {
      markCopied()
    } else {
      toast.error(t(msg("Failed to copy to clipboard")))
    }
  }

  return (
    <div class="mcp-copy-field">
      <span class="settings-field-label text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {props.label}
      </span>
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
        <div class="mcp-copy-field-row">
          <code class={cn("mcp-copy-field-value", props.secret && "is-secret")}>
            {props.value}
          </code>
          <button
            type="button"
            class="mcp-inline-copy-btn"
            data-copied={copied() ? "true" : "false"}
            onClick={handleCopy}
            aria-label={t(msg("Copy {{label}}"), { label: props.label })}
          >
            <Show
              when={copied()}
              fallback={
                <>
                  <ClipboardCopy
                    class="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    <T>Copy</T>
                  </span>
                </>
              }
            >
              <Check class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                <T>Copied</T>
              </span>
            </Show>
          </button>
        </div>
      </Show>
      <Show when={props.hint}>
        <p class="text-xs leading-4 text-muted-foreground">{props.hint}</p>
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
  /** Provider-specific copyable values beyond the primary MCP URL hero. */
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

const SetupDocsButton: Component<{ href: string }> = (props) => (
  <Button
    as="a"
    href={props.href}
    target="_blank"
    rel="noopener noreferrer"
    variant="outline"
    size="sm"
    class="h-8 shrink-0 px-2.5 text-xs"
  >
    <T>Docs</T>
    <ExternalLink class="h-3.5 w-3.5" />
  </Button>
)

const SetupCreateKeyCta: Component<{
  suggestedName: string
  visible: boolean
  isCreatingKey?: boolean
  onCreate: (suggestedName: string) => void
}> = (props) => (
  <Show when={props.visible}>
    <div class="mcp-key-cta">
      <div class="min-w-0 text-xs">
        <div class="font-medium text-foreground">
          <T>Need an API key?</T>
        </div>
        <div class="text-muted-foreground">
          <T>We'll create one named</T>{" "}
          <code class="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
            {props.suggestedName}
          </code>{" "}
          <T>and plug it into the snippets below.</T>
        </div>
      </div>
      <Button
        variant="outline"
        size="sm"
        class="h-8 shrink-0 px-3 text-xs"
        onClick={() => props.onCreate(props.suggestedName)}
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

const GROK_CONNECTORS_URL = "https://grok.com/connectors"
// Where OpenAI's custom MCP server guide starts: Plugins, then + and Add
// custom MCP server (developers.openai.com/api/docs/guides/custom-mcp-server).
const CHATGPT_PLUGINS_URL = "https://chatgpt.com/plugins"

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

  // Integrations grouped by provider. Multi-surface providers (Claude, Codex,
  // Grok) render a secondary segmented control; single-surface providers show
  // the detail directly. Provider order is OAuth-first / most-common-first.
  // The canonical MCP URL lives in the hero above so OAuth URL-only guides stay
  // focused on app-specific steps and settings.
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
          fields: [],
          guidance: [
            {
              label: t(msg("Connector name")),
              value: "Ditto",
              copyable: false,
            },
            { label: t(msg("Auth")), value: "OAuth", copyable: false },
          ],
          steps: [
            t(msg("Open Claude.ai Settings > Connectors.")),
            t(msg("Choose Add custom connector.")),
            t(
              msg(
                "Paste the Ditto MCP URL above and complete the OAuth sign-in flow."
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
          fields: [],
          guidance: [
            {
              label: t(msg("Connector name")),
              value: "Ditto",
              copyable: false,
            },
            { label: t(msg("Auth")), value: "OAuth", copyable: false },
          ],
          steps: [
            t(msg("Open Claude Desktop Settings > Connectors.")),
            t(msg("Choose MCP, then add a custom connector.")),
            t(msg("Paste the Ditto MCP URL above and sign in with OAuth.")),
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
      // ChatGPT reaches Ditto as a custom MCP server it signs in to with
      // OAuth (DITTO-2652). There is no key or config file to hand over, so
      // the steps follow ChatGPT's own screens.
      id: "chatgpt",
      label: "ChatGPT",
      icon: SiOpenai,
      surfaces: [
        {
          id: "chatgpt",
          surfaceLabel: "ChatGPT",
          label: "ChatGPT",
          description: t(
            msg(
              "Add Ditto to ChatGPT on the web as a custom MCP server. OAuth handles sign-in, so no API key is required. Availability depends on your ChatGPT plan: some plans only let ChatGPT read your memories, and workspaces may need an admin to add Ditto."
            )
          ),
          docsUrl:
            "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt",
          fields: [],
          guidance: [
            { label: t(msg("Name")), value: "Ditto", copyable: false },
            { label: t(msg("Auth")), value: "OAuth", copyable: false },
          ],
          steps: [
            t(
              msg(
                "Open ChatGPT Plugins on the web, select +, then Add custom MCP server."
              )
            ),
            t(
              msg(
                "Name it Ditto, paste the Ditto MCP URL above as the Server URL, and choose OAuth."
              )
            ),
            t(
              msg(
                "Select I understand and want to continue, then Create as a plugin."
              )
            ),
            t(
              msg(
                "Install the plugin and sign in to Ditto when asked. Then type @ in a chat and pick Ditto."
              )
            ),
          ],
          cta: {
            label: t(msg("Open ChatGPT Plugins")),
            url: CHATGPT_PLUGINS_URL,
          },
        },
      ],
    },
    {
      id: "codex",
      label: "Codex",
      icon: SiCodex,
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
                "Choose Integrations & MCP > Add custom MCP. Name it Ditto, select Streamable HTTP, and paste the MCP URL above."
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
          fields: [],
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
                "Name it Ditto, paste the MCP URL above, and complete the OAuth sign-in flow."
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
            { label: t(msg("Auth")), value: "OAuth", copyable: false },
          ],
          steps: [
            t(msg("Run opencode mcp add and follow the interactive prompts.")),
            t(
              msg(
                "When asked for Name, enter ditto. For Type, select Remote (SSE). For URL, paste the Ditto MCP URL above."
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
          fields: [],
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
            t(
              msg(
                "Paste the Ditto MCP URL above and complete the OAuth prompt."
              )
            ),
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

  return (
    <SettingsGroup
      title={<T>Setup instructions</T>}
      description={
        <T>
          Pick an AI app below for step-by-step instructions, CLI commands, or
          API-key config.
        </T>
      }
      bodyClass="mcp-setup-body"
    >
      <Show when={props.newlyCreatedKey}>
        {(key) => (
          <NewKeyDisplay
            apiKey={key()}
            onDismiss={() => props.onDismissNewKey?.()}
          />
        )}
      </Show>

      <div
        class="mcp-provider-strip"
        role="group"
        aria-label={t(msg("AI app setup guides"))}
      >
        <For each={providers()}>
          {(provider) => (
            <button
              type="button"
              aria-pressed={
                activeProvider().id === provider.id ? "true" : "false"
              }
              class="mcp-provider-tab"
              onClick={() => setActiveProviderId(provider.id)}
            >
              <Dynamic
                component={provider.icon}
                class="h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              {provider.label}
            </button>
          )}
        </For>
      </div>

      <div class="mcp-guide-panel">
        <Show
          when={activeProvider().surfaces.length > 1}
          fallback={
            <div class="mcp-guide-header">
              <div class="min-w-0 space-y-1.5">
                <div class="mcp-guide-title-row">
                  <Dynamic
                    component={activeProvider().icon}
                    class="h-5 w-5 shrink-0 text-foreground"
                    aria-hidden="true"
                  />
                  <h4 class="mcp-guide-title">{activeIntegration().label}</h4>
                </div>
                <p class="mcp-guide-description">
                  {activeIntegration().description}
                </p>
              </div>
              <SetupDocsButton href={activeIntegration().docsUrl} />
            </div>
          }
        >
          {/* Full-width surface tabs double as the section heading, so no
              separate title is needed (avoids the duplicate-header look). */}
          <div class="space-y-3.5">
            <div
              role="group"
              aria-label={t(msg("{{provider}} surface"), {
                provider: activeProvider().label,
              })}
              class="mcp-surface-tabs"
            >
              <For each={activeProvider().surfaces}>
                {(surface) => (
                  <button
                    type="button"
                    aria-pressed={
                      activeIntegration().id === surface.id ? "true" : "false"
                    }
                    class={cn(
                      "mcp-surface-tab -mb-px flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-none border-b-2 bg-transparent px-2 py-2.5 text-center text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:min-h-0 sm:flex-none sm:px-4",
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
            <div class="mcp-guide-header">
              <p class="mcp-guide-description">
                {activeIntegration().description}
              </p>
              <SetupDocsButton href={activeIntegration().docsUrl} />
            </div>
          </div>
        </Show>

        <ol class="mcp-steps">
          <For each={activeIntegration().steps}>
            {(step, index) => (
              <li class="mcp-step">
                <span class="mcp-step-num" aria-hidden="true">
                  {index() + 1}
                </span>
                <span>{step}</span>
              </li>
            )}
          </For>
        </ol>

        <Show when={activeIntegration().guidance?.length}>
          <dl class="mcp-guidance-strip">
            <For each={activeIntegration().guidance}>
              {(field) => (
                <div class="mcp-guidance-item">
                  <dt>{field.label}</dt>
                  <dd class={cn(field.secret && "text-muted-foreground")}>
                    {field.value}
                    <Show when={field.hint}>
                      <p class="mcp-guidance-hint">{field.hint}</p>
                    </Show>
                  </dd>
                </div>
              )}
            </For>
          </dl>
        </Show>

        <Show when={activeIntegration().fields.length > 0}>
          <div class="mcp-copy-fields-section">
            <div class="mcp-copy-fields-heading">
              <T>Copy these values</T>
            </div>
            <div class="grid gap-3 md:grid-cols-2">
              <For each={activeIntegration().fields}>
                {(field) => <CopyField {...field} />}
              </For>
            </div>
          </div>
        </Show>

        <Show when={activeIntegration().cta}>
          {(cta) => (
            <div>
              <Button
                as="a"
                href={cta().url}
                target="_blank"
                rel="noopener noreferrer"
                variant="outline"
                size="sm"
                class="h-11 w-full justify-center px-3.5 text-xs sm:h-9 sm:w-auto"
              >
                {cta().label}
                <ExternalLink class="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </Show>

        <Show when={activeIntegration().code}>
          {(code) => (
            <CodeBlock
              code={code()}
              label={activeIntegration().codeLabel}
              lang={activeIntegration().lang}
            />
          )}
        </Show>

        <Show
          when={
            activeIntegration().needsApiKey &&
            activeIntegration().suggestedKeyName
          }
        >
          <SetupCreateKeyCta
            suggestedName={activeIntegration().suggestedKeyName ?? "ditto"}
            visible={!props.apiKey && !!props.onCreateKeyInline}
            isCreatingKey={props.isCreatingKey}
            onCreate={handleInlineCreate}
          />
        </Show>

        <Show when={activeIntegration().advanced}>
          {(advanced) => (
            <details class="mcp-advanced-details">
              <summary class="mcp-advanced-summary">
                <span>{advanced().title}</span>
                <ChevronDown
                  class="mcp-advanced-chevron h-4 w-4"
                  aria-hidden="true"
                />
              </summary>
              <div class="mcp-advanced-body">
                <p class="mcp-guide-description">{advanced().description}</p>
                <Show when={advanced().fields?.length}>
                  <div class="grid gap-3 md:grid-cols-2">
                    <For each={advanced().fields}>
                      {(field) => <CopyField {...field} />}
                    </For>
                  </div>
                </Show>
                <CodeBlock
                  code={advanced().code}
                  label={advanced().codeLabel}
                  lang={advanced().lang}
                />
                <Show
                  when={advanced().needsApiKey && advanced().suggestedKeyName}
                >
                  <SetupCreateKeyCta
                    suggestedName={advanced().suggestedKeyName ?? "ditto"}
                    visible={!props.apiKey && !!props.onCreateKeyInline}
                    isCreatingKey={props.isCreatingKey}
                    onCreate={handleInlineCreate}
                  />
                </Show>
              </div>
            </details>
          )}
        </Show>
      </div>
    </SettingsGroup>
  )
}

const MCPKeysTabContent: Component<{ autoOpenCreate?: boolean }> = (props) => {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const keysQuery = useMCPKeysList()
  const createKeyMutation = useCreateMCPKey()
  const revokeKeyMutation = useRevokeMCPKey()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [newKeyName, setNewKeyName] = createSignal("")
  // New personal keys always organize automatically; only expiry is chosen.
  const [connection, setConnection] = createSignal<AgentConnectionValue>(
    defaultAgentConnectionValue({ duration: "never" })
  )
  const [showCreateForm, setShowCreateForm] = createSignal(
    !!props.autoOpenCreate
  )
  const [newlyCreatedKey, setNewlyCreatedKey] = createSignal<string | null>(
    null
  )
  // Where the key was created from, so the confirmation banner renders in the
  // same container the user acted in: "manual" -> Manage API keys card,
  // "inline" -> Setup instructions card. See #1509.
  const [keyCreationSource, setKeyCreationSource] = createSignal<
    "manual" | "inline" | null
  >(null)
  const [keysExpanded, setKeysExpanded] = createSignal(!!props.autoOpenCreate)
  const [keyRecords, setKeyRecords] = createStore<{
    items: MCPAPIKeyListItem[]
  }>({ items: [] })
  const [keysResolved, setKeysResolved] = createSignal(false)
  let dataUID = auth.user()?.uid

  createEffect(
    () => [
      auth.user()?.uid,
      keysQuery.dataUpdatedAt,
      keysQuery.error,
      keysQuery.isSuccess,
      keysQuery.isPlaceholderData,
    ],
    () => {
      const uid = auth.user()?.uid
      const keysError = keysQuery.error
      if (
        !uid ||
        uid !== dataUID ||
        hasErrorStatus(keysError, 401) ||
        hasErrorStatus(keysError, 403)
      ) {
        dataUID = uid
        setKeyRecords((state) => {
          state.items = []
        })
        setKeysResolved(false)
        setNewKeyName("")
        setConnection(defaultAgentConnectionValue({ duration: "never" }))
        setShowCreateForm(false)
        setNewlyCreatedKey(null)
        setKeyCreationSource(null)
        if (
          !uid ||
          hasErrorStatus(keysError, 401) ||
          hasErrorStatus(keysError, 403)
        )
          return
      }
      const keysData = uid
        ? queryClient.getQueryData<NonNullable<typeof keysQuery.data>>([
            "mcpKeys",
            uid,
          ])
        : undefined
      if (keysQuery.isSuccess && !keysQuery.isPlaceholderData && keysData) {
        setKeyRecords((state) => {
          reconcile(keysData.keys ?? [], (item) => item.id)(state.items)
        })
        setKeysResolved(true)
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
    try {
      track("mcp_keys", { action: "create" })
      const result = await createKeyMutation.mutate({
        name,
        expiresIn: conn.duration,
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
      title: t(msg("Revoke API key")),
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
      track("mcp_keys", { action: "create", context: "inline" })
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
        <SettingsGroup
          title={<Skeleton class="h-6 w-32" />}
          bodyClass="space-y-4 p-4"
        >
          <Skeleton class="h-16 w-full" />
          <Skeleton class="h-12 w-full" />
        </SettingsGroup>
      </Match>
      <Match when={!auth.user()}>
        <SettingsGroup title={<T>API keys</T>}>
          <SettingsEmpty
            icon={<Key class="h-5 w-5" />}
            title={<T>Sign in required</T>}
            description={<T>Please log in to manage your MCP API keys.</T>}
          />
        </SettingsGroup>
      </Match>
      <Match when={auth.user()}>
        <div class="mcp-settings-root">
          {/* Primary focal point: the MCP URL sits above per-app setup guides */}
          <MCPServerURLHero />

          {/* Setup instructions — expanded by default beneath the MCP URL */}
          <SetupInstructions
            apiKey={newlyCreatedKey() || undefined}
            newlyCreatedKey={
              keyCreationSource() === "inline" ? newlyCreatedKey() : null
            }
            onDismissNewKey={dismissNewKey}
            onCreateKeyInline={handleCreateKeyInline}
            isCreatingKey={createKeyMutation.isPending}
          />

          {/* Manage API keys — collapsed by default, used for revoke + manual create */}
          <SettingsDisclosure
            class="mcp-keys-disclosure"
            open={keysExpanded()}
            onOpenChange={setKeysExpanded}
            label={t(msg("Toggle API key management"))}
            title={<T>Manage API keys</T>}
            description={
              <T>
                View and revoke your personal keys, or create a custom-named
                one. Organization and endpoint keys are in the Developer
                console.
              </T>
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
                    <T>Create key</T>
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
                    disabled={createKeyMutation.isPending}
                  >
                    <Show
                      when={createKeyMutation.isPending}
                      fallback={<T>Create</T>}
                    >
                      <T>Creating...</T>
                    </Show>
                  </Button>
                </div>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Saved memories are organized automatically. Related work
                    stays together in MCP sessions.
                  </T>
                </p>
                <AgentConnectionForm
                  showAgent={false}
                  showCooldown={false}
                  idPrefix="mcp-key"
                  value={connection()}
                  onChange={setConnection}
                  agents={undefined}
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
                  <SettingsEmpty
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
          </SettingsDisclosure>
        </div>
      </Match>
    </Switch>
  )
}

export default MCPKeysTabContent

import {
  Check,
  ClipboardCopy,
  ExternalLink,
  Key,
  Plus,
  Trash2,
  X,
} from "lucide-solid"
import { Component, createSignal, For, Match, Show, Switch } from "solid-js"
import { Dynamic } from "solid-js/web"
import { toast } from "sonner-solid"
import { MCPAPIKeyListItem } from "@/api/mcpKeys"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useCreateMCPKey,
  useMCPKeysList,
  useRevokeMCPKey,
} from "@/hooks/useMCPKeys"
import { track } from "@/lib/analytics"
import { SiClaude, SiCursor, SiGemini, SiOpenai } from "@/lib/brand-icons"
import { cn } from "@/lib/utils"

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

const NewKeyDisplay: Component<{
  apiKey: string
  onDismiss: () => void
}> = (props) => {
  const [copied, setCopied] = createSignal(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.apiKey)
      track("mcp_keys", { action: "copy" })
      setCopied(true)
      toast.success("API key copied to clipboard")
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error("Failed to copy to clipboard")
    }
  }

  return (
    <div class="bg-primary/5 border border-primary/20 rounded-lg p-4 space-y-3">
      <div class="flex items-center justify-between">
        <span class="text-sm font-medium text-primary">
          New API Key Created
        </span>
        <Button
          variant="ghost"
          size="sm"
          class="h-6 w-6 p-0"
          onClick={props.onDismiss}
          aria-label="Dismiss"
        >
          <X class="h-4 w-4" />
        </Button>
      </div>
      <p class="text-xs text-muted-foreground">
        Copy this key now. You won't be able to see it again.
      </p>
      <div class="flex items-center gap-2">
        <code class="flex-1 bg-muted px-3 py-2 rounded text-xs font-mono break-all select-all">
          {props.apiKey}
        </code>
        <Button
          variant="outline"
          size="sm"
          onClick={handleCopy}
          aria-label="Copy API key"
        >
          <Show when={copied()} fallback={<ClipboardCopy class="h-4 w-4" />}>
            <Check class="h-4 w-4 text-green-500" />
          </Show>
        </Button>
      </div>
    </div>
  )
}

const KeyRow: Component<{
  keyItem: MCPAPIKeyListItem
  onRevoke: (id: number) => void
}> = (props) => {
  const isRevoked = () => !!props.keyItem.revokedAt

  return (
    <div
      class={cn(
        "flex items-center justify-between py-3 px-4 rounded-lg border",
        isRevoked() ? "opacity-50 bg-muted/30" : "bg-card"
      )}
    >
      <div class="flex flex-col gap-1 min-w-0">
        <div class="flex items-center gap-2">
          <Key class="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          <span class="text-sm font-medium truncate">
            {props.keyItem.name || "Unnamed Key"}
          </span>
          <Show when={isRevoked()}>
            <span class="text-xs text-destructive font-medium">Revoked</span>
          </Show>
        </div>
        <div class="flex items-center gap-3 text-xs text-muted-foreground">
          <span>Created {formatDate(props.keyItem.createdAt)}</span>
          <Show when={props.keyItem.lastUsedAt}>
            {(lastUsed) => (
              <span>Last used {formatRelativeDate(lastUsed())}</span>
            )}
          </Show>
        </div>
      </div>
      <Show when={!isRevoked()}>
        <Button
          variant="ghost"
          size="sm"
          class="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
          onClick={() => props.onRevoke(props.keyItem.id)}
          aria-label={`Revoke key ${props.keyItem.name || "Unnamed Key"}`}
        >
          <Trash2 class="h-4 w-4" />
        </Button>
      </Show>
    </div>
  )
}

const MODE = import.meta.env.MODE

const MCP_URLS = {
  prod: "https://api.heyditto.ai/mcp",
  staging: "https://staging-api.heyditto.ai/mcp",
  local: "http://localhost:3400/mcp",
} as const

// Get the current environment's MCP URL
function getCurrentMCPURL(): string {
  switch (MODE) {
    case "development":
      return MCP_URLS.local
    case "staging":
      return MCP_URLS.staging
    case "production":
    default:
      return MCP_URLS.prod
  }
}

// Simple syntax highlighter for JSON and bash
function highlightCode(code: string, lang: "json" | "bash"): string {
  if (lang === "json") {
    return code
      .replace(/"([^"]+)":/g, '<span class="text-blue-400">"$1"</span>:') // Keys
      .replace(/:\s*"([^"]*)"/g, ': <span class="text-green-400">"$1"</span>') // String values
      .replace(
        /:\s*(true|false|null)/g,
        ': <span class="text-purple-400">$1</span>'
      ) // Booleans/null
      .replace(/([{}[\],])/g, '<span class="text-gray-500">$1</span>') // Punctuation
  } else if (lang === "bash") {
    // For bash, highlight URLs first to prevent fragmenting them
    // Use placeholder to protect URLs from subsequent replacements
    const urlPlaceholders: string[] = []
    let processed = code.replace(/(https?:\/\/[^\s\\]+)/g, (match) => {
      const placeholder = `__URL_${urlPlaceholders.length}__`
      urlPlaceholders.push(`<span class="text-green-400">${match}</span>`)
      return placeholder
    })

    // Apply other syntax highlighting
    processed = processed
      .replace(
        /(claude|codex|export|mcp|add|list|--transport|--url|http|--header|--bearer-token-env-var)/g,
        '<span class="text-blue-400">$1</span>'
      ) // Commands and flags
      .replace(
        /(Bearer|Authorization|DITTO_MCP_API_KEY)/g,
        '<span class="text-yellow-400">$1</span>'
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
  lang?: "json" | "bash"
}> = (props) => {
  const [copied, setCopied] = createSignal(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Silent fail - the icon animation provides feedback
    }
  }

  const highlightedCode = () => {
    if (props.lang) {
      return highlightCode(props.code, props.lang)
    }
    return props.code
  }

  return (
    <div class="relative group">
      <pre class="bg-muted p-3 rounded text-xs font-mono overflow-x-auto whitespace-pre">
        <Show when={props.lang} fallback={<span>{props.code}</span>}>
          <code innerHTML={highlightedCode()} />
        </Show>
      </pre>
      <Button
        variant="ghost"
        size="sm"
        class="absolute top-2 right-2 h-7 w-7 p-0 opacity-0 group-hover:opacity-100 transition-opacity"
        onClick={handleCopy}
        aria-label={props.label || "Copy code"}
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
  const [copied, setCopied] = createSignal(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.value)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Silent fail - the icon animation provides feedback
    }
  }

  return (
    <div class="rounded-md border bg-background/60 p-3">
      <div class="mb-1 flex items-center justify-between gap-3">
        <span class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {props.label}
        </span>
        <Show when={props.copyable !== false}>
          <Button
            variant="ghost"
            size="sm"
            class="h-6 w-6 p-0"
            onClick={handleCopy}
            aria-label={`Copy ${props.label}`}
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
      <code
        class={cn(
          "block break-all rounded bg-muted px-2.5 py-2 font-mono text-xs text-foreground",
          props.copyable !== false ? "select-all" : "select-text",
          props.secret && "text-muted-foreground"
        )}
      >
        {props.value}
      </code>
      <Show when={props.hint}>
        <p class="mt-1.5 text-[11px] leading-4 text-muted-foreground">
          {props.hint}
        </p>
      </Show>
    </div>
  )
}

interface SetupIntegration {
  id: string
  label: string
  description: string
  icon: Component<{ class?: string }>
  docsUrl: string
  fields: CopyFieldProps[]
  guidance?: CopyFieldProps[]
  steps: string[]
  codeLabel?: string
  code?: string
  lang?: "json" | "bash"
  advanced?: {
    title: string
    description: string
    codeLabel: string
    code: string
    lang?: "json" | "bash"
  }
}

const SetupInstructions: Component<{ apiKey?: string }> = (props) => {
  const [expanded, setExpanded] = createSignal(false)
  const [activeId, setActiveId] = createSignal("codex-app")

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

  const codexCliCommand =
    () => `export DITTO_MCP_API_KEY="${apiKeyPlaceholder()}"
codex mcp add --url ${getCurrentMCPURL()} \\
  --bearer-token-env-var DITTO_MCP_API_KEY ditto
codex mcp list`

  const codexAppEnvVar = "MCP_BEARER_TOKEN"

  const codexConfig = () => `[mcp_servers.ditto]
url = "${getCurrentMCPURL()}"
bearer_token_env_var = "${codexAppEnvVar}"`

  const integrations = (): SetupIntegration[] => [
    {
      id: "codex-app",
      label: "Codex App",
      description:
        "Use these values in Codex Settings > Integrations & MCP > Connect to a custom MCP.",
      icon: SiOpenai,
      docsUrl: "https://developers.openai.com/codex/app/settings",
      fields: [
        { label: "Name", value: "Ditto" },
        { label: "URL", value: getCurrentMCPURL() },
        { label: "Header key", value: "Authorization" },
        {
          label: "Header value",
          value: bearerHeaderValue(),
          secret: !props.apiKey,
        },
      ],
      guidance: [
        {
          label: "Transport",
          value: "Streamable HTTP",
          hint: "Select this option in the segmented control.",
          copyable: false,
        },
      ],
      steps: [
        "Open Codex settings with Cmd + ,.",
        "Choose Integrations & MCP, then add a custom MCP server named Ditto.",
        "Select Streamable HTTP, paste the URL, then add the Authorization header.",
      ],
      advanced: {
        title: "Advanced: config.toml",
        description:
          "Use this only if you want to edit Codex's config file instead of using the app form.",
        codeLabel: "Copy config.toml snippet",
        code: codexConfig(),
      },
    },
    {
      id: "codex-cli",
      label: "Codex CLI",
      description:
        "Register Ditto once in the CLI. Codex shares this MCP config with the IDE extension and app.",
      icon: SiOpenai,
      docsUrl: "https://developers.openai.com/codex/mcp",
      fields: [],
      guidance: [
        { label: "Server name", value: "ditto", copyable: false },
        { label: "URL", value: getCurrentMCPURL(), copyable: false },
        {
          label: "Token env var",
          value: "DITTO_MCP_API_KEY",
          copyable: false,
        },
      ],
      steps: [
        "Export your Ditto API key in your shell.",
        "Run the Codex MCP command below.",
        "Confirm Ditto appears in codex mcp list.",
      ],
      codeLabel: "Copy Codex CLI command",
      code: codexCliCommand(),
      lang: "bash",
    },
    {
      id: "claude-ai",
      label: "Claude.ai",
      description:
        "Connect Ditto as a remote custom connector in Claude.ai. OAuth handles sign-in, so no API key is required.",
      icon: SiClaude,
      docsUrl:
        "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
      fields: [{ label: "URL", value: getCurrentMCPURL() }],
      guidance: [{ label: "Connector name", value: "Ditto", copyable: false }],
      steps: [
        "Open Claude.ai Settings > Connectors.",
        "Choose Add custom connector.",
        "Paste the Ditto MCP URL and complete the OAuth sign-in flow.",
      ],
    },
    {
      id: "claude-code",
      label: "Claude Code",
      description:
        "Add Ditto from a terminal, then authenticate with OAuth from Claude Code.",
      icon: SiClaude,
      docsUrl: "https://code.claude.com/docs/en/mcp",
      fields: [],
      guidance: [
        { label: "Server name", value: "ditto", copyable: false },
        { label: "Transport", value: "http", copyable: false },
        { label: "URL", value: getCurrentMCPURL(), copyable: false },
        { label: "Auth", value: "OAuth", copyable: false },
      ],
      steps: [
        "Run the command below in the project where you use Claude Code.",
        "Open Claude Code and run /mcp.",
        "Choose Ditto and complete the browser OAuth flow.",
      ],
      codeLabel: "Copy Claude Code command",
      code: claudeCodeCommand(),
      lang: "bash",
      advanced: {
        title: "Advanced: token command",
        description:
          "Use this only if OAuth is unavailable and you want to pass a Ditto API key as an Authorization header.",
        codeLabel: "Copy Claude Code token command",
        code: claudeCodeTokenCommand(),
        lang: "bash",
      },
    },
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      description:
        "Add Ditto as a remote custom connector in Claude Desktop. OAuth handles sign-in, so no API key is required.",
      icon: SiClaude,
      docsUrl:
        "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
      fields: [{ label: "URL", value: getCurrentMCPURL() }],
      guidance: [{ label: "Connector name", value: "Ditto", copyable: false }],
      steps: [
        "Open Claude Desktop Settings > Connectors.",
        "Choose MCP, then add a custom connector.",
        "Paste the Ditto MCP URL and sign in with OAuth.",
      ],
      advanced: {
        title: "Advanced: local JSON config",
        description:
          "Use this only if you want Claude Desktop to connect through a local token-backed config at ~/Library/Application Support/Claude/claude_desktop_config.json instead of the connector flow.",
        codeLabel: "Copy Claude Desktop JSON",
        code: cursorConfig(),
        lang: "json",
      },
    },
    {
      id: "cursor",
      label: "Cursor",
      description:
        "Add Ditto as a remote MCP server in Cursor. Use OAuth when Cursor prompts for authentication.",
      icon: SiCursor,
      docsUrl: "https://cursor.com/docs/mcp",
      fields: [{ label: "URL", value: getCurrentMCPURL() }],
      guidance: [
        { label: "Server name", value: "ditto", copyable: false },
        {
          label: "Transport",
          value: "Streamable HTTP",
          copyable: false,
        },
        { label: "Auth", value: "OAuth", copyable: false },
      ],
      steps: [
        "Open Cursor Settings > MCP.",
        "Add a new remote MCP server named Ditto.",
        "Paste the Ditto MCP URL and complete the OAuth prompt.",
      ],
      advanced: {
        title: "Advanced: token JSON config",
        description:
          "Use this only if OAuth is unavailable in your Cursor build or you need a token-backed config file.",
        codeLabel: "Copy Cursor JSON",
        code: cursorConfig(),
        lang: "json",
      },
    },
    {
      id: "antigravity",
      label: "Antigravity",
      description:
        "Antigravity uses serverUrl for remote MCP servers, but the auth header is the same.",
      icon: SiGemini,
      docsUrl: "https://antigravity.google/docs/mcp",
      fields: [],
      guidance: [
        {
          label: "Config path",
          value: "~/.gemini/antigravity/mcp_config.json",
          copyable: false,
        },
        { label: "serverUrl", value: getCurrentMCPURL(), copyable: false },
        { label: "Header key", value: "Authorization", copyable: false },
        {
          label: "Header value",
          value: bearerHeaderValue(),
          secret: !props.apiKey,
          copyable: false,
        },
      ],
      steps: [
        "Open the Antigravity MCP config file.",
        "Paste the JSON below.",
        "Restart Antigravity.",
      ],
      codeLabel: "Copy Antigravity JSON",
      code: antigravityConfig(),
      lang: "json",
    },
  ]

  const activeIntegration = () =>
    integrations().find((integration) => integration.id === activeId()) ??
    integrations()[0]

  return (
    <Card>
      <CardHeader
        class="cursor-pointer"
        onClick={() => setExpanded(!expanded())}
      >
        <CardTitle class="text-sm flex items-center justify-between">
          <span>Setup Instructions</span>
          <span
            class={cn(
              "text-xs text-muted-foreground transition-transform",
              expanded() && "rotate-180"
            )}
          >
            ▼
          </span>
        </CardTitle>
      </CardHeader>
      <Show when={expanded()}>
        <CardContent class="space-y-4">
          <div class="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            <For each={integrations()}>
              {(integration) => (
                <button
                  type="button"
                  class={cn(
                    "flex min-w-max items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition-colors",
                    activeId() === integration.id
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border bg-background hover:bg-muted"
                  )}
                  onClick={() => setActiveId(integration.id)}
                >
                  <Dynamic component={integration.icon} class="h-4 w-4" />
                  {integration.label}
                </button>
              )}
            </For>
          </div>

          <div class="space-y-4 rounded-lg border bg-muted/20 p-4">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 space-y-1">
                <div class="flex items-center gap-2">
                  <Dynamic
                    component={activeIntegration().icon}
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
              <Button
                as="a"
                href={activeIntegration().docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                variant="outline"
                size="sm"
                class="h-8 shrink-0 px-2 text-xs"
              >
                Docs
                <ExternalLink class="h-3.5 w-3.5" />
              </Button>
            </div>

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
                  Copy these values
                </div>
                <div class="grid gap-2 md:grid-cols-2">
                  <For each={activeIntegration().fields}>
                    {(field) => <CopyField {...field} />}
                  </For>
                </div>
              </div>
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

            <Show when={activeIntegration().advanced}>
              {(advanced) => (
                <details class="rounded-md border bg-background/60 p-3">
                  <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
                    {advanced().title}
                  </summary>
                  <p class="mt-2 text-xs leading-5 text-muted-foreground">
                    {advanced().description}
                  </p>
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
                </details>
              )}
            </Show>
          </div>
        </CardContent>
      </Show>
    </Card>
  )
}

const MCPKeysTabContent: Component = () => {
  const auth = useAuth()
  const keysQuery = useMCPKeysList()
  const createKeyMutation = useCreateMCPKey()
  const revokeKeyMutation = useRevokeMCPKey()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [newKeyName, setNewKeyName] = createSignal("")
  const [showCreateForm, setShowCreateForm] = createSignal(false)
  const [newlyCreatedKey, setNewlyCreatedKey] = createSignal<string | null>(
    null
  )

  const activeKeys = () => {
    if (keysQuery.isLoading) return []
    return (keysQuery.data?.keys ?? []).filter((k) => !k.revokedAt)
  }

  const handleCreateKey = async () => {
    const name = newKeyName().trim() || undefined
    try {
      track("mcp_keys", { action: "create" })
      const result = await createKeyMutation.mutateAsync(name)
      if (result.key) {
        setNewlyCreatedKey(result.key)
      }
      setNewKeyName("")
      setShowCreateForm(false)
    } catch {
      // Error handled by mutation hook
    }
  }

  const handleRevokeKey = (keyId: number) => {
    showConfirmationDialog({
      title: "Revoke API Key",
      content:
        "Are you sure you want to revoke this API key? Any MCP clients using it will lose access immediately.",
      confirmLabel: "Revoke",
      cancelLabel: "Cancel",
      onConfirm: () => {
        track("mcp_keys", { action: "revoke" })
        revokeKeyMutation.mutate(keyId)
      },
      variant: "destructive",
    })
  }

  return (
    <Switch>
      <Match when={auth.isLoading() || keysQuery.isLoading}>
        <div class="p-4 space-y-6">
          <Card>
            <CardHeader>
              <Skeleton class="h-6 w-32" />
            </CardHeader>
            <CardContent class="space-y-4">
              <Skeleton class="h-12 w-full" />
              <Skeleton class="h-12 w-full" />
            </CardContent>
          </Card>
        </div>
      </Match>
      <Match when={!auth.user()}>
        <div class="p-4">Please log in to manage your MCP API keys.</div>
      </Match>
      <Match when={auth.user()}>
        <div class="p-4 space-y-6 h-full flex flex-col">
          {/* Info Section */}
          <Card>
            <CardHeader>
              <CardTitle>MCP API Keys</CardTitle>
            </CardHeader>
            <CardContent>
              <p class="text-sm text-muted-foreground">
                API keys allow MCP clients like Cursor, Claude Desktop, and
                other tools to access your Ditto memories. Each key provides
                full read access to your memory network.
              </p>
            </CardContent>
          </Card>

          {/* Newly Created Key Display */}
          <Show when={newlyCreatedKey()}>
            {(key) => (
              <NewKeyDisplay
                apiKey={key()}
                onDismiss={() => setNewlyCreatedKey(null)}
              />
            )}
          </Show>

          {/* Create Key Section */}
          <Card>
            <CardHeader>
              <div class="flex items-center justify-between">
                <CardTitle class="text-base">Your Keys</CardTitle>
                <Show
                  when={!showCreateForm()}
                  fallback={
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowCreateForm(false)}
                    >
                      Cancel
                    </Button>
                  }
                >
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowCreateForm(true)}
                  >
                    <Plus class="h-4 w-4 mr-1" />
                    Create Key
                  </Button>
                </Show>
              </div>
            </CardHeader>
            <CardContent class="space-y-4">
              {/* Create Form */}
              <Show when={showCreateForm()}>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    handleCreateKey()
                  }}
                  class="flex items-center gap-2"
                >
                  <Input
                    placeholder="Key name (optional)"
                    aria-label="API key name"
                    value={newKeyName()}
                    onInput={(e) => setNewKeyName(e.currentTarget.value)}
                    class="h-9"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={createKeyMutation.isPending}
                  >
                    <Show when={createKeyMutation.isPending} fallback="Create">
                      Creating...
                    </Show>
                  </Button>
                </form>
              </Show>

              {/* Keys List */}
              <Show
                when={activeKeys().length > 0}
                fallback={
                  <Show when={!showCreateForm()}>
                    <div class="text-center py-8 text-sm text-muted-foreground">
                      <Key class="h-8 w-8 mx-auto mb-2 opacity-40" />
                      <p>No API keys yet</p>
                      <p class="text-xs mt-1">
                        Create one to connect MCP clients to Ditto
                      </p>
                    </div>
                  </Show>
                }
              >
                <div class="space-y-2">
                  <For each={activeKeys()}>
                    {(keyItem) => (
                      <KeyRow keyItem={keyItem} onRevoke={handleRevokeKey} />
                    )}
                  </For>
                </div>
              </Show>
            </CardContent>
          </Card>

          {/* Setup Instructions */}
          <SetupInstructions apiKey={newlyCreatedKey() || undefined} />
        </div>
      </Match>
    </Switch>
  )
}

export default MCPKeysTabContent

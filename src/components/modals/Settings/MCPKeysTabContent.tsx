import { Check, ClipboardCopy, Key, Plus, Trash2, X } from "lucide-solid"
import { Component, createSignal, For, Match, Show, Switch } from "solid-js"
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
import { cn } from "@/lib/utils"

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date)
}

function formatRelativeDate(date: Date): string {
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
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
        /(claude|mcp|add|--transport|--header)/g,
        '<span class="text-blue-400">$1</span>'
      ) // Commands and flags
      .replace(
        /(Bearer|Authorization)/g,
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

// Highlight URL for display
function highlightURL(url: string): string {
  return `<span class="text-green-400">${url}</span>`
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

const SetupInstructions: Component<{ apiKey?: string }> = (props) => {
  const [expanded, setExpanded] = createSignal(false)

  const apiKeyPlaceholder = () => props.apiKey || "YOUR_API_KEY"

  const cursorConfig = () => `{
  "mcpServers": {
    "ditto": {
      "url": "${getCurrentMCPURL()}/sse",
      "headers": {
        "Authorization": "Bearer ${apiKeyPlaceholder()}"
      }
    }
  }
}`

  const antigravityConfig = () => `{
  "mcpServers": {
    "ditto": {
      "serverUrl": "${getCurrentMCPURL()}/sse",
      "headers": {
        "Authorization": "Bearer ${apiKeyPlaceholder()}"
      }
    }
  }
}`

  const claudeCodeCommand =
    () => `claude mcp add --transport sse ditto ${getCurrentMCPURL()}/sse \\
  --header "Authorization: Bearer ${apiKeyPlaceholder()}"`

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
        <CardContent class="space-y-6">
          {/* MCP URL */}
          <div class="space-y-2">
            <h4 class="text-sm font-medium">MCP URL</h4>
            <p class="text-xs text-muted-foreground">
              Use the full MCP URL including{" "}
              <code class="bg-muted px-1 rounded">/mcp</code> or{" "}
              <code class="bg-muted px-1 rounded">/mcp/sse</code>.
            </p>
            <div
              class="bg-muted px-3 py-2 rounded text-xs font-mono"
              innerHTML={highlightURL(getCurrentMCPURL())}
            />
          </div>

          {/* Claude.ai OAuth */}
          <div class="space-y-2">
            <h4 class="text-sm font-medium">Claude.ai (OAuth)</h4>
            <div class="bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded p-3 mb-2">
              <p class="text-xs text-yellow-800 dark:text-yellow-200">
                <strong>⚠️ Known Issue:</strong> OAuth may not work on claude.ai
                due to an{" "}
                <a
                  href="https://github.com/anthropics/claude-ai-mcp/issues/49"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="underline hover:text-yellow-900 dark:hover:text-yellow-100"
                >
                  upstream bug
                </a>
                . Use Claude Code (desktop app) or API key authentication
                instead.
              </p>
            </div>
            <p class="text-xs text-muted-foreground">
              Connect via OAuth — no API key needed:
            </p>
            <ol class="text-xs text-muted-foreground list-decimal list-inside space-y-1">
              <li>Go to Claude.ai → Settings → Connectors</li>
              <li>Add custom connector</li>
              <li>
                MCP URL:{" "}
                <code class="bg-muted px-1 rounded">{getCurrentMCPURL()}</code>
              </li>
              <li>
                Optional: Advanced settings for OAuth Client ID/Secret (only if
                pre-registered)
              </li>
              <li>Click Connect and complete sign-in</li>
            </ol>
          </div>

          {/* Claude Code */}
          <div class="space-y-2">
            <h4 class="text-sm font-medium">Claude Code</h4>
            <p class="text-xs text-muted-foreground">
              Run this command in your terminal:{" "}
              <a
                href="https://code.claude.com/docs/en/mcp"
                target="_blank"
                rel="noopener noreferrer"
                class="underline hover:text-primary"
              >
                (full guide)
              </a>
            </p>
            <CodeBlock
              code={claudeCodeCommand()}
              label="Copy Claude Code command"
              lang="bash"
            />
          </div>

          {/* Cursor / Claude Desktop */}
          <div class="space-y-2">
            <h4 class="text-sm font-medium">Cursor / Claude Desktop</h4>
            <p class="text-xs text-muted-foreground">
              Add to{" "}
              <code class="bg-muted px-1 rounded">~/.cursor/mcp.json</code> or
              Claude Desktop config:
            </p>
            <CodeBlock
              code={cursorConfig()}
              label="Copy Cursor configuration"
              lang="json"
            />
          </div>

          {/* Antigravity */}
          <div class="space-y-2">
            <h4 class="text-sm font-medium">Antigravity IDE</h4>
            <p class="text-xs text-muted-foreground">
              Add to{" "}
              <code class="bg-muted px-1 rounded">
                ~/.gemini/antigravity/mcp_config.json
              </code>{" "}
              (uses <code class="bg-muted px-1 rounded">serverUrl</code>):
            </p>
            <CodeBlock
              code={antigravityConfig()}
              label="Copy Antigravity configuration"
              lang="json"
            />
          </div>

          {/* Setup Steps */}
          <div class="space-y-2">
            <h4 class="text-sm font-medium">Next Steps</h4>
            <ol class="text-xs text-muted-foreground space-y-1 list-decimal list-inside">
              <li>Copy the appropriate configuration for your IDE</li>
              <Show when={!props.apiKey}>
                <li>
                  Replace{" "}
                  <code class="bg-muted px-1 rounded">YOUR_API_KEY</code> with
                  your actual key
                </li>
              </Show>
              <li>Restart your IDE to connect</li>
            </ol>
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
      onConfirm: () => revokeKeyMutation.mutate(keyId),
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

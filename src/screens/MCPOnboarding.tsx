import { useNavigate, useSearchParams } from "@solidjs/router"
import {
  Check,
  ClipboardCopy,
  ExternalLink,
  Key,
  Plus,
  Trash2,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createSignal,
  For,
  Match,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { MCPAPIKeyListItem } from "@/api/mcpKeys"
import NewKeyDisplay from "@/components/MCPKeys/NewKeyDisplay"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { DITTO_AVATAR } from "@/constants"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useCreateMCPKey,
  useMCPKeysList,
  useRevokeMCPKey,
} from "@/hooks/useMCPKeys"
import { track } from "@/lib/analytics"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import { MCP_URLS } from "@/lib/mcpUrls"
import { cn } from "@/lib/utils"

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(date))
}

const KeyRow: Component<{
  keyItem: MCPAPIKeyListItem
  onRevoke: (id: number) => void
}> = (props) => (
  <div class="flex items-center justify-between py-3 px-4 rounded-lg border bg-card">
    <div class="flex flex-col gap-1 min-w-0">
      <div class="flex items-center gap-2">
        <Key class="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span class="text-sm font-medium truncate">
          {props.keyItem.name || "Unnamed Key"}
        </span>
      </div>
      <span class="text-xs text-muted-foreground">
        Created {formatDate(props.keyItem.createdAt)}
      </span>
    </div>
    <Button
      variant="ghost"
      size="sm"
      class="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
      onClick={() => props.onRevoke(props.keyItem.id)}
      aria-label={`Revoke key ${props.keyItem.name || "Unnamed Key"}`}
    >
      <Trash2 class="h-4 w-4" />
    </Button>
  </div>
)

const EndpointRow: Component<{ label: string; url: string }> = (props) => {
  const [copied, setCopied] = createSignal(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(props.url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Silent fail; icon swap provides feedback
    }
  }

  return (
    <div class="flex items-center gap-2">
      <span class="w-20 shrink-0 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {props.label}
      </span>
      <code class="flex-1 break-all rounded bg-muted px-2.5 py-2 text-xs font-mono select-all">
        {props.url}
      </code>
      <Button
        variant="ghost"
        size="sm"
        class="h-8 w-8 p-0"
        onClick={handleCopy}
        aria-label={`Copy ${props.label} URL`}
      >
        <Show when={copied()} fallback={<ClipboardCopy class="h-3.5 w-3.5" />}>
          <Check class="h-3.5 w-3.5 text-green-500" />
        </Show>
      </Button>
    </div>
  )
}

const MCPOnboarding: Component<{ autoOpenCreate?: boolean }> = (props) => {
  const auth = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams<{ source?: string }>()
  const keysQuery = useMCPKeysList()
  const createKeyMutation = useCreateMCPKey()
  const revokeKeyMutation = useRevokeMCPKey()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [newKeyName, setNewKeyName] = createSignal("")
  const [showCreateForm, setShowCreateForm] = createSignal(
    !!props.autoOpenCreate
  )
  const [newlyCreatedKey, setNewlyCreatedKey] = createSignal<string | null>(
    null
  )

  // Auth gate — preserve return path so user lands back here after sign-in.
  // Uses `?next=` to match the issue-documented URL (/login?next=/mcp/newkey)
  // that will be quoted externally in ClawHub, Discord, and docs.
  createEffect(() => {
    if (auth.isLoading()) return
    if (!canAccessAuthenticatedRoutes(auth.user())) {
      const path = props.autoOpenCreate ? "/mcp/newkey" : "/mcp"
      const query = searchParams.source
        ? `${path}?source=${encodeURIComponent(searchParams.source)}`
        : path
      navigate(`/login?next=${encodeURIComponent(query)}`, {
        replace: true,
      })
    }
  })

  // Fire landing event once after auth resolves
  let hasTracked = false
  createEffect(() => {
    if (hasTracked || auth.isLoading()) return
    if (!canAccessAuthenticatedRoutes(auth.user())) return
    hasTracked = true
    track("mcp_onboarding_landing", {
      source: searchParams.source ?? "direct",
      auto_open: props.autoOpenCreate ? "true" : "false",
    })
  })

  // If user arrived via /mcp/newkey, show the create form on mount
  onMount(() => {
    if (props.autoOpenCreate) setShowCreateForm(true)
  })

  const activeKeys = () => {
    if (keysQuery.isLoading) return []
    return (keysQuery.data?.keys ?? []).filter((k) => !k.revokedAt)
  }

  const handleCreateKey = async () => {
    const name = newKeyName().trim() || undefined
    try {
      track("mcp_keys", { action: "create", context: "onboarding" })
      const result = await createKeyMutation.mutateAsync(name)
      if (result.key) setNewlyCreatedKey(result.key)
      setNewKeyName("")
      setShowCreateForm(false)
    } catch {
      // Error toast handled by the mutation hook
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
        track("mcp_keys", { action: "revoke", context: "onboarding" })
        revokeKeyMutation.mutate(keyId)
      },
      variant: "destructive",
    })
  }

  return (
    <main class="min-h-screen flex justify-center px-4 py-8 sm:py-12 bg-background">
      <div class="w-full max-w-xl space-y-6">
        {/* Header */}
        <header class="flex flex-col items-center text-center space-y-3">
          <img src={DITTO_AVATAR} alt="Ditto" class="h-14 w-14 rounded-full" />
          <div class="space-y-1">
            <h1 class="text-2xl font-bold tracking-tight">
              Ditto for OpenClaw
            </h1>
            <p class="text-sm text-muted-foreground">
              Create an API key to connect Ditto to your MCP client.
            </p>
          </div>
        </header>

        <Switch>
          <Match when={auth.isLoading() || keysQuery.isLoading}>
            <Card>
              <CardHeader>
                <Skeleton class="h-6 w-32" />
              </CardHeader>
              <CardContent class="space-y-4">
                <Skeleton class="h-12 w-full" />
                <Skeleton class="h-12 w-full" />
              </CardContent>
            </Card>
          </Match>
          <Match when={auth.user()}>
            {/* Newly Created Key Display */}
            <Show when={newlyCreatedKey()}>
              {(key) => (
                <NewKeyDisplay
                  apiKey={key()}
                  onDismiss={() => setNewlyCreatedKey(null)}
                />
              )}
            </Show>

            {/* Keys + Create */}
            <Card>
              <CardHeader>
                <div class="flex items-center justify-between">
                  <CardTitle class="text-base">Your API Keys</CardTitle>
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
                      autofocus
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={createKeyMutation.isPending}
                    >
                      <Show
                        when={createKeyMutation.isPending}
                        fallback="Create"
                      >
                        Creating...
                      </Show>
                    </Button>
                  </form>
                </Show>

                <Show
                  when={activeKeys().length > 0}
                  fallback={
                    <Show when={!showCreateForm()}>
                      <div class="text-center py-6 text-sm text-muted-foreground">
                        <Key class="h-7 w-7 mx-auto mb-2 opacity-40" />
                        <p>No API keys yet</p>
                        <p class="text-xs mt-1">
                          Create one to connect Ditto to your MCP client.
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

            {/* Endpoint URLs */}
            <Card>
              <CardHeader>
                <CardTitle class="text-base">MCP Endpoint URLs</CardTitle>
              </CardHeader>
              <CardContent class="space-y-2">
                <p class="text-xs text-muted-foreground">
                  Use the production URL with your API key as a Bearer token.
                </p>
                <EndpointRow label="Production" url={MCP_URLS.prod} />
                <EndpointRow label="Staging" url={MCP_URLS.staging} />
                <EndpointRow label="Local" url={MCP_URLS.local} />
              </CardContent>
            </Card>

            {/* Footer link */}
            <div class="flex justify-center pt-2">
              <a
                href="https://github.com/openclaw/openclaw"
                target="_blank"
                rel="noopener noreferrer"
                class={cn(
                  "inline-flex items-center gap-1.5 text-xs text-muted-foreground",
                  "hover:text-foreground transition-colors"
                )}
                onClick={() =>
                  track("mcp_onboarding_click", {
                    action: "navigate",
                    context: "what_is_this",
                  })
                }
              >
                What is this?
                <ExternalLink class="h-3 w-3" />
              </a>
            </div>
          </Match>
        </Switch>
      </div>
    </main>
  )
}

export default MCPOnboarding

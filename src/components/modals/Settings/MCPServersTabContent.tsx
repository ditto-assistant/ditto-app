import { AccountReach } from "@/components/apps/ConnectionReach"
import { useSearchParams } from "@solidjs/router"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Check,
  ExternalLink,
  Key,
  Link2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Unlink,
  X,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createSignal,
  flush,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { toast } from "@/lib/toast"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import { CreateMCPServerRequest, MCPServer } from "@/api/mcpServers"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import {
  SettingsDisclosure,
  SettingsEmpty,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useCachedFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import {
  useCreateMCPServer,
  useDeleteMCPServer,
  useDisconnectMCPServerOAuth,
  useMCPServersList,
  useMCPServerTools,
  useRefreshMCPServerTools,
  useStartMCPServerOAuth,
  useUpdateMCPServer,
} from "@/hooks/useMCPServers"
import { track } from "@/lib/analytics"
import { getAPIBaseURL } from "@/lib/apiBase"
import { watchOAuthCompletion } from "@/lib/oauthCompletionWatch"
import {
  isDesktopExternalSignInPopup,
  openSignInPopup,
  requireSafeAuthorizationURL,
  severOpener,
  UnsafeAuthorizationURLError,
} from "@/lib/oauthNavigation"
import { clearMCPReconnect, pendingReconnect } from "@/lib/mcpReconnect"
import { requestConnectorManager } from "@/components/apps/connectorManagerRequest"
import { requestSettings } from "@/hooks/useHomeScreen"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"
import "./MCPServersTabContent.css"

function formatDate(date: Date): string {
  // Wrap in new Date() to unwrap SolidJS store proxies —
  // Date.prototype methods require a real Date (not a Proxy)
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(date))
}

/** DOM id of one server's row, the target of ?reconnect=<id>. */
export const mcpServerRowId = (serverId: string) =>
  `mcp-server-${serverId.replace(/[^A-Za-z0-9_-]/g, "_")}`

const ServerRow: Component<{
  server: MCPServer
  onEdit: (server: MCPServer) => void
  onDelete: (id: string) => void
  onToggleEnabled: (server: MCPServer) => void
  onToggleExpand: (id: string) => void
  onConnectOAuth: (id: string) => void
  onDisconnectOAuth: (id: string) => void
  onRefreshTools: (server: MCPServer) => void
  isConnecting: boolean
  isRefreshing: boolean
  isExpanded: boolean
  /** Opened from a "reconnect this server" notice (?reconnect=<id>). */
  isReconnectTarget?: boolean
}> = (props) => {
  const t = useT()
  const displayName = () => props.server.name
  const auth = useAuth()
  const queryClient = useQueryClient()
  const toolsQuery = useMCPServerTools(
    props.server.id,
    () => props.isExpanded && props.server.enabled
  )
  const [toolRecords, setToolRecords] = createStore<{
    items: Array<{ name: string; description?: string }>
  }>({ items: [] })
  const [toolsResolved, setToolsResolved] = createSignal(false)
  const tools = () => toolRecords.items
  let toolsUID = auth.user()?.uid

  // Query resets clear TanStack's data while refetching. Keep this row's
  // resolved tool records until the same account receives a settled result.
  createEffect(
    () => [
      auth.user()?.uid,
      props.server.id,
      toolsQuery.dataUpdatedAt,
      toolsQuery.error,
    ],
    () => {
      const uid = auth.user()?.uid
      void toolsQuery.dataUpdatedAt
      const error = toolsQuery.error
      if (
        !uid ||
        uid !== toolsUID ||
        hasErrorStatus(error, 401) ||
        hasErrorStatus(error, 403)
      ) {
        toolsUID = uid
        setToolRecords((state) => {
          state.items = []
        })
        setToolsResolved(false)
        if (!uid || hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
          return
      }
      const next = queryClient.getQueryData<{
        tools: Array<{ name: string; description?: string }>
      }>(["mcpServerTools", props.server.id, uid])
      if (next !== undefined) {
        setToolRecords((state) => {
          reconcile(next.tools, (item) => item.name)(state.items)
        })
        setToolsResolved(true)
      }
    }
  )

  const configSummary = () => {
    return props.server.config.url || t(msg("No URL configured"))
  }

  const isOAuth = () => props.server.config.auth_type === "oauth"
  const oauthStatus = () => props.server.oauth_status ?? "not_connected"
  const canRefreshTools = () =>
    props.server.enabled && (!isOAuth() || oauthStatus() !== "not_connected")
  const knownToolCount = () =>
    toolsResolved() ? tools().length : props.server.tool_count
  const oauthStatusLabel = () => {
    switch (oauthStatus()) {
      case "connected":
        return "OAuth · Connected"
      case "expired":
        return "OAuth · Expired"
      default:
        return "OAuth · Not connected"
    }
  }

  return (
    <div
      id={mcpServerRowId(props.server.id)}
      data-reconnect-target={props.isReconnectTarget ? "" : undefined}
      class={cn(
        "mcp-server-row rounded-lg",
        props.isReconnectTarget && "ring-2 ring-inset ring-primary"
      )}
    >
      <SettingsDisclosure
        class="mcp-server-disclosure"
        open={props.isExpanded}
        onOpenChange={() => props.onToggleExpand(props.server.id)}
        label={t(
          props.isExpanded
            ? msg("Collapse details for {{name}}")
            : msg("Expand details for {{name}}"),
          { name: displayName() }
        )}
        title={
          <span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span class="min-w-0 break-words">{displayName()}</span>
            <Show when={!props.server.enabled}>
              <span class="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                <T>Disabled</T>
              </span>
            </Show>
            <Show when={isOAuth()}>
              <span
                class={cn(
                  "whitespace-nowrap rounded px-1.5 py-0.5 text-xs",
                  oauthStatus() === "connected"
                    ? "bg-foreground/8 text-foreground"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {oauthStatusLabel()}
              </span>
            </Show>
            <Show when={knownToolCount() !== undefined}>
              <span class="whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                {knownToolCount() === 1
                  ? t(msg("1 tool"))
                  : t(msg("{{count}} tools"), { count: knownToolCount()! })}
              </span>
            </Show>
          </span>
        }
        description={
          <span class="flex min-w-0 flex-col gap-1">
            <span class="truncate">{configSummary()}</span>
            <Show when={props.server.description}>
              <span class="min-w-0 break-words">
                {props.server.description}
              </span>
            </Show>
          </span>
        }
        icon={
          <Server
            class={cn(
              "h-4 w-4",
              props.server.enabled ? "text-foreground" : "text-muted-foreground"
            )}
          />
        }
        action={
          <span class="mcp-server-actions">
            <Show when={isOAuth() && oauthStatus() !== "connected"}>
              <Button
                variant="outline"
                size="sm"
                class="mcp-server-reconnect-btn h-8 shrink-0 whitespace-nowrap border-primary/30 px-2.5 text-primary hover:bg-primary/10 hover:text-primary"
                onClick={() => props.onConnectOAuth(props.server.id)}
                disabled={props.isConnecting}
                aria-label={
                  props.isReconnectTarget
                    ? t(msg("Reconnect {{name}}"), { name: displayName() })
                    : "Connect via OAuth"
                }
                data-mcp-reconnect=""
              >
                <Link2 class="h-4 w-4 mr-1 shrink-0" />
                <Show when={props.isReconnectTarget} fallback="Connect">
                  <T>Reconnect</T>
                </Show>
              </Button>
            </Show>
            <span class="mcp-server-icon-actions">
              <Show when={canRefreshTools()}>
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-11 w-11 p-0 text-muted-foreground hover:text-foreground"
                  onClick={() => props.onRefreshTools(props.server)}
                  disabled={props.isRefreshing}
                  aria-busy={props.isRefreshing ? "true" : undefined}
                  aria-label={
                    props.isRefreshing
                      ? t(msg("Refreshing tools…"))
                      : t(msg("Refresh tools"))
                  }
                  title={
                    props.isRefreshing
                      ? t(msg("Refreshing tools…"))
                      : t(msg("Refresh tools"))
                  }
                  data-mcp-refresh=""
                >
                  <RefreshCw
                    class={cn("h-4 w-4", props.isRefreshing && "animate-spin")}
                  />
                </Button>
              </Show>
              <Button
                variant="ghost"
                size="sm"
                class={cn(
                  "h-11 w-11 p-0",
                  props.server.enabled
                    ? "text-foreground hover:text-foreground/75"
                    : "text-muted-foreground hover:text-foreground"
                )}
                onClick={() => props.onToggleEnabled(props.server)}
                aria-label={
                  props.server.enabled
                    ? t(msg("Disable server"))
                    : t(msg("Enable server"))
                }
              >
                <Show
                  when={props.server.enabled}
                  fallback={<X class="h-4 w-4" />}
                >
                  <Check class="h-4 w-4" />
                </Show>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                class="h-11 w-11 p-0"
                onClick={() => props.onEdit(props.server)}
                aria-label={t(msg("Edit server"))}
              >
                <ExternalLink class="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                class="h-11 w-11 p-0 text-muted-foreground hover:text-destructive"
                onClick={() => props.onDelete(props.server.id)}
                aria-label={t(msg("Delete server"))}
              >
                <Trash2 class="h-4 w-4" />
              </Button>
            </span>
          </span>
        }
        contentClass="space-y-2 bg-muted/30 p-4"
      >
        <div class="text-xs space-y-1">
          <div class="flex justify-between">
            <span class="text-muted-foreground">
              <T>Created:</T>
            </span>
            <span>{formatDate(props.server.created_at)}</span>
          </div>
          <Show when={props.server.last_used_at}>
            {(lastUsed) => (
              <div class="flex justify-between">
                <span class="text-muted-foreground">
                  <T>Last used:</T>
                </span>
                <span>{formatDate(lastUsed())}</span>
              </div>
            )}
          </Show>
          <Show when={props.server.tools_refreshed_at}>
            {(refreshedAt) => (
              <div class="flex justify-between">
                <span class="text-muted-foreground">
                  <T>Tools refreshed:</T>
                </span>
                <span>{formatDate(refreshedAt())}</span>
              </div>
            )}
          </Show>
        </div>

        <Show when={isOAuth()}>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs text-muted-foreground">OAuth connection</span>
            <div class="flex flex-wrap items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                class="h-7 px-2 text-xs"
                onClick={() => props.onConnectOAuth(props.server.id)}
                disabled={props.isConnecting}
                data-mcp-reconnect=""
              >
                <Link2 class="h-3.5 w-3.5 mr-1" />
                {oauthStatus() === "connected" ? "Reconnect" : "Connect"}
              </Button>
              <Show when={oauthStatus() !== "not_connected"}>
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                  onClick={() => props.onDisconnectOAuth(props.server.id)}
                >
                  <Unlink class="h-3.5 w-3.5 mr-1" />
                  Disconnect
                </Button>
              </Show>
            </div>
          </div>
        </Show>

        <Show when={props.server.enabled}>
          <div class="mt-3">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-1">
              <div class="text-xs font-medium">
                <T>Available tools:</T>
              </div>
              <Show when={canRefreshTools()}>
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => props.onRefreshTools(props.server)}
                  disabled={props.isRefreshing}
                  data-mcp-refresh-panel=""
                >
                  <RefreshCw
                    class={cn(
                      "h-3.5 w-3.5 mr-1",
                      props.isRefreshing && "animate-spin"
                    )}
                  />
                  <Show
                    when={props.isRefreshing}
                    fallback={<T>Refresh tools</T>}
                  >
                    <T>Refreshing…</T>
                  </Show>
                </Button>
              </Show>
            </div>
            <Switch>
              <Match when={toolsQuery.isPending && !toolsResolved()}>
                <Skeleton class="h-8 w-full" />
              </Match>
              <Match when={toolsQuery.error && !toolsResolved()}>
                <div class="text-xs text-destructive">
                  <T>Failed to load tools</T>
                </div>
              </Match>
              <Match when={toolsResolved()}>
                <Show
                  when={tools().length > 0}
                  fallback={
                    <div class="text-xs text-muted-foreground">
                      <T>No tools available</T>
                    </div>
                  }
                >
                  <div class="space-y-1">
                    <For each={tools()}>
                      {(tool) => (
                        <div class="text-xs bg-background rounded px-2 py-1">
                          <div class="font-mono break-all">{tool.name}</div>
                          <Show when={tool.description}>
                            <div class="text-muted-foreground mt-0.5 break-words">
                              {tool.description}
                            </div>
                          </Show>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </Match>
            </Switch>
          </div>
        </Show>
      </SettingsDisclosure>
    </div>
  )
}

type AuthType = "bearer" | "x-api-key" | "custom" | "oauth"

function detectAuthType(config?: MCPServer["config"]): AuthType {
  if (config?.auth_type === "oauth") return "oauth"
  const headers = config?.headers
  if (!headers) return "bearer"
  const keys = Object.keys(headers)
  if (keys.length === 0) return "bearer"
  if (
    keys.length === 1 &&
    keys[0].toLowerCase() === "authorization" &&
    headers[keys[0]].startsWith("Bearer ")
  ) {
    return "bearer"
  }
  if (keys.length === 1 && keys[0].toLowerCase() === "x-api-key") {
    return "x-api-key"
  }
  return "custom"
}

function extractAuthValue(
  authType: AuthType,
  headers?: Record<string, string>
): string {
  if (!headers) return ""
  if (authType === "bearer") {
    const key = Object.keys(headers).find(
      (k) => k.toLowerCase() === "authorization"
    )
    return key ? headers[key].replace(/^Bearer\s+/, "") : ""
  }
  if (authType === "x-api-key") {
    const key = Object.keys(headers).find(
      (k) => k.toLowerCase() === "x-api-key"
    )
    return key ? headers[key] : ""
  }
  return ""
}

const ServerForm: Component<{
  server?: MCPServer
  onSubmit: (request: CreateMCPServerRequest) => void
  onCancel: () => void
  isLoading: boolean
}> = (props) => {
  const t = useT()
  const existingHeaders = props.server?.config.headers
  const detectedAuth = detectAuthType(props.server?.config)

  const [name, setName] = createSignal(props.server?.name || "")
  const [description, setDescription] = createSignal(
    props.server?.description || ""
  )
  const [url, setUrl] = createSignal(props.server?.config.url || "")
  const [authType, setAuthType] = createSignal<AuthType>(detectedAuth)
  const [authValue, setAuthValue] = createSignal(
    extractAuthValue(detectedAuth, existingHeaders)
  )
  const [customHeaders, setCustomHeaders] = createSignal(
    detectedAuth === "custom" && existingHeaders
      ? JSON.stringify(existingHeaders, null, 2)
      : ""
  )
  const [enabled, setEnabled] = createSignal(props.server?.enabled ?? true)
  let nameInput: HTMLInputElement | undefined

  // The control that opened the form is gone or behind it, so keyboard and
  // screen reader users land on the first field instead of <body>.
  onSettled(() => {
    nameInput?.focus()
  })

  const buildHeaders = (): Record<string, string> | undefined => {
    const type = authType()
    const value = authValue().trim()

    if (type === "bearer" && value) {
      return { Authorization: `Bearer ${value}` }
    }
    if (type === "x-api-key" && value) {
      return { "X-API-Key": value }
    }
    if (type === "custom" && customHeaders().trim()) {
      return JSON.parse(customHeaders())
    }
    return undefined
  }

  const handleSubmit = (e: Event) => {
    e.preventDefault()

    if (!name().trim()) {
      toast.error(t(msg("Server name is required")))
      return
    }

    if (!url().trim()) {
      toast.error(t(msg("Server URL is required")))
      return
    }

    let headers: Record<string, string> | undefined
    try {
      headers = buildHeaders()
    } catch {
      toast.error(t(msg("Invalid JSON in custom headers")))
      return
    }

    const isOAuth = authType() === "oauth"
    const request: CreateMCPServerRequest = {
      name: name().trim(),
      description: description().trim() || undefined,
      transport: props.server?.transport ?? "sse",
      enabled: enabled(),
      config: {
        url: url().trim(),
        headers: isOAuth ? undefined : headers,
        auth_type: isOAuth ? "oauth" : undefined,
      },
    }

    props.onSubmit(request)
  }

  return (
    <form onSubmit={handleSubmit} class="space-y-4">
      <div class="space-y-2">
        <label for="server-name" class="block text-sm font-medium">
          <T>Name *</T>
        </label>
        <Input
          ref={(element) => {
            nameInput = element
          }}
          id="server-name"
          placeholder={t(msg("My MCP Server"))}
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
          required
        />
      </div>

      <div class="space-y-2">
        <label for="server-description" class="block text-sm font-medium">
          <T>Description</T>
        </label>
        <Input
          id="server-description"
          placeholder={t(msg("Optional description"))}
          value={description()}
          onInput={(e) => setDescription(e.currentTarget.value)}
        />
      </div>

      <div class="space-y-2">
        <label for="server-url" class="block text-sm font-medium">
          <T>URL *</T>
        </label>
        <Input
          id="server-url"
          placeholder="https://example.com/mcp"
          value={url()}
          onInput={(e) => setUrl(e.currentTarget.value)}
          required
        />
      </div>

      <fieldset class="space-y-2">
        <legend class="text-sm font-medium">
          <T>Authentication</T>
        </legend>
        <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <For
            each={[
              { id: "bearer" as const, label: "Bearer" },
              { id: "x-api-key" as const, label: "X-API-Key" },
              { id: "custom" as const, label: t(msg("Custom")) },
              { id: "oauth" as const, label: "OAuth" },
            ]}
          >
            {(option) => (
              <label
                class={cn(
                  "flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-ring",
                  authType() === option.id
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-background text-foreground hover:bg-muted"
                )}
              >
                <input
                  type="radio"
                  name="mcp-authentication"
                  value={option.id}
                  class="sr-only"
                  checked={authType() === option.id}
                  onChange={() => setAuthType(option.id)}
                />
                <Show when={option.id !== "custom"}>
                  <Show
                    when={option.id === "oauth"}
                    fallback={<Key class="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    <Link2 class="h-3.5 w-3.5" aria-hidden="true" />
                  </Show>
                </Show>
                {option.label}
              </label>
            )}
          </For>
        </div>
      </fieldset>

      <Switch>
        <Match when={authType() === "bearer"}>
          <div class="space-y-2">
            <label for="auth-bearer" class="block text-sm font-medium">
              <T>Bearer Token</T>
            </label>
            <Input
              id="auth-bearer"
              type="password"
              placeholder={t(msg("your-token-here"))}
              value={authValue()}
              onInput={(e) => setAuthValue(e.currentTarget.value)}
            />
            <p class="text-xs text-muted-foreground">
              <T>Sent as:</T> Authorization: Bearer &lt;token&gt;
            </p>
          </div>
        </Match>
        <Match when={authType() === "x-api-key"}>
          <div class="space-y-2">
            <label for="auth-apikey" class="block text-sm font-medium">
              <T>API key</T>
            </label>
            <Input
              id="auth-apikey"
              type="password"
              placeholder={t(msg("your-api-key-here"))}
              value={authValue()}
              onInput={(e) => setAuthValue(e.currentTarget.value)}
            />
            <p class="text-xs text-muted-foreground">
              <T>Sent as:</T> X-API-Key: &lt;key&gt;
            </p>
          </div>
        </Match>
        <Match when={authType() === "oauth"}>
          <div class="space-y-2">
            <p class="text-xs text-muted-foreground">
              Ditto will connect to this server using its OAuth sign-in flow.
              After saving, click <span class="font-medium">Connect</span> to
              authorize Ditto in a new window. No API key needed.
            </p>
          </div>
        </Match>
        <Match when={authType() === "custom"}>
          <div class="space-y-2">
            <label for="auth-custom" class="block text-sm font-medium">
              <T>Custom Headers (JSON)</T>
            </label>
            <Textarea
              id="auth-custom"
              placeholder={'{"Authorization": "Basic abc123"}'}
              value={customHeaders()}
              onInput={(e) => setCustomHeaders(e.currentTarget.value)}
              rows={3}
              class="font-mono text-xs"
            />
          </div>
        </Match>
      </Switch>

      <div class="flex items-center gap-2">
        <input
          id="server-enabled"
          type="checkbox"
          checked={enabled()}
          onChange={(e) => setEnabled(e.currentTarget.checked)}
          class="h-4 w-4"
        />
        <label for="server-enabled" class="text-sm cursor-pointer">
          <T>Enable server</T>
        </label>
      </div>

      <div class="flex gap-2 justify-end pt-2">
        <Button type="button" variant="ghost" onClick={props.onCancel}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" disabled={props.isLoading}>
          <Show
            when={props.isLoading}
            fallback={props.server ? <T>Update</T> : <T>Create</T>}
          >
            {props.server ? <T>Updating...</T> : <T>Creating...</T>}
          </Show>
        </Button>
      </div>
    </form>
  )
}

const MCPServersTabContent: Component = () => {
  const t = useT()
  const auth = useAuth()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const queryClient = useQueryClient()
  const serversQuery = useMCPServersList(true, {
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  })
  // Silent: a partner's server is announced as its app, not as a server.
  const createServerMutation = useCreateMCPServer({ silent: true })
  const updateServerMutation = useUpdateMCPServer()
  const deleteServerMutation = useDeleteMCPServer()
  const startOAuthMutation = useStartMCPServerOAuth()
  const disconnectOAuthMutation = useDisconnectMCPServerOAuth()
  const refreshToolsMutation = useRefreshMCPServerTools()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [refreshingServerIds, setRefreshingServerIds] = createSignal<
    Set<string>
  >(new Set())
  const [showCreateForm, setShowCreateForm] = createSignal(false)
  const [editingServer, setEditingServer] = createSignal<MCPServer | null>(null)
  // Where focus goes back to when the create/edit form closes. "Add server"
  // re-renders as a new node, so it is reached through its ref instead.
  let formTrigger: HTMLElement | null = null
  let addServerButton: HTMLButtonElement | undefined
  const openServerForm = (server: MCPServer | null) => {
    formTrigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    if (server) setEditingServer(server)
    else setShowCreateForm(true)
  }
  const closeServerForm = () => {
    setShowCreateForm(false)
    setEditingServer(null)
    const trigger = formTrigger
    formTrigger = null
    scheduleRestoreFocusIfDropped(() =>
      trigger?.isConnected ? trigger : addServerButton
    )
  }
  const [expandedServerId, setExpandedServerId] = createSignal<string | null>(
    null
  )
  const [serverRecords, setServerRecords] = createStore<{
    items: MCPServer[]
  }>({ items: [] })
  const [serversResolved, setServersResolved] = createSignal(false)
  const servers = () => serverRecords.items
  // A branded connector is the partner's app, managed on Connectors with the
  // person's other apps; this page lists only their own custom servers.
  const customServers = () => servers().filter((server) => !server.connector)
  const brandedNames = () => [
    ...new Set(
      servers().flatMap((server) =>
        server.connector ? [server.connector.name] : []
      )
    ),
  ]
  const brandedConnectorOf = (serverId: string) =>
    servers().find((server) => server.id === serverId)?.connector

  // A "reconnect this server" notice (push, inbox, or a coding session's
  // link) opens /connections/mcp?reconnect=<id> (DITTO-1639). Land on that
  // server: expand it, mark it, scroll to it and focus its Reconnect button,
  // so one tap starts the sign-in. The tap has to be the person's own — a
  // sign-in popup opened without a gesture is blocked.
  const [searchParams, setSearchParams] = useSearchParams()
  const [reconnectTargetId, setReconnectTargetId] = createSignal<string | null>(
    null
  )
  const reconnectRequest = () => {
    const value = searchParams.reconnect
    return typeof value === "string" ? value.trim() : ""
  }
  createEffect(
    () => ({
      requested: reconnectRequest(),
      resolved: serversResolved(),
      known: servers().some((server) => server.id === reconnectRequest()),
      branded: brandedConnectorOf(reconnectRequest())?.id,
    }),
    ({ requested, resolved, known, branded }) => {
      if (!requested || !resolved) return
      // The URL asked once; consume it so Back or a reload does not re-run it.
      setSearchParams(
        { reconnect: undefined },
        { replace: true, scroll: false }
      )
      if (branded) {
        requestConnectorManager({ connectorId: branded, serverId: requested })
        return
      }
      if (!known) return
      setExpandedServerId(requested)
      setReconnectTargetId(requested)
      queueMicrotask(() => {
        const row = document.getElementById(mcpServerRowId(requested))
        row?.scrollIntoView?.({ block: "center" })
        row
          ?.querySelector<HTMLButtonElement>(
            "button[data-mcp-reconnect]:not([disabled])"
          )
          ?.focus()
      })
    }
  )
  let serversUID = auth.user()?.uid

  // Keep the mounted rows and their expanded editor stable through warm query
  // resets. Read the exact authenticated cache in an effect, never from a
  // render-time projection that turns pending data into an empty list.
  createEffect(
    () => [
      auth.user()?.uid,
      serversQuery.dataUpdatedAt,
      serversQuery.error,
      expandedServerId(),
      editingServer()?.id,
    ],
    () => {
      const uid = auth.user()?.uid
      void serversQuery.dataUpdatedAt
      const error = serversQuery.error
      if (
        !uid ||
        uid !== serversUID ||
        hasErrorStatus(error, 401) ||
        hasErrorStatus(error, 403)
      ) {
        serversUID = uid
        setServerRecords((state) => {
          state.items = []
        })
        setServersResolved(false)
        setExpandedServerId(null)
        setEditingServer(null)
        setShowCreateForm(false)
        if (!uid || hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
          return
      }
      const next = queryClient.getQueryData<{ servers: MCPServer[] }>([
        "mcpServers",
        uid,
      ])
      if (next === undefined) return
      setServerRecords((state) => {
        reconcile(next.servers, (item) => item.id)(state.items)
      })
      setServersResolved(true)
      if (
        expandedServerId() &&
        !next.servers.some((server) => server.id === expandedServerId())
      )
        setExpandedServerId(null)
      const editingID = editingServer()?.id
      if (editingID && !next.servers.some((server) => server.id === editingID))
        setEditingServer(null)
    }
  )
  // Each open sign-in window, by the server it signs in to.
  const oauthPopups = new Map<Window, string>()
  // One completion watch per server whose sign-in window is open.
  const oauthWatches = new Map<string, () => void>()
  const forgetOAuthServer = (serverId: string) => {
    oauthWatches.get(serverId)?.()
    for (const [popup, id] of oauthPopups)
      if (id === serverId) oauthPopups.delete(popup)
  }

  const refetchServers = () => {
    void queryClient.invalidateQueries({ queryKey: ["agent-tools"] })
    return queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
  }

  // The OAuth callback page posts a completion hint from the popup.
  onSettled(() => {
    const oauthCallbackOrigin = new URL(getAPIBaseURL(), window.location.href)
      .origin
    const handler = (event: MessageEvent) => {
      if (event.origin !== oauthCallbackOrigin) return
      const popup = event.source as Window | null
      const serverId = popup ? oauthPopups.get(popup) : undefined
      if (serverId === undefined) return
      if (event.data?.type !== "ditto-mcp-oauth") return
      // This hint already announces the result; the watch would repeat it.
      forgetOAuthServer(serverId)
      refetchServers()
      if (event.data.success) {
        toast.success("MCP server connected")
      }
    }
    window.addEventListener("message", handler)
    return () => {
      window.removeEventListener("message", handler)
      for (const stop of [...oauthWatches.values()]) stop()
      oauthPopups.clear()
    }
  })

  // The postMessage hint above only arrives while the popup still has its
  // opener, and most authorization servers sever it (Cross-Origin-Opener-
  // Policy), which also makes popup.closed read true at once. Ask the server
  // instead, until it reports this server connected.
  const watchOAuthServer = (serverId: string) => {
    oauthWatches.get(serverId)?.()
    const status = () =>
      servers().find((server) => server.id === serverId)?.oauth_status
    if (status() === "connected") {
      // A reconnect starts connected, so its status cannot say when it
      // finished. Refresh once, when the person comes back to this tab.
      const refreshOnReturn = () => {
        oauthWatches.delete(serverId)
        refetchServers()
      }
      window.addEventListener("focus", refreshOnReturn, { once: true })
      oauthWatches.set(serverId, () => {
        window.removeEventListener("focus", refreshOnReturn)
        oauthWatches.delete(serverId)
      })
      return
    }
    const stop = watchOAuthCompletion({
      refresh: refetchServers,
      isComplete: () => status() === "connected",
      onComplete: () => {
        forgetOAuthServer(serverId)
        toast.success("MCP server connected")
      },
    })
    oauthWatches.set(serverId, () => {
      stop()
      oauthWatches.delete(serverId)
    })
  }

  // Opens the server's OAuth authorization flow in a popup. Pass a pre-opened
  // popup when the triggering user gesture already happened (popup blockers
  // only allow window.open synchronously within a gesture).
  const connectOAuth = async (
    serverId: string,
    existingPopup?: Window | null
  ) => {
    const popup =
      existingPopup === undefined
        ? openSignInPopup("width=600,height=720", {
            useDesktopSystemBrowser: desktopSystemBrowserOAuth(),
            onOpenFailed: () => {
              forgetOAuthServer(serverId)
              toast.error(
                t(
                  msg(
                    "Couldn't open your browser or sign-in window. Try again."
                  )
                )
              )
            },
          })
        : existingPopup
    // Closing the window before the sign-in page loads is a cancel. Only a
    // browser that opened no window at all signs in using this tab.
    const cancelled = () =>
      Boolean(popup?.closed && !isDesktopExternalSignInPopup(popup))
    if (cancelled()) return
    // A handed-in window may have been opened without this.
    severOpener(popup)
    if (popup) oauthPopups.set(popup, serverId)
    try {
      track("mcp_servers", { action: "oauth_start" })
      const result = await startOAuthMutation.mutate(serverId)
      if (cancelled()) {
        if (popup) oauthPopups.delete(popup)
        return
      }
      const authorizationURL = requireSafeAuthorizationURL(
        result.authorization_url
      )
      if (popup && !popup.closed) {
        popup.location.href = authorizationURL
      } else if (!isDesktopExternalSignInPopup(popup)) {
        window.location.assign(authorizationURL)
      }
      if (popup && !(isDesktopExternalSignInPopup(popup) && popup.closed)) {
        watchOAuthServer(serverId)
      }
    } catch (error) {
      // Mutation errors are shown by the mutation hook; an unsafe sign-in
      // URL never reaches it (DITTO-3203).
      if (error instanceof UnsafeAuthorizationURLError)
        toast.error(
          t(
            msg(
              "This server's sign-in page isn't a secure https address, so Ditto didn't open it."
            )
          )
        )
      if (popup) oauthPopups.delete(popup)
      popup?.close()
    }
  }

  createEffect(
    () => ({
      request: pendingReconnect(),
      resolved: serversResolved(),
      oauthServerId: servers().find(
        (item) =>
          item.id === pendingReconnect()?.serverId &&
          item.config.auth_type === "oauth"
      )?.id,
      branded: brandedConnectorOf(pendingReconnect()?.serverId ?? "")?.id,
      error: serversQuery.error,
    }),
    ({ request, resolved, oauthServerId, branded, error }) => {
      if (!request) return
      const uid = auth.user()?.uid
      if (
        error &&
        (hasErrorStatus(error, 401) ||
          hasErrorStatus(error, 403) ||
          !uid ||
          queryClient.getQueryData(["mcpServers", uid]) === undefined)
      ) {
        clearMCPReconnect()
        return
      }
      // A failed refresh keeps the list already here, which is enough to
      // start signing in.
      if (!resolved) return
      if (branded) {
        // Its manager on Connectors signs in, in the window already open.
        clearMCPReconnect(false)
        requestConnectorManager({
          connectorId: branded,
          serverId: request.serverId,
          popup: oauthServerId ? request.popup : undefined,
        })
        if (!oauthServerId) request.popup?.close()
        return
      }
      if (!oauthServerId) {
        clearMCPReconnect()
        return
      }
      clearMCPReconnect(false)
      setExpandedServerId(oauthServerId)
      setReconnectTargetId(oauthServerId)
      void connectOAuth(oauthServerId, request.popup)
    }
  )

  const handleDisconnectOAuth = (serverId: string) => {
    track("mcp_servers", { action: "oauth_disconnect" })
    disconnectOAuthMutation.mutate(serverId)
  }

  const handleRefreshTools = async (server: MCPServer) => {
    if (refreshingServerIds().has(server.id)) return
    setRefreshingServerIds((prev) => {
      const next = new Set(prev)
      next.add(server.id)
      return next
    })
    flush()
    try {
      track("mcp_servers", { action: "refresh_tools" })
      await refreshToolsMutation.mutate({
        id: server.id,
        name: server.name,
      })
    } catch {
      // Error surfaced via notifyError in useRefreshMCPServerTools
    } finally {
      setRefreshingServerIds((prev) => {
        const next = new Set(prev)
        next.delete(server.id)
        return next
      })
    }
  }

  const handleCreateServer = async (request: CreateMCPServerRequest) => {
    const isOAuth = request.config.auth_type === "oauth"
    // Open the popup inside the submit gesture so it isn't blocked.
    let createdServerId: string | undefined
    const popup = isOAuth
      ? (openSignInPopup("width=600,height=720", {
          useDesktopSystemBrowser: desktopSystemBrowserOAuth(),
          onOpenFailed: () => {
            if (createdServerId) forgetOAuthServer(createdServerId)
            toast.error(
              t(msg("Couldn't open your browser or sign-in window. Try again."))
            )
          },
        }) ?? undefined)
      : undefined
    try {
      track("mcp_servers", { action: "create" })
      const created = await createServerMutation.mutate(request)
      createdServerId = created.id
      closeServerForm()
      // A partner's own server is that partner's app: it lives on Connectors,
      // and its sign-in runs from there.
      if (created.connector) {
        toast.success(
          t(msg("{{name}} is on Connectors with your other apps"), {
            name: created.connector.name,
          })
        )
        requestConnectorManager({
          connectorId: created.connector.id,
          serverId: created.id,
          popup: isOAuth ? (popup ?? null) : undefined,
        })
        if (!isOAuth) popup?.close()
        return
      }
      toast.success(t(msg("MCP server created")))
      if (isOAuth) {
        await connectOAuth(created.id, popup)
      }
    } catch {
      // Error handled by mutation hook
      popup?.close()
    }
  }

  const handleUpdateServer = async (request: CreateMCPServerRequest) => {
    const server = editingServer()
    if (!server) return

    try {
      track("mcp_servers", { action: "update" })
      await updateServerMutation.mutate({
        id: server.id,
        request,
      })
      closeServerForm()
    } catch {
      // Error handled by mutation hook
    }
  }

  const handleDeleteServer = (id: string) => {
    showConfirmationDialog({
      title: t(msg("Delete MCP server")),
      content: t(
        msg(
          "Are you sure you want to delete this server? This action cannot be undone."
        )
      ),
      confirmLabel: t(msg("Delete")),
      cancelLabel: t(msg("Cancel")),
      onConfirm: () => {
        track("mcp_servers", { action: "delete" })
        deleteServerMutation.mutate(id)
      },
      variant: "destructive",
    })
  }

  const handleToggleEnabled = (server: MCPServer) => {
    track("mcp_servers", {
      action: server.enabled ? "disable" : "enable",
    })
    updateServerMutation.mutate({
      id: server.id,
      request: { enabled: !server.enabled },
    })
  }

  const handleToggleExpand = (id: string) => {
    setExpandedServerId((current) => (current === id ? null : id))
  }

  return (
    <Switch>
      <Match when={auth.isLoading()}>
        <SettingsGroup
          title={<Skeleton class="h-6 w-32" />}
          bodyClass="space-y-4 p-4"
        >
          <Skeleton class="h-12 w-full" />
          <Skeleton class="h-12 w-full" />
        </SettingsGroup>
      </Match>
      <Match when={!auth.user()}>
        <SettingsGroup title={<T>Connected servers</T>}>
          <SettingsEmpty
            icon={<Server class="h-5 w-5" />}
            title={<T>Sign in required</T>}
            description={<T>Please log in to manage your MCP servers.</T>}
          />
        </SettingsGroup>
      </Match>
      <Match when={auth.user()}>
        <div class="space-y-6">
          {/* Create/Edit Form */}
          <Show when={showCreateForm() || editingServer()}>
            <SettingsGroup
              title={
                <Show when={editingServer()} fallback={<T>Create server</T>}>
                  <T>Edit server</T>
                </Show>
              }
              // A card on phones; flat above that, so the fields start at the
              // heading's edge.
              bodyClass="p-4 min-[560px]:px-0"
            >
              <ServerForm
                server={editingServer() || undefined}
                onSubmit={
                  editingServer() ? handleUpdateServer : handleCreateServer
                }
                onCancel={closeServerForm}
                isLoading={
                  createServerMutation.isPending ||
                  updateServerMutation.isPending
                }
              />
            </SettingsGroup>
          </Show>

          {/* Servers List */}
          <Show when={brandedNames().length > 0}>
            <div
              class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"
              data-testid="branded-connectors-moved"
            >
              <p class="text-sm text-muted-foreground">
                {brandedNames().length === 1
                  ? t(msg("{{name}} is on Connectors with your other apps."), {
                      name: brandedNames()[0],
                    })
                  : t(
                      msg("{{names}} are on Connectors with your other apps."),
                      {
                        names: new Intl.ListFormat(undefined, {
                          type: "conjunction",
                        }).format(brandedNames()),
                      }
                    )}
              </p>
              <Button
                type="button"
                variant="outline"
                class="min-h-11"
                onClick={() => requestSettings("apps")}
              >
                <T>Open Connectors</T>
              </Button>
            </div>
          </Show>

          <SettingsGroup
            title={<T>Connected servers</T>}
            description={
              <T>
                Add third-party MCP servers so Ditto can use their tools and
                resources in your conversations.
              </T>
            }
            action={
              <Show when={!showCreateForm() && !editingServer()}>
                <Button
                  ref={(element: HTMLButtonElement) => {
                    addServerButton = element
                  }}
                  variant="outline"
                  size="sm"
                  onClick={() => openServerForm(null)}
                >
                  <Plus class="h-4 w-4 mr-1" />
                  <T>Add server</T>
                </Button>
              </Show>
            }
          >
            <AccountReach mcp class="px-4 py-3" />
            <Switch>
              <Match when={serversQuery.isPending && !serversResolved()}>
                <div class="space-y-2">
                  <Skeleton class="h-12 w-full" />
                  <Skeleton class="h-12 w-full" />
                </div>
              </Match>
              <Match when={serversQuery.isError && !serversResolved()}>
                <ErrorState
                  title={t(msg("Couldn't load MCP servers"))}
                  message={
                    serversQuery.error?.message ||
                    t(msg("Something went wrong while loading your servers."))
                  }
                  onRetry={() => serversQuery.refetch()}
                />
              </Match>
              <Match when={true}>
                <Show
                  when={customServers().length > 0}
                  fallback={
                    <Show when={!showCreateForm() && !editingServer()}>
                      <SettingsEmpty
                        icon={<Server class="h-5 w-5" />}
                        title={<T>No third-party servers yet</T>}
                        description={
                          <T>Add one and Ditto can use its tools in chats</T>
                        }
                      />
                    </Show>
                  }
                >
                  <For each={customServers()}>
                    {(server) => (
                      <ServerRow
                        server={server}
                        onEdit={openServerForm}
                        onDelete={handleDeleteServer}
                        onToggleEnabled={handleToggleEnabled}
                        onToggleExpand={handleToggleExpand}
                        onConnectOAuth={connectOAuth}
                        onDisconnectOAuth={handleDisconnectOAuth}
                        onRefreshTools={handleRefreshTools}
                        isConnecting={startOAuthMutation.isPending}
                        isRefreshing={refreshingServerIds().has(server.id)}
                        isExpanded={expandedServerId() === server.id}
                        isReconnectTarget={reconnectTargetId() === server.id}
                      />
                    )}
                  </For>
                </Show>
              </Match>
            </Switch>
          </SettingsGroup>
        </div>
      </Match>
    </Switch>
  )
}

export default MCPServersTabContent

import { useQueryClient } from "@tanstack/solid-query"
import {
  Check,
  ChevronDown,
  ExternalLink,
  Key,
  Link2,
  Plus,
  Server,
  Trash2,
  Unlink,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { toast } from "sonner-solid"
import { CreateMCPServerRequest, MCPServer } from "@/api/mcpServers"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"
import {
  useCreateMCPServer,
  useDeleteMCPServer,
  useDisconnectMCPServerOAuth,
  useMCPServersList,
  useMCPServerTools,
  useStartMCPServerOAuth,
  useUpdateMCPServer,
} from "@/hooks/useMCPServers"
import { track } from "@/lib/analytics"
import { getAPIBaseURL } from "@/lib/apiBase"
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

const ServerRow: Component<{
  server: MCPServer
  onEdit: (server: MCPServer) => void
  onDelete: (id: string) => void
  onToggleEnabled: (server: MCPServer) => void
  onToggleExpand: (id: string) => void
  onConnectOAuth: (id: string) => void
  onDisconnectOAuth: (id: string) => void
  isConnecting: boolean
  isExpanded: boolean
}> = (props) => {
  const t = useT()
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
  createEffect(() => {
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
      setToolRecords("items", [])
      setToolsResolved(false)
      if (!uid || hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
        return
    }
    const next = queryClient.getQueryData<{
      tools: Array<{ name: string; description?: string }>
    }>(["mcpServerTools", props.server.id, uid])
    if (next !== undefined) {
      setToolRecords("items", reconcile(next.tools, { key: "name" }))
      setToolsResolved(true)
    }
  })

  const configSummary = () => {
    return props.server.config.url || t(msg("No URL configured"))
  }

  const isOAuth = () => props.server.config.auth_type === "oauth"
  const oauthStatus = () => props.server.oauth_status ?? "not_connected"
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
    <div class="rounded-lg border bg-card">
      <div class="flex items-center justify-between p-4">
        <button
          class="flex-1 flex items-start gap-3 text-left"
          onClick={() => props.onToggleExpand(props.server.id)}
        >
          <div
            class={cn(
              "h-8 w-8 rounded-full flex items-center justify-center flex-shrink-0",
              props.server.enabled ? "bg-green-500/10" : "bg-muted"
            )}
          >
            <Server
              class={cn(
                "h-4 w-4",
                props.server.enabled
                  ? "text-green-500"
                  : "text-muted-foreground"
              )}
            />
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-sm font-medium truncate">
                {props.server.name}
              </span>
              <Show when={!props.server.enabled}>
                <span class="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                  <T>Disabled</T>
                </span>
              </Show>
              <Show when={isOAuth()}>
                <span
                  class={cn(
                    "text-xs px-1.5 py-0.5 rounded whitespace-nowrap",
                    oauthStatus() === "connected"
                      ? "bg-green-500/10 text-green-600"
                      : "bg-amber-500/10 text-amber-600"
                  )}
                >
                  {oauthStatusLabel()}
                </span>
              </Show>
            </div>
            <div class="text-xs text-muted-foreground mt-1 truncate">
              {configSummary()}
            </div>
            <Show when={props.server.description}>
              <div class="text-xs text-muted-foreground mt-1">
                {props.server.description}
              </div>
            </Show>
          </div>
          <ChevronDown
            class={cn(
              "h-4 w-4 text-muted-foreground transition-transform flex-shrink-0",
              props.isExpanded && "rotate-180"
            )}
          />
        </button>
        <div class="flex items-center gap-1 ml-2">
          <Show when={isOAuth() && oauthStatus() !== "connected"}>
            <Button
              variant="ghost"
              size="sm"
              class="h-8 px-2 text-primary"
              onClick={() => props.onConnectOAuth(props.server.id)}
              disabled={props.isConnecting}
              aria-label="Connect via OAuth"
            >
              <Link2 class="h-4 w-4 mr-1" />
              Connect
            </Button>
          </Show>
          <Button
            variant="ghost"
            size="sm"
            class={cn(
              "h-8 w-8 p-0",
              props.server.enabled
                ? "text-green-500 hover:text-green-600"
                : "text-muted-foreground hover:text-foreground"
            )}
            onClick={() => props.onToggleEnabled(props.server)}
            aria-label={
              props.server.enabled
                ? t(msg("Disable server"))
                : t(msg("Enable server"))
            }
          >
            <Show when={props.server.enabled} fallback={<X class="h-4 w-4" />}>
              <Check class="h-4 w-4" />
            </Show>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            class="h-8 w-8 p-0"
            onClick={() => props.onEdit(props.server)}
            aria-label={t(msg("Edit server"))}
          >
            <ExternalLink class="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            class="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
            onClick={() => props.onDelete(props.server.id)}
            aria-label={t(msg("Delete server"))}
          >
            <Trash2 class="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Show when={props.isExpanded}>
        <div class="border-t px-4 py-3 space-y-2 bg-muted/30">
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
                    <T>Last Used:</T>
                  </span>
                  <span>{formatDate(lastUsed())}</span>
                </div>
              )}
            </Show>
          </div>

          <Show when={isOAuth()}>
            <div class="flex items-center justify-between">
              <span class="text-xs text-muted-foreground">
                OAuth connection
              </span>
              <div class="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-7 px-2 text-xs"
                  onClick={() => props.onConnectOAuth(props.server.id)}
                  disabled={props.isConnecting}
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
            <>
              <div class="mt-3">
                <div class="text-xs font-medium mb-1">
                  <T>Available Tools:</T>
                </div>
                <Switch>
                  <Match
                    when={
                      (toolsQuery.isLoading || toolsQuery.isPending) &&
                      !toolsResolved()
                    }
                  >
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
                              <div class="font-mono">{tool.name}</div>
                              <Show when={tool.description}>
                                <div class="text-muted-foreground mt-0.5">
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
            </>
          </Show>
        </div>
      </Show>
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
      transport: "sse",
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
        <label for="server-name" class="text-sm font-medium">
          <T>Name *</T>
        </label>
        <Input
          id="server-name"
          placeholder={t(msg("My MCP Server"))}
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
          required
        />
      </div>

      <div class="space-y-2">
        <label for="server-description" class="text-sm font-medium">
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
        <label for="server-url" class="text-sm font-medium">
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

      <div class="space-y-2">
        <label class="text-sm font-medium">
          <T>Authentication</T>
        </label>
        <div class="flex gap-2">
          <Button
            type="button"
            variant={authType() === "bearer" ? "default" : "outline"}
            size="sm"
            onClick={() => setAuthType("bearer")}
            class="flex-1"
          >
            <Key class="h-3.5 w-3.5 mr-1" />
            Bearer
          </Button>
          <Button
            type="button"
            variant={authType() === "x-api-key" ? "default" : "outline"}
            size="sm"
            onClick={() => setAuthType("x-api-key")}
            class="flex-1"
          >
            <Key class="h-3.5 w-3.5 mr-1" />
            X-API-Key
          </Button>
          <Button
            type="button"
            variant={authType() === "custom" ? "default" : "outline"}
            size="sm"
            onClick={() => setAuthType("custom")}
            class="flex-1"
          >
            <T>Custom</T>
          </Button>
          <Button
            type="button"
            variant={authType() === "oauth" ? "default" : "outline"}
            size="sm"
            onClick={() => setAuthType("oauth")}
            class="flex-1"
          >
            <Link2 class="h-3.5 w-3.5 mr-1" />
            OAuth
          </Button>
        </div>
      </div>

      <Switch>
        <Match when={authType() === "bearer"}>
          <div class="space-y-2">
            <label for="auth-bearer" class="text-sm font-medium">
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
            <label for="auth-apikey" class="text-sm font-medium">
              <T>API Key</T>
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
            <label for="auth-custom" class="text-sm font-medium">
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
  const queryClient = useQueryClient()
  const serversQuery = useMCPServersList()
  const createServerMutation = useCreateMCPServer()
  const updateServerMutation = useUpdateMCPServer()
  const deleteServerMutation = useDeleteMCPServer()
  const startOAuthMutation = useStartMCPServerOAuth()
  const disconnectOAuthMutation = useDisconnectMCPServerOAuth()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [showCreateForm, setShowCreateForm] = createSignal(false)
  const [editingServer, setEditingServer] = createSignal<MCPServer | null>(null)
  const [expandedServerId, setExpandedServerId] = createSignal<string | null>(
    null
  )
  const [serverRecords, setServerRecords] = createStore<{
    items: MCPServer[]
  }>({ items: [] })
  const [serversResolved, setServersResolved] = createSignal(false)
  const servers = () => serverRecords.items
  let serversUID = auth.user()?.uid

  // Keep the mounted rows and their expanded editor stable through warm query
  // resets. Read the exact authenticated cache in an effect, never from a
  // render-time projection that turns pending data into an empty list.
  createEffect(() => {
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
      setServerRecords("items", [])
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
    setServerRecords("items", reconcile(next.servers, { key: "id" }))
    setServersResolved(true)
    if (
      expandedServerId() &&
      !next.servers.some((server) => server.id === expandedServerId())
    )
      setExpandedServerId(null)
    const editingID = editingServer()?.id
    if (editingID && !next.servers.some((server) => server.id === editingID))
      setEditingServer(null)
  })
  const oauthPopups = new Map<
    Window,
    ReturnType<typeof setInterval> | undefined
  >()

  const refetchServers = () => {
    queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
  }

  // The OAuth callback page posts a completion hint from the popup.
  onMount(() => {
    const oauthCallbackOrigin = new URL(getAPIBaseURL(), window.location.href)
      .origin
    const handler = (event: MessageEvent) => {
      if (event.origin !== oauthCallbackOrigin) return
      const popup = event.source as Window | null
      if (!popup || !oauthPopups.has(popup)) return
      if (event.data?.type !== "ditto-mcp-oauth") return
      const timer = oauthPopups.get(popup)
      if (timer) clearInterval(timer)
      oauthPopups.delete(popup)
      refetchServers()
      if (event.data.success) {
        toast.success("MCP server connected")
      }
    }
    window.addEventListener("message", handler)
    onCleanup(() => {
      window.removeEventListener("message", handler)
      for (const timer of oauthPopups.values()) {
        if (timer) clearInterval(timer)
      }
      oauthPopups.clear()
    })
  })

  // Opens the server's OAuth authorization flow in a popup. Pass a pre-opened
  // popup when the triggering user gesture already happened (popup blockers
  // only allow window.open synchronously within a gesture).
  const connectOAuth = async (serverId: string, existingPopup?: Window) => {
    const popup =
      existingPopup ??
      window.open("about:blank", "_blank", "width=600,height=720")
    if (popup) oauthPopups.set(popup, undefined)
    try {
      track("mcp_servers", { action: "oauth_start" })
      const result = await startOAuthMutation.mutateAsync(serverId)
      if (popup && !popup.closed) {
        popup.location.href = result.authorization_url
      } else {
        window.location.assign(result.authorization_url)
      }
      if (popup) {
        // Fallback for browsers/flows where the postMessage hint never
        // arrives: refetch once the popup closes.
        const timer = setInterval(() => {
          if (popup.closed) {
            clearInterval(timer)
            oauthPopups.delete(popup)
            refetchServers()
          }
        }, 1000)
        oauthPopups.set(popup, timer)
      }
    } catch {
      // Error handled by mutation hook
      popup?.close()
    }
  }

  const handleDisconnectOAuth = (serverId: string) => {
    track("mcp_servers", { action: "oauth_disconnect" })
    disconnectOAuthMutation.mutate(serverId)
  }

  const handleCreateServer = async (request: CreateMCPServerRequest) => {
    const isOAuth = request.config.auth_type === "oauth"
    // Open the popup inside the submit gesture so it isn't blocked.
    const popup = isOAuth
      ? (window.open("about:blank", "_blank", "width=600,height=720") ??
        undefined)
      : undefined
    try {
      track("mcp_servers", { action: "create" })
      const created = await createServerMutation.mutateAsync(request)
      setShowCreateForm(false)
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
      await updateServerMutation.mutateAsync({
        id: server.id,
        request,
      })
      setEditingServer(null)
    } catch {
      // Error handled by mutation hook
    }
  }

  const handleDeleteServer = (id: string) => {
    showConfirmationDialog({
      title: t(msg("Delete MCP Server")),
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
        <div class="p-4">
          <T>Please log in to manage your MCP servers.</T>
        </div>
      </Match>
      <Match when={auth.user()}>
        <div class="p-4 space-y-6">
          {/* Info Section */}
          <Card>
            <CardHeader>
              <CardTitle>
                <T>MCP Servers</T>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p class="text-sm text-muted-foreground">
                <T>
                  Connect to 3rd party MCP servers to extend Ditto's
                  capabilities. MCP servers provide additional tools and
                  resources that Ditto can use in conversations.
                </T>
              </p>
            </CardContent>
          </Card>

          {/* Create/Edit Form */}
          <Show when={showCreateForm() || editingServer()}>
            <Card>
              <CardHeader>
                <CardTitle class="text-base">
                  <Show when={editingServer()} fallback={<T>Create Server</T>}>
                    <T>Edit Server</T>
                  </Show>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ServerForm
                  server={editingServer() || undefined}
                  onSubmit={
                    editingServer() ? handleUpdateServer : handleCreateServer
                  }
                  onCancel={() => {
                    setShowCreateForm(false)
                    setEditingServer(null)
                  }}
                  isLoading={
                    createServerMutation.isPending ||
                    updateServerMutation.isPending
                  }
                />
              </CardContent>
            </Card>
          </Show>

          {/* Servers List */}
          <Card>
            <CardHeader>
              <div class="flex items-center justify-between">
                <CardTitle class="text-base">
                  <T>Connected Servers</T>
                </CardTitle>
                <Show when={!showCreateForm() && !editingServer()}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowCreateForm(true)}
                  >
                    <Plus class="h-4 w-4 mr-1" />
                    <T>Add Server</T>
                  </Button>
                </Show>
              </div>
            </CardHeader>
            <CardContent>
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
                    when={servers().length > 0}
                    fallback={
                      <Show when={!showCreateForm() && !editingServer()}>
                        <div class="text-center py-8 text-sm text-muted-foreground">
                          <Server class="h-8 w-8 mx-auto mb-2 opacity-40" />
                          <p>
                            <T>No MCP servers configured</T>
                          </p>
                          <p class="text-xs mt-1">
                            <T>Add a server to extend Ditto's capabilities</T>
                          </p>
                        </div>
                      </Show>
                    }
                  >
                    <div class="space-y-2">
                      <For each={servers()}>
                        {(server) => (
                          <ServerRow
                            server={server}
                            onEdit={setEditingServer}
                            onDelete={handleDeleteServer}
                            onToggleEnabled={handleToggleEnabled}
                            onToggleExpand={handleToggleExpand}
                            onConnectOAuth={connectOAuth}
                            onDisconnectOAuth={handleDisconnectOAuth}
                            isConnecting={startOAuthMutation.isPending}
                            isExpanded={expandedServerId() === server.id}
                          />
                        )}
                      </For>
                    </div>
                  </Show>
                </Match>
              </Switch>
            </CardContent>
          </Card>
        </div>
      </Match>
    </Switch>
  )
}

export default MCPServersTabContent

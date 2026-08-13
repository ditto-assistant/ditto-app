import {
  Check,
  ChevronDown,
  ExternalLink,
  Key,
  Plus,
  Server,
  Trash2,
  X,
} from "@/components/v2/V2AppIcons"
import {
  Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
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
  useMCPServersList,
  useMCPServerTools,
  useUpdateMCPServer,
} from "@/hooks/useMCPServers"
import { track } from "@/lib/analytics"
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

const ServerRow: Component<{
  server: MCPServer
  onEdit: (server: MCPServer) => void
  onDelete: (id: string) => void
  onToggleEnabled: (server: MCPServer) => void
  onToggleExpand: (id: string) => void
  isExpanded: boolean
}> = (props) => {
  const t = useT()
  const toolsQuery = createMemo(() => {
    if (props.isExpanded && props.server.enabled) {
      return useMCPServerTools(props.server.id)
    }
    return null
  })

  const configSummary = () => {
    return props.server.config.url || t(msg("No URL configured"))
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

          <Show when={props.server.enabled && toolsQuery()}>
            {(query) => (
              <div class="mt-3">
                <div class="text-xs font-medium mb-1">
                  <T>Available Tools:</T>
                </div>
                <Switch>
                  <Match when={query().isLoading || query().isPending}>
                    <Skeleton class="h-8 w-full" />
                  </Match>
                  <Match when={query().error}>
                    <div class="text-xs text-destructive">
                      <T>Failed to load tools</T>
                    </div>
                  </Match>
                  <Match
                    when={
                      !query().isLoading &&
                      !query().isPending &&
                      query().data?.tools
                    }
                  >
                    {(tools) => (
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
                    )}
                  </Match>
                </Switch>
              </div>
            )}
          </Show>
        </div>
      </Show>
    </div>
  )
}

type AuthType = "bearer" | "x-api-key" | "custom"

function detectAuthType(headers?: Record<string, string>): AuthType {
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
  const detectedAuth = detectAuthType(existingHeaders)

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

    const request: CreateMCPServerRequest = {
      name: name().trim(),
      description: description().trim() || undefined,
      transport: "sse",
      enabled: enabled(),
      config: {
        url: url().trim(),
        headers,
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
  const serversQuery = useMCPServersList()
  const createServerMutation = useCreateMCPServer()
  const updateServerMutation = useUpdateMCPServer()
  const deleteServerMutation = useDeleteMCPServer()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [showCreateForm, setShowCreateForm] = createSignal(false)
  const [editingServer, setEditingServer] = createSignal<MCPServer | null>(null)
  const [expandedServerId, setExpandedServerId] = createSignal<string | null>(
    null
  )

  const servers = () =>
    serversQuery.isLoading || serversQuery.isPending
      ? []
      : serversQuery.data?.servers || []

  const handleCreateServer = async (request: CreateMCPServerRequest) => {
    try {
      track("mcp_servers", { action: "create" })
      await createServerMutation.mutateAsync(request)
      setShowCreateForm(false)
    } catch {
      // Error handled by mutation hook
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
      <Match when={auth.isLoading() || serversQuery.isLoading}>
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
                <Match when={serversQuery.isError && servers().length === 0}>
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

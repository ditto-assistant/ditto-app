import {
  Check,
  ChevronDown,
  ExternalLink,
  Plus,
  Server,
  Trash2,
  X,
} from "lucide-solid"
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
import {
  CreateMCPServerRequest,
  MCPServer,
  MCPServerTransport,
} from "@/api/mcpServers"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useCreateMCPServer,
  useDeleteMCPServer,
  useMCPServersList,
  useMCPServerTools,
  useUpdateMCPServer,
} from "@/hooks/useMCPServers"
import { cn } from "@/lib/utils"

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date)
}

const ServerRow: Component<{
  server: MCPServer
  onEdit: (server: MCPServer) => void
  onDelete: (id: string) => void
  onToggleExpand: (id: string) => void
  isExpanded: boolean
}> = (props) => {
  const toolsQuery = createMemo(() => {
    if (props.isExpanded && props.server.enabled) {
      return useMCPServerTools(props.server.id)
    }
    return null
  })

  const transportLabel = () => {
    return props.server.transport === "sse" ? "SSE" : "stdio"
  }

  const configSummary = () => {
    if (props.server.transport === "sse") {
      return props.server.config.url || "No URL configured"
    } else {
      return props.server.config.command || "No command configured"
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
              <span class="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                {transportLabel()}
              </span>
              <Show when={!props.server.enabled}>
                <span class="text-xs text-muted-foreground">Disabled</span>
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
            class="h-8 w-8 p-0"
            onClick={() => props.onEdit(props.server)}
            aria-label="Edit server"
          >
            <ExternalLink class="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            class="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
            onClick={() => props.onDelete(props.server.id)}
            aria-label="Delete server"
          >
            <Trash2 class="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Show when={props.isExpanded}>
        <div class="border-t px-4 py-3 space-y-2 bg-muted/30">
          <div class="text-xs space-y-1">
            <div class="flex justify-between">
              <span class="text-muted-foreground">Created:</span>
              <span>{formatDate(props.server.created_at)}</span>
            </div>
            <Show when={props.server.last_used_at}>
              {(lastUsed) => (
                <div class="flex justify-between">
                  <span class="text-muted-foreground">Last Used:</span>
                  <span>{formatDate(lastUsed())}</span>
                </div>
              )}
            </Show>
          </div>

          <Show when={props.server.enabled && toolsQuery()}>
            {(query) => (
              <div class="mt-3">
                <div class="text-xs font-medium mb-1">Available Tools:</div>
                <Switch>
                  <Match when={query().isLoading}>
                    <Skeleton class="h-8 w-full" />
                  </Match>
                  <Match when={query().error}>
                    <div class="text-xs text-destructive">
                      Failed to load tools
                    </div>
                  </Match>
                  <Match when={query().data?.tools}>
                    {(tools) => (
                      <Show
                        when={tools().length > 0}
                        fallback={
                          <div class="text-xs text-muted-foreground">
                            No tools available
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

const ServerForm: Component<{
  server?: MCPServer
  onSubmit: (request: CreateMCPServerRequest) => void
  onCancel: () => void
  isLoading: boolean
}> = (props) => {
  const [name, setName] = createSignal(props.server?.name || "")
  const [description, setDescription] = createSignal(
    props.server?.description || ""
  )
  const [transport, setTransport] = createSignal<MCPServerTransport>(
    props.server?.transport || "sse"
  )
  const [url, setUrl] = createSignal(props.server?.config.url || "")
  const [headers, setHeaders] = createSignal(
    props.server?.config.headers
      ? JSON.stringify(props.server.config.headers, null, 2)
      : ""
  )
  const [command, setCommand] = createSignal(props.server?.config.command || "")
  const [args, setArgs] = createSignal(
    props.server?.config.args ? props.server.config.args.join(" ") : ""
  )
  const [enabled, setEnabled] = createSignal(props.server?.enabled ?? true)

  const handleSubmit = (e: Event) => {
    e.preventDefault()

    if (!name().trim()) {
      toast.error("Server name is required")
      return
    }

    let parsedHeaders: Record<string, string> | undefined
    if (transport() === "sse" && headers().trim()) {
      try {
        parsedHeaders = JSON.parse(headers())
      } catch {
        toast.error("Invalid JSON in headers field")
        return
      }
    }

    const request: CreateMCPServerRequest = {
      name: name().trim(),
      description: description().trim() || undefined,
      transport: transport(),
      enabled: enabled(),
      config:
        transport() === "sse"
          ? {
              url: url().trim(),
              headers: parsedHeaders,
            }
          : {
              command: command().trim(),
              args: args().trim().split(/\s+/).filter(Boolean),
            },
    }

    props.onSubmit(request)
  }

  return (
    <form onSubmit={handleSubmit} class="space-y-4">
      <div class="space-y-2">
        <label for="server-name" class="text-sm font-medium">
          Name *
        </label>
        <Input
          id="server-name"
          placeholder="My MCP Server"
          value={name()}
          onInput={(e) => setName(e.currentTarget.value)}
          required
        />
      </div>

      <div class="space-y-2">
        <label for="server-description" class="text-sm font-medium">
          Description
        </label>
        <Input
          id="server-description"
          placeholder="Optional description"
          value={description()}
          onInput={(e) => setDescription(e.currentTarget.value)}
        />
      </div>

      <div class="space-y-2">
        <label class="text-sm font-medium">Transport</label>
        <div class="flex gap-2">
          <Button
            type="button"
            variant={transport() === "sse" ? "default" : "outline"}
            size="sm"
            onClick={() => setTransport("sse")}
            class="flex-1"
          >
            SSE
          </Button>
          <Button
            type="button"
            variant={transport() === "stdio" ? "default" : "outline"}
            size="sm"
            onClick={() => setTransport("stdio")}
            class="flex-1"
          >
            stdio
          </Button>
        </div>
      </div>

      <Show when={transport() === "sse"}>
        <div class="space-y-2">
          <label for="server-url" class="text-sm font-medium">
            URL *
          </label>
          <Input
            id="server-url"
            placeholder="https://example.com/mcp/sse"
            value={url()}
            onInput={(e) => setUrl(e.currentTarget.value)}
            required={transport() === "sse"}
          />
        </div>

        <div class="space-y-2">
          <label for="server-headers" class="text-sm font-medium">
            Headers (JSON)
          </label>
          <Textarea
            id="server-headers"
            placeholder='{"Authorization": "Bearer token"}'
            value={headers()}
            onInput={(e) => setHeaders(e.currentTarget.value)}
            rows={3}
            class="font-mono text-xs"
          />
        </div>
      </Show>

      <Show when={transport() === "stdio"}>
        <div class="space-y-2">
          <label for="server-command" class="text-sm font-medium">
            Command *
          </label>
          <Input
            id="server-command"
            placeholder="npx"
            value={command()}
            onInput={(e) => setCommand(e.currentTarget.value)}
            required={transport() === "stdio"}
          />
        </div>

        <div class="space-y-2">
          <label for="server-args" class="text-sm font-medium">
            Arguments
          </label>
          <Input
            id="server-args"
            placeholder="-y @modelcontextprotocol/server-filesystem"
            value={args()}
            onInput={(e) => setArgs(e.currentTarget.value)}
          />
          <p class="text-xs text-muted-foreground">Space-separated arguments</p>
        </div>
      </Show>

      <div class="flex items-center gap-2">
        <input
          id="server-enabled"
          type="checkbox"
          checked={enabled()}
          onChange={(e) => setEnabled(e.currentTarget.checked)}
          class="h-4 w-4"
        />
        <label for="server-enabled" class="text-sm cursor-pointer">
          Enable server
        </label>
      </div>

      <div class="flex gap-2 justify-end pt-2">
        <Button type="button" variant="ghost" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={props.isLoading}>
          <Show
            when={props.isLoading}
            fallback={props.server ? "Update" : "Create"}
          >
            {props.server ? "Updating..." : "Creating..."}
          </Show>
        </Button>
      </div>
    </form>
  )
}

const MCPServersTabContent: Component = () => {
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

  const servers = () => serversQuery.data?.servers || []

  const handleCreateServer = async (request: CreateMCPServerRequest) => {
    try {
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
      title: "Delete MCP Server",
      content:
        "Are you sure you want to delete this server? This action cannot be undone.",
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      onConfirm: () => deleteServerMutation.mutate(id),
      variant: "destructive",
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
        <div class="p-4">Please log in to manage your MCP servers.</div>
      </Match>
      <Match when={auth.user()}>
        <div class="p-4 space-y-6 h-full flex flex-col">
          {/* Info Section */}
          <Card>
            <CardHeader>
              <CardTitle>MCP Servers</CardTitle>
            </CardHeader>
            <CardContent>
              <p class="text-sm text-muted-foreground">
                Connect to 3rd party MCP servers to extend Ditto's capabilities.
                MCP servers provide additional tools and resources that Ditto
                can use in conversations.
              </p>
            </CardContent>
          </Card>

          {/* Create/Edit Form */}
          <Show when={showCreateForm() || editingServer()}>
            <Card>
              <CardHeader>
                <CardTitle class="text-base">
                  <Show when={editingServer()} fallback="Create Server">
                    Edit Server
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
                <CardTitle class="text-base">Connected Servers</CardTitle>
                <Show when={!showCreateForm() && !editingServer()}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowCreateForm(true)}
                  >
                    <Plus class="h-4 w-4 mr-1" />
                    Add Server
                  </Button>
                </Show>
              </div>
            </CardHeader>
            <CardContent>
              <Show
                when={servers().length > 0}
                fallback={
                  <Show when={!showCreateForm() && !editingServer()}>
                    <div class="text-center py-8 text-sm text-muted-foreground">
                      <Server class="h-8 w-8 mx-auto mb-2 opacity-40" />
                      <p>No MCP servers configured</p>
                      <p class="text-xs mt-1">
                        Add a server to extend Ditto's capabilities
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
                        onToggleExpand={handleToggleExpand}
                        isExpanded={expandedServerId() === server.id}
                      />
                    )}
                  </For>
                </div>
              </Show>
            </CardContent>
          </Card>
        </div>
      </Match>
    </Switch>
  )
}

export default MCPServersTabContent

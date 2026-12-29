import {
  type Accessor,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
  snapshot,
} from "solid-js"
import type { SpaceSharedMCPServer } from "@/api/appStore"
import { onNotificationScopeReset } from "@/components/notifications/notificationList"
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  Plug,
  Share2,
  Unlink,
  Wrench,
} from "@/components/shell/AppIcons"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  useRevokeSpaceSharedMCPServer,
  useShareMCPServerWithSpace,
  useSpaceSharedMCPServers,
  useSpaceSharedMCPServerTools,
} from "@/hooks/useAppStore"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useFeature } from "@/hooks/useFeatures"
import { useMCPServersList } from "@/hooks/useMCPServers"
import { msg, T, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"

function sharedByLabel(server: SpaceSharedMCPServer): string {
  if (server.sharedByHandle) return `@${server.sharedByHandle}`
  if (server.sharedByName) return server.sharedByName
  return "Space owner"
}

function SpaceMCPServerRow(props: {
  appId: Accessor<string>
  server: SpaceSharedMCPServer
  revoking: boolean
  onRevoke: (server: SpaceSharedMCPServer) => void
}) {
  const t = useT()
  const [expanded, setExpanded] = createSignal(false)
  const serverId = () => props.server.serverId
  const toolsQuery = useSpaceSharedMCPServerTools(
    props.appId,
    serverId,
    expanded
  )
  const tools = createMemo(() => {
    const data = queryData(toolsQuery)
    return data ? snapshot(data.tools) : []
  })

  const statusBadge = () => {
    if (!props.server.enabled) return t(msg("Disabled"))
    if (
      props.server.authType === "oauth" &&
      props.server.oauthStatus === "expired"
    ) {
      return t(msg("Reconnect needed"))
    }
    if (
      props.server.authType === "oauth" &&
      props.server.oauthStatus === "not_connected"
    ) {
      return t(msg("Not connected"))
    }
    return ""
  }

  return (
    <li
      class="rounded-lg border bg-card p-3"
      data-testid={`space-mcp-server-${props.server.serverId}`}
    >
      <div class="flex items-start justify-between gap-3">
        <div class="flex min-w-0 flex-1 items-start gap-2.5">
          <Plug class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <p class="truncate text-sm font-medium">{props.server.name}</p>
              <Show when={statusBadge()}>
                {(label) => <Badge variant="outline">{label()}</Badge>}
              </Show>
            </div>
            <p class="mt-0.5 text-xs text-muted-foreground">
              <T>
                Shared by <Var>{sharedByLabel(props.server)}</Var>
              </T>
            </p>
            <Show when={props.server.description}>
              <p class="mt-1 line-clamp-2 text-xs text-muted-foreground">
                {props.server.description}
              </p>
            </Show>
            <div class="mt-2">
              <button
                type="button"
                class="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                aria-expanded={expanded() ? "true" : "false"}
                onClick={() => setExpanded((prev) => !prev)}
                data-testid={`space-mcp-tools-toggle-${props.server.serverId}`}
              >
                <Show
                  when={expanded()}
                  fallback={<ChevronRight class="h-3.5 w-3.5" />}
                >
                  <ChevronDown class="h-3.5 w-3.5" />
                </Show>
                <Wrench class="h-3 w-3" />
                <T>Available tools</T>
              </button>
            </div>
          </div>
        </div>
        <Show when={props.server.canRevoke}>
          <Button
            size="sm"
            variant="outline"
            class="shrink-0 text-destructive"
            disabled={props.revoking}
            onClick={() => props.onRevoke(props.server)}
            data-testid={`space-mcp-revoke-${props.server.serverId}`}
          >
            <Unlink class="h-4 w-4" />
            <T>Revoke</T>
          </Button>
        </Show>
      </div>

      <Show when={expanded()}>
        <div class="mt-2.5 border-t pt-2.5">
          <Show
            when={!toolsQuery.isPending}
            fallback={
              <div class="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 class="h-3.5 w-3.5 animate-spin" />
                <T>Loading tools...</T>
              </div>
            }
          >
            <Show
              when={!toolsQuery.isError}
              fallback={
                <p class="text-xs text-muted-foreground">
                  <T>Could not load tools from this connection right now.</T>
                </p>
              }
            >
              <Show
                when={tools().length > 0}
                fallback={
                  <p class="text-xs text-muted-foreground">
                    <T>No tools reported by this connection.</T>
                  </p>
                }
              >
                <ul
                  class="space-y-1.5"
                  data-testid={`space-mcp-tools-list-${props.server.serverId}`}
                >
                  <For each={tools()} keyed={(tool) => tool.name}>
                    {(tool) => (
                      <li class="rounded bg-muted/40 px-2 py-1.5 text-xs">
                        <span class="font-mono font-medium">{tool().name}</span>
                        <Show when={tool().description}>
                          <p class="mt-0.5 text-muted-foreground">
                            {tool().description}
                          </p>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Show>
          </Show>
        </div>
      </Show>
    </li>
  )
}

export function SpaceMCPServersPanel(props: { appId: Accessor<string> }) {
  const t = useT()
  const { showConfirmationDialog } = useConfirmationDialog()
  const featureOn = useFeature("space_shared_mcp")
  const listQuery = useSpaceSharedMCPServers(props.appId)
  const shareMutation = useShareMCPServerWithSpace(props.appId)
  const revokeMutation = useRevokeSpaceSharedMCPServer(props.appId)
  const [selectedServerId, setSelectedServerId] = createSignal("")

  const listData = createMemo(() => {
    const raw = queryData(listQuery)
    return raw ? snapshot(raw) : undefined
  })
  const sharedServers = createMemo(() => listData()?.servers ?? [])
  const canShare = createMemo(
    () => featureOn() && listData()?.canShare === true
  )

  const personalServersQuery = useMCPServersList(canShare)
  const shareableServers = createMemo(() => {
    const data = queryData(personalServersQuery)
    if (!data) return []
    const alreadyShared = new Set(sharedServers().map((s) => s.serverId))
    return snapshot(data.servers).filter(
      (srv) => srv.enabled && !alreadyShared.has(srv.id)
    )
  })

  const visible = createMemo(
    () =>
      props.appId().length > 0 &&
      (sharedServers().length > 0 ||
        canShare() ||
        listQuery.isPending ||
        listQuery.isError)
  )

  // The dialog opens a frame later, so a double click would ask twice.
  let asking = false
  // A reset drops open questions without an answer.
  onCleanup(
    onNotificationScopeReset(() => {
      asking = false
    })
  )
  const handleShare = () => {
    const id = selectedServerId().trim()
    if (!id || asking || shareMutation.isPending) return
    const server = shareableServers().find((srv) => srv.id === id)
    if (!server) {
      setSelectedServerId("")
      return
    }
    const space = listData()?.spaceName || t(msg("this Space"))
    const appId = props.appId()
    asking = true
    showConfirmationDialog({
      title: t(msg("Share {{connection}} with {{space}}?"), {
        connection: server.name,
        space,
      }),
      content: t(
        msg(
          "Members of {{space}} can use {{connection}} through your account, even if they have no access to it themselves. To undo it, choose Revoke next to it in Spaces & sharing."
        ),
        { connection: server.name, space }
      ),
      confirmLabel: t(msg("Share with Space")),
      cancelLabel: t(msg("Cancel")),
      onCancel: () => {
        asking = false
      },
      onConfirm: async () => {
        try {
          // The mutation shares with the open Space, which may have changed.
          if (props.appId() === appId && !shareMutation.isPending) {
            // A refusal stays in the dialog, where it can be tried again.
            await shareMutation.mutate(id)
            setSelectedServerId("")
          }
        } finally {
          asking = false
        }
      },
    })
  }

  const confirmRevoke = (server: SpaceSharedMCPServer) => {
    showConfirmationDialog({
      title: t(msg("Revoke shared MCP connection")),
      content: t(
        msg(
          "Stop sharing {{name}} with this Space? Members will immediately lose access to its tools."
        ),
        { name: server.name }
      ),
      confirmLabel: t(msg("Revoke")),
      variant: "destructive",
      onConfirm: () => revokeMutation.mutate(server.serverId),
    })
  }

  return (
    <Show when={visible()}>
      <SettingsGroup
        title={<T>Shared MCP connections</T>}
        description={
          <T>
            Custom MCP connections shared with this Space run as their owner on
            a shared session. Members can use their tools in Space chats without
            seeing credentials.
          </T>
        }
        bodyClass="space-y-3"
      >
        <Show when={canShare()}>
          <div class="flex flex-wrap items-center gap-2">
            <select
              aria-label={t(msg("Select custom MCP connection to share"))}
              class="h-9 min-w-[200px] flex-1 rounded-md border border-input bg-background px-3 text-sm"
              value={selectedServerId()}
              onChange={(e) => setSelectedServerId(e.currentTarget.value)}
              data-testid="space-mcp-share-select"
            >
              <option value="">
                {shareableServers().length > 0
                  ? t(msg("Choose one of your MCP connections..."))
                  : t(msg("No additional enabled MCP connections to share"))}
              </option>
              <For each={shareableServers()} keyed={(item) => item.id}>
                {(srv) => <option value={srv().id}>{srv().name}</option>}
              </For>
            </select>
            <Button
              size="sm"
              disabled={!selectedServerId() || shareMutation.isPending}
              onClick={handleShare}
              data-testid="space-mcp-share-submit"
            >
              <Show
                when={shareMutation.isPending}
                fallback={<Share2 class="h-4 w-4" />}
              >
                <Loader2 class="h-4 w-4 animate-spin" />
              </Show>
              <T>Share with Space</T>
            </Button>
          </div>
        </Show>

        <Show
          when={!listQuery.isPending || sharedServers().length > 0}
          fallback={
            <div class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 class="h-4 w-4 animate-spin" />
              <T>Loading shared MCP connections...</T>
            </div>
          }
        >
          <Show
            when={!listQuery.isError || sharedServers().length > 0}
            fallback={
              <p class="text-sm text-destructive">
                <T>Could not load shared MCP connections.</T>
              </p>
            }
          >
            <Show
              when={sharedServers().length > 0}
              fallback={
                <p class="text-sm text-muted-foreground">
                  <T>No custom MCP connections shared with this Space yet.</T>
                </p>
              }
            >
              <ul
                class="space-y-2"
                aria-label={t(msg("Shared MCP connections"))}
                data-testid="space-mcp-servers-list"
              >
                <For each={sharedServers()} keyed={(item) => item.grantId}>
                  {(server) => (
                    <SpaceMCPServerRow
                      appId={props.appId}
                      server={server()}
                      revoking={revokeMutation.isPending}
                      onRevoke={confirmRevoke}
                    />
                  )}
                </For>
              </ul>
            </Show>
          </Show>
        </Show>
      </SettingsGroup>
    </Show>
  )
}

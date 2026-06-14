import {
  ArchiveRestore,
  ArrowRight,
  Check,
  LoaderCircle,
  Rocket,
  Search,
  Unlink,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { createQuery, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import hermesAgentIcon from "@/assets/integrations/hermesagent.jpg"
import openClawIcon from "@/assets/integrations/openclaw.svg"
import { disconnectFly, getFlyStatus, saveFlyToken } from "@/api/flyio"
import { SessionListSchema } from "@/api/sessions"
import type { Session } from "@/api/sessions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  mainSurface,
  returnFromSettings,
  setSettingsSurfaceTab,
  type SettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"

type AgentIntegrationLink = {
  href?: string
  settingsTab?: SettingsSurfaceTab
  label: string
  description: string
  icon?: string
  iconClass?: string
  mark?: string
  context: string
}

const integrationLinks: AgentIntegrationLink[] = [
  {
    href: "/connect/openclaw",
    label: "OpenClaw",
    description: "Install the ClawHub skill and create an API key.",
    icon: openClawIcon,
    iconClass: "bg-background",
    context: "connect_openclaw",
  },
  {
    href: "/connect/hermes",
    label: "Hermes Agent",
    description: "Add the Hermes skill tap and create an API key.",
    icon: hermesAgentIcon,
    iconClass: "bg-white",
    context: "connect_hermes",
  },
  {
    settingsTab: "mcp",
    label: "MCP Server",
    description: "Connect Codex, Claude, Cursor, and other MCP clients.",
    mark: "MCP",
    context: "connect_mcp",
  },
]

const IntegrationIcon: Component<{ link: AgentIntegrationLink }> = (props) => (
  <span
    class={cn(
      "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border bg-background",
      props.link.iconClass
    )}
  >
    {props.link.icon ? (
      <img src={props.link.icon} alt="" class="h-7 w-7 object-cover" />
    ) : (
      <span class="text-[11px] font-semibold tracking-wide text-primary">
        {props.link.mark}
      </span>
    )}
  </span>
)

const AgentIntegrationCard: Component<{ link: AgentIntegrationLink }> = (
  props
) => {
  const modal = useModal()
  const closeSettingsModal = modal.createCloseHandler(ModalId.settings)

  const handleClick = (event: MouseEvent) => {
    track("agent_integrations", {
      action: "navigate",
      context: props.link.context,
    })
    if (props.link.settingsTab) {
      event.preventDefault()
      setSettingsSurfaceTab(props.link.settingsTab)
      return
    }
    if (modal.getModalState(ModalId.settings)) {
      closeSettingsModal()
    }
    if (mainSurface() === "settings") {
      returnFromSettings()
    }
  }

  return (
    <a
      href={props.link.href ?? "#"}
      class="group flex items-center gap-3 rounded-lg border bg-background/70 p-4 transition-colors hover:bg-muted"
      onClick={handleClick}
    >
      <IntegrationIcon link={props.link} />
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-semibold text-foreground">
          {props.link.label}
        </span>
        <span class="mt-1 block text-xs leading-5 text-muted-foreground">
          {props.link.description}
        </span>
      </span>
      <ArrowRight class="h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
    </a>
  )
}

const AgentArchiveSection: Component = () => {
  const [search, setSearch] = createSignal("")
  const { updateThread } = useThreads()
  const archivedQuery = useDittoQuery({
    queryKey: ["sessions", "archived"],
    url: (userId) =>
      `/api/v3/users/${userId}/sessions?status=archived&limit=100`,
    schema: SessionListSchema,
    staleTime: 60 * 1000,
    fallback: { items: [] as Session[], nextCursor: "" },
  })

  const archivedSessions = createMemo(() => {
    if (archivedQuery.isLoading) return []
    return archivedQuery.data?.items ?? []
  })
  const filteredSessions = createMemo(() => {
    const term = search().trim().toLowerCase()
    if (!term) return archivedSessions()
    return archivedSessions().filter((session) =>
      session.title.toLowerCase().includes(term)
    )
  })

  const handleUnarchive = async (session: Session) => {
    try {
      await updateThread(session.id, { status: "active" })
      track("threads", { action: "unarchive", entry: "settings_archive" })
      toast.success("Agent restored")
    } catch {
      toast.error("Failed to restore agent")
    }
  }

  const formatDate = (dateStr: string) =>
    new Date(dateStr).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    })

  return (
    <Card>
      <CardHeader>
        <div class="flex items-center justify-between gap-3">
          <CardTitle>Archived agents</CardTitle>
          <Show when={archivedQuery.isFetching}>
            <LoaderCircle class="h-4 w-4 animate-spin text-muted-foreground" />
          </Show>
        </div>
      </CardHeader>
      <CardContent class="space-y-4">
        <div class="relative">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search()}
            onInput={(event) => setSearch(event.currentTarget.value)}
            class="pl-9"
            placeholder="Search archived agents"
            aria-label="Search archived agents"
          />
        </div>

        <Show
          when={filteredSessions().length > 0}
          fallback={
            <div class="rounded-md border border-dashed border-border px-4 py-8 text-center">
              <p class="text-sm text-muted-foreground">
                <Show when={search().trim()} fallback="No archived agents">
                  No archived agents match this search
                </Show>
              </p>
            </div>
          }
        >
          <div class="divide-y divide-border rounded-md border bg-background">
            <For each={filteredSessions()}>
              {(session) => (
                <div class="flex items-center gap-3 px-3 py-2.5">
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-sm font-medium text-foreground">
                      {session.title || "Untitled Agent"}
                    </div>
                    <div class="text-xs text-muted-foreground">
                      Archived agent - updated {formatDate(session.updatedAt)}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleUnarchive(session)}
                    aria-label={`Unarchive ${session.title || "agent"}`}
                  >
                    <ArchiveRestore class="h-4 w-4" />
                    Unarchive
                  </Button>
                </div>
              )}
            </For>
          </div>
        </Show>
      </CardContent>
    </Card>
  )
}

const FlyIoSection: Component = () => {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [token, setToken] = createSignal("")
  const [isSaving, setIsSaving] = createSignal(false)
  const [isDisconnecting, setIsDisconnecting] = createSignal(false)

  const status = createQuery(() => ({
    queryKey: ["fly-status", user()?.uid],
    queryFn: () => getFlyStatus(user()!.uid),
    enabled: !!user()?.uid,
    staleTime: 30_000,
  }))

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["fly-status", user()?.uid] })

  const handleSave = async () => {
    const value = token().trim()
    const uid = user()?.uid
    if (!value || !uid) return
    setIsSaving(true)
    try {
      await saveFlyToken(uid, value)
      setToken("")
      await refresh()
      track("agent_integrations", { action: "connect", context: "connect_fly" })
      toast.success("Fly.io connected")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save Fly.io token"
      )
    } finally {
      setIsSaving(false)
    }
  }

  const handleDisconnect = () => {
    showConfirmationDialog({
      title: "Disconnect Fly.io",
      content:
        "This removes your saved Fly.io token. Ditto Code will no longer be able to deploy your projects to Fly.io.",
      confirmLabel: "Disconnect",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: async () => {
        const uid = user()?.uid
        if (!uid) return
        setIsDisconnecting(true)
        try {
          await disconnectFly(uid)
          await refresh()
          track("agent_integrations", {
            action: "disconnect",
            context: "connect_fly",
          })
          toast.success("Fly.io disconnected")
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : "Failed to disconnect Fly.io"
          )
        } finally {
          setIsDisconnecting(false)
        }
      },
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle class="flex items-center gap-2 text-base">
          <Rocket class="h-5 w-5" />
          Fly.io
        </CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">
          Save a Fly.io API token so Ditto Code can deploy your projects to
          Fly.io when you ask. Create one with{" "}
          <code class="rounded bg-muted px-1 py-0.5 text-xs">
            flyctl tokens create deploy
          </code>{" "}
          or in the Fly.io dashboard. Your token is encrypted at rest.
        </p>

        <Show
          when={!status.isLoading}
          fallback={
            <div class="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle class="h-4 w-4 animate-spin" />
              Checking connection...
            </div>
          }
        >
          <Show
            when={status.data?.connected && status.data?.connection}
            fallback={
              <div class="flex flex-col gap-2 sm:flex-row">
                <Input
                  type="password"
                  value={token()}
                  onInput={(e) => setToken(e.currentTarget.value)}
                  placeholder="FlyV1 fm2_..."
                  aria-label="Fly.io API token"
                  autocomplete="off"
                />
                <Button
                  onClick={handleSave}
                  disabled={isSaving() || !token().trim()}
                  variant="outline"
                  class="gap-2 shrink-0"
                >
                  <Show when={isSaving()} fallback={<Rocket class="h-4 w-4" />}>
                    <LoaderCircle class="h-4 w-4 animate-spin" />
                  </Show>
                  {isSaving() ? "Saving..." : "Connect Fly.io"}
                </Button>
              </div>
            }
          >
            {(_) => {
              const conn = () => status.data!.connection!
              return (
                <div class="flex items-center justify-between rounded-lg border border-green-500/20 bg-green-500/5 p-3">
                  <div class="flex items-center gap-3">
                    <Rocket class="h-8 w-8 text-muted-foreground" />
                    <div>
                      <div class="flex items-center gap-2">
                        <span class="text-sm font-medium">Fly.io token</span>
                        <Badge
                          variant="default"
                          class="text-[10px] px-1.5 py-0 gap-1"
                        >
                          <Check class="h-3 w-3" />
                          Connected
                        </Badge>
                      </div>
                      <p class="text-xs text-muted-foreground">
                        Connected{" "}
                        {new Date(conn().createdAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleDisconnect}
                    disabled={isDisconnecting()}
                    class="text-red-400 hover:text-red-300 hover:bg-red-400/10 min-w-[44px] min-h-[44px]"
                    aria-label="Disconnect Fly.io"
                  >
                    <Show
                      when={isDisconnecting()}
                      fallback={<Unlink class="h-4 w-4" />}
                    >
                      <LoaderCircle class="h-4 w-4 animate-spin" />
                    </Show>
                  </Button>
                </div>
              )
            }}
          </Show>
        </Show>
      </CardContent>
    </Card>
  )
}

const AgentIntegrationsTabContent: Component = () => (
  <div class="space-y-4 p-4">
    <Card>
      <CardHeader>
        <CardTitle>Agent integrations</CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">
          Connect Ditto memory to agent tools. OpenClaw and Hermes use API keys
          through the Ditto CLI; MCP clients use the MCP server.
        </p>
        <div class="grid gap-3 lg:grid-cols-3">
          <For each={integrationLinks}>
            {(link) => <AgentIntegrationCard link={link} />}
          </For>
        </div>
      </CardContent>
    </Card>
    <FlyIoSection />
    <AgentArchiveSection />
  </div>
)

export default AgentIntegrationsTabContent

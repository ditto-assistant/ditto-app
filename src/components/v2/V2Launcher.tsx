import { For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { ChatAgent } from "@/api/chatAgents"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import {
  shouldShowV2ChatHistory,
  V2_ALL_DESTINATIONS,
  type V2PrimaryDestination,
} from "@/lib/v2Shell"
import V2AgentAvatar from "./V2AgentAvatar"
import { V2Icon, type V2IconName } from "./V2Brand"
import { destinationIcon } from "./V2MobileNavigation"
import {
  APP_LABELS,
  setSidebarDrill,
  useV2AgentPaneDirectory,
  type V2SidebarDrill,
} from "./v2AgentPane"
import "./V2Launcher.css"

/** Destinations that left the pane for the launcher, in the order shown. */
const TOOL_DESTINATIONS: readonly V2PrimaryDestination[] = [
  "files",
  "ai",
  "studio",
  "friends",
  "temporary",
]

/**
 * Everything that is not an agent, one click from the pane header
 * (DITTO-1753): messaging apps, coding clients and Ditto Code, and the tools
 * that used to be the icon rail. Apps and coding clients open their chats in
 * the pane, the same drill-in an agent's history uses.
 */
export default function V2Launcher(props: {
  onNavigate?: () => void
  /** Where the menu opens: beside the pane, or below it on a phone. */
  placement?: "bottom-start" | "bottom-end" | "right-start"
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const pane = useV2AgentPaneDirectory()
  const tools = () =>
    TOOL_DESTINATIONS.filter((id) =>
      V2_ALL_DESTINATIONS.some((item) => item.id === id)
    )
  const toolLabel = (id: V2PrimaryDestination): string =>
    id === "temporary"
      ? t(msg("Temporary chat"))
      : t(V2_ALL_DESTINATIONS.find((item) => item.id === id)!.label)

  const go = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  // The pane shows chats only on chat surfaces; leave Library or Customize
  // for the chat home first so the drill-in is visible. Drilling in does not
  // call onNavigate: on a phone the pane IS the drawer, and closing it would
  // hide the very chat list the user just asked for. Picking a chat row
  // closes the drawer.
  const drillInto = (next: V2SidebarDrill) => {
    if (
      !shouldShowV2ChatHistory(mainSurface()) ||
      mainSurface() === "temporary"
    )
      surfaces.openPrimary("chats")
    setSidebarDrill(next)
  }
  const clientName = (agent: ChatAgent) => agent.name || t(msg("Coding client"))

  const Cell = (cell: {
    label: string
    onSelect: () => void
    icon: () => JSX.Element
    badge?: number
    live?: boolean
  }) => (
    <DropdownMenuItem class="v2-launcher__cell" onSelect={cell.onSelect}>
      <span class="v2-launcher__icon" aria-hidden="true">
        {cell.icon()}
      </span>
      <span class="v2-launcher__label">{cell.label}</span>
      <Show when={(cell.badge ?? 0) > 0}>
        <span class="v2-launcher__badge">
          {cell.badge! > 99 ? "99+" : cell.badge}
          <span class="sr-only">
            {" "}
            <T>unread</T>
          </span>
        </span>
      </Show>
    </DropdownMenuItem>
  )

  return (
    <DropdownMenu
      modal={false}
      placement={props.placement ?? "bottom-start"}
      gutter={6}
    >
      <DropdownMenuTrigger
        class="v2-studio-icon-button v2-launcher__trigger"
        aria-label={
          pane.unreadApps() > 0
            ? t(msg("Apps, code and tools, {{count}} unread"), {
                count: pane.unreadApps(),
              })
            : t(msg("Apps, code and tools"))
        }
        title={t(msg("Apps, code and tools"))}
      >
        <V2Icon name="grid" />
        <Show when={pane.unreadApps() > 0}>
          <span class="v2-launcher__trigger-badge" aria-hidden="true">
            {pane.unreadApps() > 99 ? "99+" : pane.unreadApps()}
          </span>
        </Show>
      </DropdownMenuTrigger>
      <DropdownMenuContent class="v2-floating-menu v2-portal-scope v2-launcher">
        <DropdownMenuGroup class="v2-launcher__group">
          <DropdownMenuLabel class="v2-launcher__heading">
            <T>Apps</T>
          </DropdownMenuLabel>
          <div class="v2-launcher__grid">
            <For each={pane.apps()} keyed={(app) => app.provider}>
              {(app) => (
                <Cell
                  label={APP_LABELS[app().provider] ?? app().provider}
                  badge={app().unread ?? 0}
                  icon={() => (
                    <ConnectorLogo provider={app().provider} size={22} />
                  )}
                  onSelect={() =>
                    drillInto({ kind: "app", provider: app().provider })
                  }
                />
              )}
            </For>
            <Cell
              label={t(msg("Connect apps"))}
              icon={() => <V2Icon name="plus" size={18} />}
              onSelect={() => go(() => surfaces.openSettings("apps"))}
            />
          </div>
        </DropdownMenuGroup>
        <DropdownMenuGroup class="v2-launcher__group">
          <DropdownMenuLabel class="v2-launcher__heading">
            <T>Code</T>
          </DropdownMenuLabel>
          <div class="v2-launcher__grid">
            <Cell
              label={t(msg("Ditto Code"))}
              icon={() => <V2Icon name="code-mode" size={20} />}
              onSelect={() => go(() => surfaces.openPrimary("code"))}
            />
            <For each={pane.clients()} keyed={(agent) => agent.id}>
              {(agent) => (
                <Cell
                  label={clientName(agent())}
                  icon={() => <V2AgentAvatar agent={agent()} size={28} />}
                  onSelect={() => drillInto({ kind: "agent", agent: agent() })}
                />
              )}
            </For>
          </div>
        </DropdownMenuGroup>
        <DropdownMenuGroup class="v2-launcher__group">
          <DropdownMenuLabel class="v2-launcher__heading">
            <T>Tools</T>
          </DropdownMenuLabel>
          <div class="v2-launcher__grid">
            <For each={tools()}>
              {(id) => (
                <Cell
                  label={toolLabel(id)}
                  icon={() => (
                    <V2Icon
                      name={destinationIcon(id) as V2IconName}
                      size={20}
                    />
                  )}
                  onSelect={() =>
                    go(() =>
                      id === "temporary"
                        ? surfaces.openTemporaryChats()
                        : surfaces.openPrimary(id)
                    )
                  }
                />
              )}
            </For>
            <Cell
              label={t(msg("Memory"))}
              icon={() => <V2Icon name="memory-settings" size={20} />}
              onSelect={() => go(() => surfaces.openMemories())}
            />
            <Cell
              label={t(msg("Archive"))}
              icon={() => <V2Icon name="folder" size={20} />}
              onSelect={() => go(() => surfaces.openArchive())}
            />
          </div>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

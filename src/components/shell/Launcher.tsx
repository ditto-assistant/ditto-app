import { createSignal, For, Show } from "solid-js"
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
import { localServiceName, localServices } from "@/desktop/local-chat-state"
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import {
  ALL_DESTINATIONS,
  type PrimaryDestination,
  shouldShowChatHistory,
} from "@/lib/shell"
import AgentAvatar from "./AgentAvatar"
import { BrandIcon, type IconName } from "./Brand"
import { useSidebarContextMenus } from "./contextMenus/useSidebarContextMenus"
import { destinationIcon } from "./MobileNavigation"
import {
  APP_LABELS,
  isOtherAppsContainer,
  setSidebarDrill,
  type SidebarDrill,
  useAgentPaneDirectory,
} from "./agentPane"
import { focusCodeRouter } from "@/components/code/codeModeState"
import { routerEndpointName } from "./dittoCodeFilter"
import "./Launcher.css"

/** Destinations that left the pane for the launcher, in the order shown. */
const TOOL_DESTINATIONS: readonly PrimaryDestination[] = [
  "files",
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
export default function Launcher(props: {
  onNavigate?: () => void
  /** Where the menu opens: beside the pane, or below it on a phone. */
  placement?: "bottom-start" | "bottom-end" | "right-start"
  /** Rendered in the phone home bar, where a bottom search dock sits below it. */
  mobileHome?: boolean
  /** After an app's or client's chats open in the pane: the folded rail
      unfolds it, since the pane is where they show. */
  onDrill?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const chrome = useShellChrome()
  const pane = useAgentPaneDirectory()
  const contextMenus = useSidebarContextMenus()
  const tools = () =>
    TOOL_DESTINATIONS.filter((id) =>
      ALL_DESTINATIONS.some((item) => item.id === id)
    )
  const toolLabel = (id: PrimaryDestination): string =>
    id === "temporary"
      ? t(msg("Temporary chat"))
      : t(ALL_DESTINATIONS.find((item) => item.id === id)!.label)

  const go = (action: () => void) => {
    action()
    props.onNavigate?.()
  }
  // The pane shows chats only on chat surfaces; leave Library or Settings
  // for the chat home first so the drill-in is visible. Drilling in does not
  // call onNavigate: on a phone the pane IS the drawer, and closing it would
  // hide the very chat list the user just asked for. Picking a chat row
  // closes the drawer.
  const drillInto = (next: SidebarDrill) => {
    if (!shouldShowChatHistory(mainSurface()) || mainSurface() === "temporary")
      surfaces.openPrimary("chats")
    setSidebarDrill(next)
    props.onDrill?.()
  }
  // An inbox made before DITTO-2192 is still titled "MCP Inbox".
  const clientName = (agent: ChatAgent) =>
    isOtherAppsContainer(agent)
      ? t(msg("Other apps"))
      : agent.name || t(msg("Coding client"))

  const Cell = (cell: {
    label: string
    onSelect: () => void
    onContextMenu?: (event: MouseEvent) => void
    icon: () => JSX.Element
    badge?: number
    live?: boolean
  }) => (
    <DropdownMenuItem
      class="launcher__cell"
      onSelect={cell.onSelect}
      onContextMenu={cell.onContextMenu}
    >
      <span class="launcher__icon" aria-hidden="true">
        {cell.icon()}
      </span>
      <span class="launcher__label">{cell.label}</span>
      <Show when={(cell.badge ?? 0) > 0}>
        <span class="launcher__badge">
          {cell.badge! > 99 ? "99+" : cell.badge}
          <span class="sr-only">
            {" "}
            <T>unread</T>
          </span>
        </span>
      </Show>
    </DropdownMenuItem>
  )

  const [menuOpen, setMenuOpen] = createSignal(false)

  return (
    <DropdownMenu
      open={menuOpen()}
      onOpenChange={setMenuOpen}
      modal={false}
      placement={props.placement ?? "bottom-start"}
      gutter={6}
    >
      <DropdownMenuTrigger
        class="studio-icon-button launcher__trigger"
        aria-label={
          pane.unreadApps() > 0
            ? t(msg("Apps, code and tools, {{count}} unread"), {
                count: pane.unreadApps(),
              })
            : t(msg("Apps, code and tools"))
        }
        title={t(msg("Apps, code and tools"))}
        onContextMenu={(event: MouseEvent) => {
          contextMenus.openLauncherContextMenu(event, {
            unreadApps: pane.unreadApps(),
            onNavigate: props.onNavigate,
          })
          if (event.defaultPrevented) {
            setMenuOpen(false)
          }
        }}
      >
        <BrandIcon name="grid" />
        <Show when={pane.unreadApps() > 0}>
          <span class="launcher__trigger-badge" aria-hidden="true">
            {pane.unreadApps() > 99 ? "99+" : pane.unreadApps()}
          </span>
        </Show>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        class={
          props.mobileHome
            ? "floating-menu portal-scope launcher is-mobile-home-menu"
            : "floating-menu portal-scope launcher"
        }
      >
        <DropdownMenuGroup class="launcher__group">
          <DropdownMenuLabel class="launcher__heading">
            <T>Apps</T>
          </DropdownMenuLabel>
          <div class="launcher__grid">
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
                  onContextMenu={(event) => {
                    contextMenus.openAppContextMenu(event, app(), {
                      onOpen: () =>
                        drillInto({ kind: "app", provider: app().provider }),
                      onNavigate: props.onNavigate,
                    })
                    if (event.defaultPrevented) {
                      setMenuOpen(false)
                    }
                  }}
                />
              )}
            </For>
            {/* Settings stays shut during conversational onboarding. */}
            <Show when={chrome.shows("settings")}>
              <Cell
                label={t(msg("Connect apps"))}
                icon={() => <BrandIcon name="plus" size={18} />}
                onSelect={() => go(() => surfaces.openSettings("apps"))}
              />
            </Show>
          </div>
        </DropdownMenuGroup>
        <Show
          when={
            window.dittoDesktop?.channels &&
            localServices.some(
              (service) => service !== "discord" && service !== "googlemessages"
            )
          }
        >
          <DropdownMenuGroup class="launcher__group">
            <DropdownMenuLabel class="launcher__heading">
              <T>On this Mac</T>
            </DropdownMenuLabel>
            <div class="launcher__grid">
              <For
                each={localServices.filter(
                  (service) =>
                    service !== "discord" && service !== "googlemessages"
                )}
              >
                {(service) => (
                  <Cell
                    label={t(msg("{{service}} on this Mac"), {
                      service: localServiceName(service),
                    })}
                    icon={() => <ConnectorLogo provider={service} size={22} />}
                    onSelect={() =>
                      drillInto({ kind: "local", service: service })
                    }
                  />
                )}
              </For>
            </div>
          </DropdownMenuGroup>
        </Show>
        <DropdownMenuGroup class="launcher__group">
          <DropdownMenuLabel class="launcher__heading">
            <T>Code</T>
          </DropdownMenuLabel>
          <div class="launcher__grid">
            <Cell
              label={t(msg("Ditto Code"))}
              icon={() => <BrandIcon name="code-mode" size={20} />}
              onSelect={() => go(() => surfaces.openPrimary("code"))}
            />
            <For each={pane.clients()} keyed={(agent) => agent.id}>
              {(agent) => (
                <Cell
                  label={clientName(agent())}
                  icon={() => <AgentAvatar agent={agent()} size={28} />}
                  onSelect={() => drillInto({ kind: "agent", agent: agent() })}
                />
              )}
            </For>
            {/* Ditto Router endpoints and their recorded sessions
                (DITTO-2489): dev work, hosted in the Code tab rather than
                Apps or the agent list. */}
            <For each={pane.routers()} keyed={(agent) => agent.id}>
              {(agent) => (
                <Cell
                  label={routerEndpointName(agent()) || t(msg("Router"))}
                  icon={() => <AgentAvatar agent={agent()} size={28} />}
                  onSelect={() => {
                    focusCodeRouter(agent().id)
                    go(() => surfaces.openPrimary("code"))
                  }}
                />
              )}
            </For>
          </div>
        </DropdownMenuGroup>
        <DropdownMenuGroup class="launcher__group">
          <DropdownMenuLabel class="launcher__heading">
            <T>Tools</T>
          </DropdownMenuLabel>
          <div class="launcher__grid">
            <For each={tools()}>
              {(id) => (
                <Cell
                  label={toolLabel(id)}
                  icon={() => (
                    <BrandIcon
                      name={destinationIcon(id) as IconName}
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
              icon={() => <BrandIcon name="memory-settings" size={20} />}
              onSelect={() => go(() => surfaces.openMemories())}
            />
            <Cell
              label={t(msg("Archive"))}
              icon={() => <BrandIcon name="folder" size={20} />}
              onSelect={() => go(() => surfaces.openArchive())}
            />
            <Show when={chrome.shows("settings")}>
              <Cell
                label={t(msg("Settings"))}
                icon={() => <BrandIcon name="sliders" size={20} />}
                onSelect={() => go(() => surfaces.openSettings())}
              />
            </Show>
          </div>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

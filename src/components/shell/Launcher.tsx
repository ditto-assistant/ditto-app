import {
  createSignal,
  createUniqueId,
  For,
  lazy,
  Loading,
  Show,
} from "solid-js"
import { type JSX, Portal } from "@solidjs/web"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { mainSurface } from "@/hooks/useHomeScreen"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useFeature } from "@/hooks/useFeatures"
import { activeGraphIsStudent } from "@/lib/studentPrivateThread"
import { activeTodoRoute } from "@/lib/todoRoute"
import { localServiceName, localServices } from "@/desktop/local-chat-state"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import {
  ALL_DESTINATIONS,
  type PrimaryDestination,
  shouldShowChatHistory,
} from "@/lib/shell"
import { isComposingKey } from "@/lib/isComposingKey"
import { isDesktopApp } from "@/lib/platform"
import { prepareTool, type Tool } from "./prepareTool"
import type { InlineMenu } from "./inlineMenu"
import { BrandIcon, type IconName } from "./Brand"
import { useSidebarContextMenus } from "./contextMenus/useSidebarContextMenus"
import { destinationIcon } from "./MobileNavigation"
import {
  setSidebarDrill,
  type SidebarDrill,
  useAgentPaneDirectory,
} from "./agentPane"
import "./Launcher.css"

const MobileAppsSheet = lazy(() => import("./MobileAppsSheet"))

type LauncherTool = PrimaryDestination | "todos"

/** Destinations that left the pane for the launcher, in the order shown.
    Code joined them when the Chat/Code toggle went away, and To-dos when its
    row above the agents did. */
const TOOL_DESTINATIONS: readonly LauncherTool[] = [
  "code",
  "todos",
  "files",
  "studio",
  "friends",
  "temporary",
]

/** Tools (Code among them) and device-only clients. Chat owns the pane. */
export default function Launcher(props: {
  onNavigate?: () => void
  /** Where the menu opens: beside the pane, or below it on a phone. */
  placement?: "bottom-start" | "bottom-end" | "right-start"
  /** Rendered in the phone home bar, where a bottom search dock sits below it. */
  mobileHome?: boolean
  showApps?: boolean
  /** Opens the tools inside this element, in the page's flow, instead of in a
      menu floating over the chat. The open sidebar passes the slot above
      Ditto; the folded rail has no room for one. */
  inline?: InlineMenu
  /** After an app's or client's chats open in the pane: the folded rail
      unfolds it, since the pane is where they show. */
  onDrill?: () => void
}) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const pane = useAgentPaneDirectory()
  const contextMenus = useSidebarContextMenus()
  const activeGraph = useActiveGraphState()
  // A student space has Lessons, not Code.
  const isStudent = () => activeGraphIsStudent(activeGraph())
  const chrome = useShellChrome()
  const todoBoards = useFeature("todo_boards")
  // Only a Space with a board of its own offers To-dos, and only once
  // onboarding has revealed the workspace.
  const showTodos = () =>
    chrome.shows("workspace") &&
    todoBoards() &&
    !isStudent() &&
    !!activeTodoRoute(activeGraph())
  const tools = () =>
    TOOL_DESTINATIONS.filter((id) =>
      id === "todos"
        ? showTodos()
        : !(id === "code" && isStudent()) &&
          ALL_DESTINATIONS.some((item) => item.id === id)
    )
  const toolLabel = (id: LauncherTool): string => {
    if (id === "todos") return t(msg("To-dos"))
    if (id === "temporary") return t(msg("Temporary chat"))
    return t(ALL_DESTINATIONS.find((item) => item.id === id)!.label)
  }
  const toolIcon = (id: LauncherTool): IconName =>
    id === "todos" ? "card-stack-check" : destinationIcon(id)
  const openTool = (id: LauncherTool): void => {
    if (id === "todos") surfaces.openTodoBoard()
    else if (id === "temporary") surfaces.openTemporaryChats()
    else surfaces.openPrimary(id)
  }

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
  const Cell = (cell: {
    tool?: Tool
    label: string
    onSelect: () => void
    icon: () => JSX.Element
  }) => {
    function CellContents() {
      return (
        <>
          {" "}
          <span class="launcher__icon" aria-hidden="true">
            {cell.icon()}
          </span>
          <span class="launcher__label">{cell.label}</span>
        </>
      )
    }
    const prepareOnFocus = (event: { currentTarget: HTMLElement }) => {
      if (cell.tool && event.currentTarget.matches(":focus-visible"))
        prepareTool(cell.tool)
    }
    return (
      <Show
        when={props.showApps || props.inline}
        fallback={
          <DropdownMenuItem
            class="launcher__cell"
            onSelect={cell.onSelect}
            onPointerEnter={() => {
              if (cell.tool) prepareTool(cell.tool)
            }}
            onFocus={prepareOnFocus}
          >
            <CellContents />{" "}
          </DropdownMenuItem>
        }
      >
        <button
          type="button"
          class="launcher__cell"
          onPointerEnter={() => {
            if (cell.tool && props.inline) prepareTool(cell.tool)
          }}
          onFocus={(event) => {
            if (props.inline) prepareOnFocus(event)
          }}
          onClick={() => {
            setMenuOpen(false)
            cell.onSelect()
          }}
        >
          <CellContents />
        </button>
      </Show>
    )
  }
  const Tools = () => (
    <div class="launcher__grid">
      <For each={tools()}>
        {(id) => (
          <Cell
            tool={id}
            label={toolLabel(id)}
            icon={() => <BrandIcon name={toolIcon(id)} size={20} />}
            onSelect={() => go(() => openTool(id))}
          />
        )}
      </For>
      <Cell
        tool="memories"
        label={t(msg("Memories"))}
        icon={() => <BrandIcon name="memory-settings" size={20} />}
        onSelect={() => go(() => surfaces.openMemories())}
      />
      <Cell
        tool="archived"
        label={t(msg("Archive"))}
        icon={() => <BrandIcon name="folder" size={20} />}
        onSelect={() => go(() => surfaces.openArchive())}
      />
    </div>
  )
  const Group = (group: { label: string; children: JSX.Element }) => (
    <Show
      when={props.inline}
      fallback={
        <DropdownMenuGroup class="launcher__group">
          <DropdownMenuLabel class="launcher__heading">
            {group.label}
          </DropdownMenuLabel>
          {group.children}
        </DropdownMenuGroup>
      }
    >
      <div class="launcher__group" role="group" aria-label={group.label}>
        <div class="launcher__heading" aria-hidden="true">
          {group.label}
        </div>
        {group.children}
      </div>
    </Show>
  )
  // Discord and Google Messages have rows of their own in the pane.
  const clients = localServices.filter(
    (service) => service !== "discord" && service !== "googlemessages"
  )
  const Groups = () => (
    <>
      <Show when={window.dittoDesktop?.channels && clients.length > 0}>
        <Group label={t(msg("On this Mac"))}>
          <div class="launcher__grid">
            <For each={clients}>
              {(service) => (
                <Cell
                  label={t(msg("{{service}} on this Mac"), {
                    service: localServiceName(service),
                  })}
                  icon={() => <ConnectorLogo provider={service} size={22} />}
                  onSelect={() => drillInto({ kind: "local", service })}
                />
              )}
            </For>
          </div>
        </Group>
      </Show>
      <Group label={t(msg("Tools"))}>
        <Tools />
      </Group>
    </>
  )
  const [floatingOpen, setFloatingOpen] = createSignal(false)
  const menuOpen = () => props.inline?.open() ?? floatingOpen()
  const setMenuOpen = (open: boolean) => {
    if (props.inline) props.inline.setOpen(open)
    else setFloatingOpen(open)
  }
  const changeOpen = (open: boolean) => {
    setMenuOpen(open)
    if (!open) return
    // The first item can be activated immediately from the keyboard.
    if (tools()[0] === "code") prepareTool("code")
    // Electron ships these modules locally. On the web, wait for
    // pointer or keyboard intent before downloading either surface.
    if (isDesktopApp()) {
      if (tools().includes("temporary")) prepareTool("temporary")
      prepareTool("memories")
    }
  }
  const openContextMenu = (event: MouseEvent) => {
    contextMenus.openLauncherContextMenu(event, {
      unreadApps: pane.unreadApps(),
      onNavigate: props.onNavigate,
    })
    if (event.defaultPrevented) setMenuOpen(false)
  }

  const navigate = () => {
    setMenuOpen(false)
    props.onNavigate?.()
  }
  if (props.inline) {
    const inline = props.inline
    const panelId = createUniqueId()
    let trigger: HTMLButtonElement | undefined
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !menuOpen()) return
      event.preventDefault()
      event.stopPropagation()
      setMenuOpen(false)
      trigger?.focus()
    }
    return (
      <>
        <button
          ref={(element) => {
            trigger = element
          }}
          type="button"
          class="studio-icon-button launcher__trigger"
          aria-label={t(msg("Tools"))}
          title={t(msg("Tools"))}
          aria-expanded={menuOpen() ? "true" : "false"}
          aria-controls={menuOpen() ? panelId : undefined}
          onClick={() => changeOpen(!menuOpen())}
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.repeat && !isComposingKey(event))
              event.preventDefault()
            closeOnEscape(event)
          }}
          onContextMenu={openContextMenu}
        >
          <BrandIcon name="grid" />
        </button>
        <Show when={menuOpen() && inline.host()}>
          {(host) => (
            <Portal mount={host()}>
              <div class="studio-inline-menu-fold">
                <div
                  id={panelId}
                  class="launcher launcher--inline"
                  onKeyDown={closeOnEscape}
                >
                  <Groups />
                </div>
              </div>
            </Portal>
          )}
        </Show>
      </>
    )
  }
  return (
    <Show
      when={props.showApps}
      fallback={
        <DropdownMenu
          open={menuOpen()}
          onOpenChange={changeOpen}
          modal={false}
          placement={props.placement ?? "bottom-start"}
          gutter={6}
        >
          <DropdownMenuTrigger
            class="studio-icon-button launcher__trigger"
            aria-label={t(msg("Tools"))}
            title={t(msg("Tools"))}
            onContextMenu={openContextMenu}
          >
            <BrandIcon name="grid" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            class={
              props.mobileHome
                ? "floating-menu portal-scope launcher is-mobile-home-menu"
                : "floating-menu portal-scope launcher"
            }
          >
            <Groups />
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <button
        class="studio-icon-button launcher__trigger"
        type="button"
        aria-label={t(msg("Apps and tools"))}
        aria-haspopup="dialog"
        aria-expanded={menuOpen() ? "true" : "false"}
        onKeyDown={(event) => {
          // Back to agents can restore focus before Enter is released.
          if (event.key === "Enter" && event.repeat && !isComposingKey(event))
            event.preventDefault()
        }}
        onClick={() => setMenuOpen(true)}
      >
        <BrandIcon name="grid" size={24} />
        <Show when={pane.unreadApps() > 0}>
          <span class="home-apps-unread" aria-label={t(msg("Unread"))} />
        </Show>
      </button>
      <Show when={menuOpen()}>
        <Loading fallback={null}>
          <MobileAppsSheet
            pane={pane}
            close={() => setMenuOpen(false)}
            onNavigate={navigate}
            onConnect={
              chrome.shows("settings")
                ? () => {
                    surfaces.openSettings("apps")
                    navigate()
                  }
                : undefined
            }
          >
            <Tools />
          </MobileAppsSheet>
        </Loading>
      </Show>
    </Show>
  )
}

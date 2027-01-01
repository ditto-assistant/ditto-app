import { createSignal } from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import { BrandIcon } from "@/components/shell/Brand"
import {
  type SidebarContextMenus,
  useSidebarContextMenus,
} from "@/components/shell/contextMenus/useSidebarContextMenus"
import { useContextMenu } from "@/components/ui/context-menu"
import { msg, useT } from "@/i18n"

function fallbackAgent(props: {
  agentId: string
  agentName: string
  mainThreadId?: string
}): ChatAgent {
  return {
    id: props.agentId,
    kind: props.agentId === "main" ? "main" : "chat",
    name: props.agentName,
    mainThreadId: props.mainThreadId || props.agentId,
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 1,
    lastActivityAt: null,
    metadata: {},
    connections: [],
  }
}

/**
 * Lightweight overflow trigger (`···`) for one Ditto/agent row.
 *
 * Delegates to the single shared ContextMenuProvider and consolidated
 * sidebar menu builder so the `···` button and right-click/long-press always
 * present the exact same actions with zero per-row popover state or hooks.
 */
export default function AgentRowMenu(props: {
  agent?: ChatAgent
  agentId: string
  agentName: string
  mainThreadId?: string
  onNavigate?: () => void
  /**
   * Offer "New chat". Off once threads are folded into the main chat
   * (`fold_threads`, DITTO-2110): an agent then has one chat.
   */
  newThread?: boolean
  /** Offer "All chats": the agent's history in the pane. */
  onShowHistory?: () => void
  /** Offer "Archive agent" (never for Ditto, the main agent). */
  onArchive?: () => void
  /** Offer "Delete agent" (never for Ditto, the main agent). */
  onDelete?: () => void
  /** Called after the agent is moved to another Space. */
  onMoved?: () => void
  sections?: { id: string; name: string }[]
  sectionId?: string
  onNewSection?: () => void
  onMoveSection?: (id: string | null) => void
  /** Shared menu controller from the parent sidebar to avoid per-row hook setup. */
  contextMenus?: SidebarContextMenus
}) {
  const t = useT()
  const contextMenu = useContextMenu()
  const fallbackMenus = props.contextMenus
    ? undefined
    : useSidebarContextMenus()
  const [triggerEl, setTriggerEl] = createSignal<HTMLButtonElement | null>(null)

  const isOpen = () => contextMenu.isOpenFor(triggerEl())

  const openMenu = (anchor: HTMLButtonElement) => {
    const menus = props.contextMenus ?? fallbackMenus
    if (!menus) return
    const target = props.agent ?? fallbackAgent(props)
    menus.openAgentContextMenu({ anchor, returnFocusTo: anchor }, target, {
      displayName: props.agentName,
      newThread: props.newThread,
      canCustomize: !!props.agent,
      onShowHistory: props.onShowHistory,
      onArchive: props.onArchive,
      onDelete: props.onDelete,
      onNavigate: props.onNavigate,
      onMoved: props.onMoved,
      sections: props.sections,
      sectionId: props.sectionId,
      onNewSection: props.onNewSection,
      onMoveSection: props.onMoveSection,
    })
  }

  return (
    <button
      ref={setTriggerEl}
      type="button"
      class="agent-row-menu"
      aria-haspopup="menu"
      aria-expanded={isOpen() ? "true" : "false"}
      data-expanded={isOpen() ? "" : undefined}
      aria-label={
        (props.agent?.kind ?? fallbackAgent(props).kind) === "main"
          ? t(msg("Actions for {{name}}"), { name: props.agentName })
          : t(msg("Agent actions for {{name}}"), { name: props.agentName })
      }
      onKeyDown={(event) => {
        // Moving a row can return focus here before Enter is released.
        if (event.key === "Enter" && event.repeat) event.preventDefault()
      }}
      onClick={(event) => {
        event.stopPropagation()
        openMenu(event.currentTarget)
      }}
    >
      <BrandIcon name="more" />
    </button>
  )
}

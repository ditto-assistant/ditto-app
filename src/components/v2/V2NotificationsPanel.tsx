import {
  type Component,
  createEffect,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Portal } from "solid-js/web"
import {
  AlertTriangle,
  Bell,
  Bot,
  Check,
  FolderTree,
  Info,
  Link2,
  Share2,
  Users,
  X,
} from "lucide-solid"
import {
  isV2NotificationUnread,
  markAllV2NotificationsSeen,
  markV2NotificationSeen,
  toggleV2NotificationsPopover,
  type V2Notification,
  v2Notifications,
  v2NotificationsPopoverOpen,
  v2UnreadNotificationCount,
} from "@/components/v2/v2Notifications"
import { dismissV2Notification } from "@/hooks/useNotificationInbox"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { requestAgentTasks, requestThread } from "@/hooks/useHomeScreen"
import { useWorkspaceDirectory } from "@/hooks/useWorkspaceDirectory"
import { reviveV2GenUICard } from "@/components/v2/genUIDeckIndex"
import { v2CardSurfaceView } from "@/components/v2/v2CardSurfaceState"

const kindIcon = (entry: V2Notification) => {
  // A failure reads as a failure regardless of which family it came from —
  // "your agent task failed" should not wear the same neutral robot as
  // "your agent task finished".
  if (entry.severity === "critical" || entry.severity === "warning") {
    return AlertTriangle
  }
  switch (entry.kind) {
    case "gen_ui":
      return Check
    case "agent_job":
      return Bot
    case "friend":
      return Users
    case "share":
      return Share2
    case "memory":
      return FolderTree
    case "mcp":
      return Link2
    default:
      return Info
  }
}

const timeAgo = (timestamp: number): string => {
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (seconds < 60) return "now"
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/** Shared list body between the popover and the full-screen surface. */
export const V2NotificationList: Component<{
  emptyHint?: string
  onDismiss?: (entry: V2Notification) => void
}> = (props) => {
  const workspaceDirectory = useWorkspaceDirectory()
  const [pendingTaskEntry, setPendingTaskEntry] =
    createSignal<V2Notification | null>(null)

  const workspaceMatchesTaskScope = (
    workspace: ReturnType<typeof workspaceDirectory.activeWorkspace>,
    kgID: string
  ): boolean =>
    !!workspace && (kgID === "" ? workspace.isMain : workspace.kgID === kgID)

  const activate = (entry: V2Notification): void => {
    if (entry.taskTarget && workspaceDirectory.isPending()) {
      // The graph list is still loading, so an empty workspaces() result does
      // not mean access was revoked. Keep the row mounted and retry as soon as
      // its reactive pending accessor settles instead of opening the wrong
      // generic task list.
      setPendingTaskEntry(entry)
      return
    }
    toggleV2NotificationsPopover(false)
    // Reading a row IS acknowledging it — for a server-backed entry this also
    // POSTs the durable read, so the badge clears on every device, not just here.
    markV2NotificationSeen(entry.id)
    if (entry.cardUI) {
      // Resolve uiId → the card's CURRENT deck id at tap time. Message ids
      // churn (optimistic → streamed → persisted), so a deck id captured at
      // notify time can be stale by the time the row is tapped.
      reviveV2GenUICard(entry.cardUI)
      return
    }
    if (entry.taskTarget) {
      const activeWorkspace = workspaceDirectory.activeWorkspace()
      const targetWorkspace = workspaceDirectory
        .workspaces()
        .find((workspace) =>
          workspaceMatchesTaskScope(workspace, entry.taskTarget?.kgID ?? "")
        )
      if (!workspaceMatchesTaskScope(activeWorkspace, entry.taskTarget.kgID)) {
        if (!targetWorkspace) {
          // The notification names a graph the current directory cannot
          // resolve (for example, access was revoked). The task list is the
          // honest fallback; opening the id in the active graph would show the
          // wrong workspace or silently ignore the request.
          requestAgentTasks()
          return
        }
        workspaceDirectory.selectWorkspace(targetWorkspace)
      }
      // The request survives the graph transition. AgentJobsList consumes it
      // once its active user + kg scope matches this exact target.
      requestAgentTask(entry.taskTarget)
      return
    }
    // A conversation is opened by STATE, not by URL — v2 selects threads from
    // ThreadProvider, so assigning the URL would reload the whole app and still
    // land on whichever thread was already active.
    if (entry.thread) {
      requestThread(entry.thread)
      return
    }
    if (entry.href) {
      const target = new URL(entry.href, window.location.href)
      if (
        target.origin === window.location.origin &&
        target.pathname === "/agents"
      ) {
        requestAgentTasks()
        return
      }
      window.location.assign(entry.href)
    }
  }

  createEffect(() => {
    const entry = pendingTaskEntry()
    if (!entry || workspaceDirectory.isPending()) return
    setPendingTaskEntry(null)
    activate(entry)
  })

  return (
    <Show
      when={v2Notifications().length > 0}
      fallback={
        <div class="v2-notifications-empty">
          <Bell aria-hidden="true" />
          <strong>You're all caught up</strong>
          <span>
            {props.emptyHint ??
              "Agent updates, approvals, and connection changes land here."}
          </span>
        </div>
      }
    >
      <ul class="v2-notifications-list">
        <For each={v2Notifications()}>
          {(entry) => {
            const Icon = kindIcon(entry)
            return (
              <li
                class="v2-notification-item"
                classList={{ "is-dismissible": !!entry.serverId }}
              >
                <button
                  type="button"
                  class="v2-notification-row"
                  data-kind={entry.kind}
                  data-severity={entry.severity ?? "info"}
                  data-unread={isV2NotificationUnread(entry.id)}
                  onClick={() => activate(entry)}
                >
                  <span class="v2-notification-icon" aria-hidden="true">
                    <Icon />
                  </span>
                  <span class="v2-notification-copy">
                    <strong>{entry.title}</strong>
                    <span>{entry.body}</span>
                  </span>
                  <time class="v2-notification-time">
                    {timeAgo(entry.timestamp)}
                  </time>
                  {/* Unread is carried by more than the row tint: a dot the
                      screen reader announces, so "what's new" is not a
                      colour-only distinction. */}
                  <Show when={isV2NotificationUnread(entry.id)}>
                    <span class="v2-notification-unread-dot">
                      <span class="sr-only">Unread</span>
                    </span>
                  </Show>
                </button>
                {/* Dismiss is only offered for durable rows: a local entry
                    (a Gen UI card awaiting an answer) is removed by answering
                    it, and a dismiss button there would look like a way to
                    decline that silently drops the card instead. */}
                <Show when={entry.serverId}>
                  <button
                    type="button"
                    class="v2-notification-dismiss"
                    aria-label={`Dismiss: ${entry.title}`}
                    onClick={() => props.onDismiss?.(entry)}
                  >
                    <X aria-hidden="true" />
                  </button>
                </Show>
              </li>
            )
          }}
        </For>
      </ul>
    </Show>
  )
}

/**
 * Flush-top popover under the app header — the lightweight, non-interrupting
 * notification pattern the Aug 28 meeting picked. "View all" expands into the
 * full-screen surface that replaced the swipe deck.
 */
export const V2NotificationsPopover: Component<{
  onViewAll: () => void
}> = (props) => {
  // Escape closes the popover and hands focus back to the bell that opened
  // it, so keyboard users are not stranded behind the click-eating backdrop.
  createEffect(() => {
    if (!v2NotificationsPopoverOpen()) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      toggleV2NotificationsPopover(false)
      document.querySelector<HTMLElement>(".v2-card-indicator-toggle")?.focus()
    }
    document.addEventListener("keydown", onKeyDown)
    onCleanup(() => document.removeEventListener("keydown", onKeyDown))
  })

  return (
    <Show when={v2NotificationsPopoverOpen()}>
      {/* Portal to <body>: the bell lives in the shell header, whose
        backdrop-filter makes it the containing block for position:fixed —
        rendered in place, the panel positioned against (and was clipped by)
        the header instead of the viewport. */}
      <Portal>
        {/* v2-portal-scope re-establishes the theme tokens outside the shell
          subtree — without it every var() resolves to nothing at <body>. */}
        <div class="v2-portal-scope">
          <div
            class="v2-notifications-popover-backdrop"
            onClick={() => toggleV2NotificationsPopover(false)}
          />
          <section
            class="v2-notifications-popover"
            role="dialog"
            aria-label="Notifications"
          >
            <header class="v2-notifications-header">
              <h2>Notifications</h2>
              <div class="v2-notifications-header-actions">
                <Show when={v2UnreadNotificationCount() > 0}>
                  <button
                    type="button"
                    class="v2-notifications-view-all"
                    onClick={() => markAllV2NotificationsSeen()}
                  >
                    Mark all read
                  </button>
                </Show>
                <button
                  type="button"
                  class="v2-notifications-view-all"
                  onClick={() => {
                    toggleV2NotificationsPopover(false)
                    props.onViewAll()
                  }}
                >
                  View all
                </button>
              </div>
            </header>
            <V2NotificationList
              onDismiss={(entry) =>
                entry.serverId && dismissV2Notification(entry.serverId)
              }
            />
          </section>
        </div>
      </Portal>
    </Show>
  )
}

/** Full-screen notifications — the surface that used to be the card deck. */
export const V2NotificationsSurface: Component<{ onDone?: () => void }> = (
  props
) => {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let surfaceRef: HTMLElement | undefined

  // View all removes its popover trigger from the accessibility tree. Move
  // focus onto the named destination as it mounts so keyboard and screen
  // reader users are not dropped onto <body> with no announcement.
  onMount(() => {
    // Wait until the activating button's native click sequence has finished;
    // focusing synchronously is overwritten when the Portal removes that
    // button at the end of the same interaction.
    const focusFrame = requestAnimationFrame(() => surfaceRef?.focus())
    onCleanup(() => cancelAnimationFrame(focusFrame))
  })

  return (
    <section
      ref={surfaceRef}
      id="v2-attention-card-surface"
      class="v2-notifications-surface"
      aria-label="Notifications"
      tabIndex={-1}
    >
      <header class="v2-notifications-header is-surface">
        <h2>Notifications</h2>
        <div class="v2-notifications-header-actions">
          <button
            type="button"
            class="v2-notifications-view-all"
            onClick={() => markAllV2NotificationsSeen()}
          >
            Mark all read
          </button>
          <Show when={v2CardSurfaceView() === "cards" && props.onDone}>
            <button
              type="button"
              class="v2-notifications-view-all"
              onClick={() => props.onDone?.()}
            >
              Done
            </button>
          </Show>
        </div>
      </header>
      <V2NotificationList
        emptyHint="When Ditto has something for you — an agent finishing, a card to answer, a new connection — it appears here."
        onDismiss={(entry) =>
          entry.serverId && dismissV2Notification(entry.serverId)
        }
      />
    </section>
  )
}

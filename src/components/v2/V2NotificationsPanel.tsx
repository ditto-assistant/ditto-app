import {
  openWorkflowTarget,
  workflowDraftFromHref,
  workflowRunFromHref,
} from "@/components/workflows/workflowNavigation"
import { NotificationRunQuestion } from "@/components/workflows/NotificationRunQuestion"
import {
  children,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  on,
  onCleanup,
  Show,
} from "solid-js"
import {
  AlertTriangle,
  Bot,
  Check,
  CircleCheck,
  FolderTree,
  Info,
  Link2,
  Share2,
  ShieldAlert,
  Users,
  Workflow,
  X,
} from "lucide-solid"
import { toast } from "sonner-solid"
import {
  isV2NotificationUnread,
  markAllV2NotificationsSeen,
  markV2NotificationSeen,
  markV2NotificationsSeen,
  removeV2Notification,
  toggleV2NotificationsPopover,
  type V2Notification,
  v2Notifications,
  v2NotificationsPopoverOpen,
  v2UnreadNotificationCount,
} from "@/components/v2/v2Notifications"
import { applyUpdate } from "@/lib/updateService"
import { dismissV2Notification } from "@/hooks/useNotificationInbox"
import {
  type NotificationHistory,
  useNotificationHistory,
} from "@/hooks/useNotificationHistory"
import { useAuth } from "@/hooks/useAuth"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import {
  requestAgentTasks,
  requestFileSuggestionReview,
  requestThread,
} from "@/hooks/useHomeScreen"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import { reviveV2GenUICard } from "@/components/v2/genUIDeckIndex"
import {
  showV2Cards,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"
import {
  allowToolApproval,
  declineToolApproval,
} from "@/hooks/toolApprovalDecisions"
import { msg, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  errorPrimaryAction,
  formatErrorDetails,
  userFacingErrorFromEntry,
} from "@/lib/errors"
import {
  emptyHintForFilter,
  matchesNotificationFilter,
  NOTIFICATION_FILTERS,
  type NotificationFilter,
  readNotificationFilter,
  writeNotificationFilter,
} from "@/lib/notificationFilters"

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
    case "workflow":
      return Workflow
    case "friend":
      return Users
    case "share":
      return Share2
    case "memory":
      return FolderTree
    case "mcp":
      return Link2
    case "tool_approval":
      return ShieldAlert
    default:
      return Info
  }
}

/**
 * The run a "workflow needs you" entry is about, read from its link. Only for
 * that kind: other workflow notifications link to runs that ask nothing.
 */
const waitingRun = (
  entry: V2Notification
): { recipeId: string; runId: string } | undefined => {
  if (entry.serverKind !== "workflow_needs_you" || !entry.href) return undefined
  try {
    return workflowRunFromHref(new URL(entry.href, window.location.href))
  } catch {
    return undefined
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

/**
 * What an error entry opens to: the whole message, when and where it
 * happened, the reference, and the same button the toast offered. Only the
 * client-safe fields the entry holds — the drawer never had the raw error.
 */
const V2ErrorNotificationDetail: Component<{
  entry: V2Notification
  id: string
}> = (props) => {
  const t = useT()
  const facts = () => props.entry.error
  const when = () => new Date(props.entry.timestamp)
  const ue = () => userFacingErrorFromEntry(props.entry)
  const primary = () =>
    errorPrimaryAction(ue(), t, { where: facts()?.where, when: when() })
  const copyDetails = (): void => {
    void copyTextToClipboard(
      formatErrorDetails(ue(), { where: facts()?.where, when: when() })
    ).then((copied) => {
      if (copied) toast.success(t(msg("Error details copied")))
    })
  }
  return (
    <div class="v2-notification-error-detail" id={props.id}>
      <p class="v2-notification-error-message">{props.entry.body}</p>
      <dl class="v2-notification-error-facts">
        <div>
          <dt>{t(msg("When"))}</dt>
          <dd>
            <time datetime={when().toISOString()}>
              {when().toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "medium",
              })}
            </time>
          </dd>
        </div>
        <Show when={facts()?.where}>
          {(where) => (
            <div>
              <dt>{t(msg("Where"))}</dt>
              <dd>{where()}</dd>
            </div>
          )}
        </Show>
        <Show when={facts()?.ref}>
          {(ref) => (
            <div>
              <dt>{t(msg("Reference"))}</dt>
              <dd>
                <code>{ref()}</code>
              </dd>
            </div>
          )}
        </Show>
        <Show when={facts()?.code}>
          {(code) => (
            <div>
              <dt>{t(msg("Code"))}</dt>
              <dd>
                <code>{code()}</code>
              </dd>
            </div>
          )}
        </Show>
      </dl>
      <div class="v2-notification-actions">
        <Show when={primary()}>
          {(action) => (
            <button
              type="button"
              class="v2-notification-action is-primary"
              onClick={() => {
                // The fix (or the feedback draft) happens elsewhere in the
                // app; get the drawer out of the way first.
                toggleV2NotificationsPopover(false)
                action().onClick()
              }}
            >
              {action().label}
            </button>
          )}
        </Show>
        <button
          type="button"
          class="v2-notification-action"
          onClick={copyDetails}
        >
          {t(msg("Copy details"))}
        </button>
      </div>
    </div>
  )
}

/** Shared list body between the popover and the full-screen surface. */
export const V2NotificationList: Component<{
  emptyHint?: string
  onDismiss?: (entry: V2Notification) => void
  /** The rows to show; the whole feed when omitted (the popover). */
  entries?: V2Notification[]
  /** Rendered after the last row, and under the empty state. */
  footer?: JSX.Element
}> = (props) => {
  const rows = () => props.entries ?? v2Notifications()
  // Resolved once: only one of the two branches below is mounted at a time,
  // and the footer moves between them rather than being built twice.
  const footer = children(() => props.footer)
  const workspaceDirectory = useWorkspaceDirectory()
  const [pendingWorkspaceEntry, setPendingWorkspaceEntry] =
    createSignal<V2Notification | null>(null)
  // Which approval this pane is currently deciding. Held locally so the two
  // buttons on THAT row disable while it is in flight without freezing every
  // other pending approval in the list.
  const [decidingId, setDecidingId] = createSignal<string | null>(null)
  // The error entry whose detail is open. One at a time, so the list stays a
  // list rather than a wall of expanded panels.
  const [expandedErrorId, setExpandedErrorId] = createSignal<string | null>(
    null
  )

  const decide = (
    entry: V2Notification,
    action: "approve" | "reject"
  ): void => {
    const approvalId = entry.approvalId
    if (!approvalId || decidingId()) return
    setDecidingId(approvalId)
    // Deciding IS reading it. Leaving the row unread after the user has
    // answered leaves a badge for a question they already settled.
    markV2NotificationSeen(entry.id)
    const decision =
      action === "approve" ? allowToolApproval : declineToolApproval
    void decision(approvalId).finally(() => setDecidingId(null))
  }

  const workspaceMatchesGraphScope = (
    workspace: ReturnType<typeof workspaceDirectory.activeWorkspace>,
    kgID: string
  ): boolean =>
    !!workspace && (kgID === "" ? workspace.isMain : workspace.kgID === kgID)

  const activate = (entry: V2Notification): void => {
    if (entry.error) {
      // An error has nowhere to navigate to: its row opens in place, with the
      // detail the toast had no room for. Opening it is reading it.
      markV2NotificationSeen(entry.id)
      setExpandedErrorId((open) => (open === entry.id ? null : entry.id))
      return
    }
    if (
      (entry.taskTarget || entry.fileSuggestionTarget) &&
      workspaceDirectory.isPending()
    ) {
      // The graph list is still loading, so an empty workspaces() result does
      // not mean access was revoked. Keep the row mounted and retry as soon as
      // its reactive pending accessor settles instead of opening the wrong
      // generic task list.
      setPendingWorkspaceEntry(entry)
      return
    }
    toggleV2NotificationsPopover(false)
    // Reading a row IS acknowledging it — for a server-backed entry this also
    // POSTs the durable read, so the badge clears on every device, not just here.
    markV2NotificationSeen(entry.id)
    if (entry.action === "apply_update") {
      // Consent, given here rather than in the toast. applyUpdate() flushes
      // composer drafts before it activates the waiting worker.
      applyUpdate()
      return
    }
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
          workspaceMatchesGraphScope(workspace, entry.taskTarget?.kgID ?? "")
        )
      if (!workspaceMatchesGraphScope(activeWorkspace, entry.taskTarget.kgID)) {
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
    if (entry.fileSuggestionTarget) {
      const target = entry.fileSuggestionTarget
      const targetWorkspace = workspaceDirectory
        .workspaces()
        .find((workspace) => workspaceMatchesGraphScope(workspace, target.kgID))
      // The review request carries the backend kg id end-to-end, so it does
      // not need to rewrite the app's active graph just to inspect a batch.
      // Keeping the current graph stable also avoids resetting every shell
      // query. This runs in the click/effect handler, not during render, so
      // reading the directory's retained data cannot suspend the shell.
      requestFileSuggestionReview({
        ...target,
        workspaceName: targetWorkspace
          ? workspaceLabel(targetWorkspace)
          : "this memory",
        canWrite: targetWorkspace?.canWrite ?? false,
        accessState: targetWorkspace
          ? "available"
          : workspaceDirectory.error()
            ? "unknown"
            : "unavailable",
      })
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
      // A kept workflow draft opens in the editor without reloading the app.
      const draft = workflowDraftFromHref(target)
      if (draft) {
        openWorkflowTarget({ draftRecipeId: draft })
        return
      }
      // A run opens in place too: reloading the app to show one run loses
      // whatever the person was in the middle of.
      const run = workflowRunFromHref(target)
      if (run) {
        openWorkflowTarget(run)
        return
      }
      window.location.assign(entry.href)
    }
  }

  createEffect(() => {
    const entry = pendingWorkspaceEntry()
    if (!entry || workspaceDirectory.isPending()) return
    setPendingWorkspaceEntry(null)
    activate(entry)
  })

  return (
    <Show
      when={rows().length > 0}
      fallback={
        <div class="v2-notifications-empty">
          <span class="v2-notifications-empty-symbol">
            <CircleCheck aria-hidden="true" />
          </span>
          <div class="v2-notifications-empty-copy">
            <strong>You're all caught up</strong>
            <p>
              {props.emptyHint ??
                "Agent updates, approvals, and connection changes appear here."}
            </p>
          </div>
          {footer()}
        </div>
      }
    >
      <ul class="v2-notifications-list">
        <For each={rows()}>
          {(entry) => {
            const Icon = kindIcon(entry)
            const detailId = `v2-notification-detail-${entry.id.replace(/[^\w-]/g, "_")}`
            const expanded = () =>
              !!entry.error && expandedErrorId() === entry.id
            return (
              <li
                class="v2-notification-item"
                classList={{
                  "is-dismissible": !!entry.serverId || !!entry.error,
                  // A workflow's question is a third child of the row too
                  // (see the grid in v2.css): without this it is dealt into
                  // the 44px dismiss column.
                  "has-actions":
                    !!entry.approvalId ||
                    expanded() ||
                    (!entry.done && !!waitingRun(entry)),
                }}
              >
                <button
                  type="button"
                  class="v2-notification-row"
                  data-kind={entry.kind}
                  data-severity={entry.severity ?? "info"}
                  data-unread={isV2NotificationUnread(entry.id)}
                  aria-expanded={entry.error ? expanded() : undefined}
                  aria-controls={expanded() ? detailId : undefined}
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
                {/* An approval is answered here, not somewhere else. The
                    person who can allow a destructive call is usually not at
                    the machine that made it, and a queue you have to navigate
                    to is a queue that does not get cleared. */}
                <Show when={entry.approvalId}>
                  <div class="v2-notification-actions">
                    <button
                      type="button"
                      class="v2-notification-action is-primary"
                      disabled={!!decidingId()}
                      aria-label={`Allow ${entry.approvalTool || entry.title}`}
                      onClick={() => decide(entry, "approve")}
                    >
                      Allow
                    </button>
                    <button
                      type="button"
                      class="v2-notification-action"
                      disabled={!!decidingId()}
                      aria-label={`Don't run ${entry.approvalTool || entry.title}`}
                      onClick={() => decide(entry, "reject")}
                    >
                      Don't run
                    </button>
                  </div>
                </Show>
                {/* A workflow's question is answered here too, for the same
                    reason. Only while the row is unhandled: once answered the
                    run has moved on and there is nothing left to ask. */}
                <Show when={!entry.done && waitingRun(entry)}>
                  {(run) => (
                    <div class="v2-notification-actions">
                      <NotificationRunQuestion
                        recipeId={run().recipeId}
                        runId={run().runId}
                        // Answering IS reading it, as with an approval: the
                        // row must not keep its badge for a settled question.
                        onAnswered={() => markV2NotificationSeen(entry.id)}
                      />
                    </div>
                  )}
                </Show>
                <Show when={expanded()}>
                  <V2ErrorNotificationDetail entry={entry} id={detailId} />
                </Show>
                {/* Dismiss is only offered for durable rows and errors: a
                    local entry (a Gen UI card awaiting an answer) is removed
                    by answering it, and a dismiss button there would look like
                    a way to decline that silently drops the card instead. An
                    error has nothing to answer, so even its session-only copy
                    (inbox off, or not filed yet) can be cleared. */}
                <Show when={entry.serverId || entry.error}>
                  <button
                    type="button"
                    class="v2-notification-dismiss"
                    aria-label={`Dismiss: ${entry.title}`}
                    onClick={() =>
                      entry.serverId
                        ? props.onDismiss?.(entry)
                        : removeV2Notification(entry.id)
                    }
                  >
                    <X aria-hidden="true" />
                  </button>
                </Show>
              </li>
            )
          }}
        </For>
        <Show when={footer()}>
          <li class="v2-notifications-footer-row">{footer()}</li>
        </Show>
      </ul>
    </Show>
  )
}

/**
 * Notifications expand from the shell header, sharing its card and theme.
 * "View all" opens the full-screen notification surface.
 */
export const V2NotificationsPopover: Component = () => {
  let panelRef: HTMLElement | undefined
  const closeAndRestoreFocus = () => {
    const trigger = panelRef
      ?.closest(".v2-island-anchor")
      ?.querySelector<HTMLElement>(".v2-card-indicator-toggle")
    toggleV2NotificationsPopover(false)
    trigger?.focus({ preventScroll: true })
  }
  // Escape closes the popover and hands focus back to the bell that opened
  // it, so keyboard users return to the control that opened the drawer.
  createEffect(() => {
    if (!v2NotificationsPopoverOpen()) return
    queueMicrotask(() => {
      if (v2NotificationsPopoverOpen()) panelRef?.focus({ preventScroll: true })
    })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented)
        return
      event.preventDefault()
      closeAndRestoreFocus()
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (panelRef?.closest(".v2-island-anchor")?.contains(target)) return
      // These controls replace the drawer on click. Closing on pointerdown
      // first can restore the history shelf and move the target before mouseup.
      if (
        target instanceof Element &&
        target.closest(
          ".v2-shell-header .v2-workspace-trigger, .v2-shell-header .v2-header-search-trigger"
        )
      )
        return
      toggleV2NotificationsPopover(false)
    }
    document.addEventListener("keydown", onKeyDown)
    document.addEventListener("pointerdown", onPointerDown)
    onCleanup(() => {
      document.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("pointerdown", onPointerDown)
    })
  })

  return (
    <section
      ref={(element) => {
        panelRef = element
      }}
      id="v2-header-notifications-drawer"
      class="v2-notifications-popover v2-header-notifications-drawer"
      data-active={v2NotificationsPopoverOpen() ? "true" : "false"}
      inert={!v2NotificationsPopoverOpen()}
      aria-hidden={v2NotificationsPopoverOpen() ? undefined : "true"}
      role="dialog"
      tabindex={-1}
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
              showV2Cards()
            }}
          >
            View all
          </button>
          <button
            type="button"
            class="v2-icon-action"
            aria-label="Close notifications"
            onClick={closeAndRestoreFocus}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      </header>
      <V2NotificationList
        onDismiss={(entry) =>
          entry.serverId && dismissV2Notification(entry.serverId)
        }
      />
    </section>
  )
}

/**
 * The end of the center's list: load older rows, say when there are no more,
 * and offer a retry when a page failed. Older rows are only fetched on
 * request, so a person who never scrolls this far never pays for them.
 */
const V2NotificationHistoryFooter: Component<{
  history: NotificationHistory
}> = (props) => (
  <div class="v2-notifications-history">
    <Show when={props.history.canLoadOlder()}>
      <button
        type="button"
        class="v2-notifications-view-all"
        onClick={() => props.history.loadOlder()}
      >
        Show older
      </button>
    </Show>
    <Show when={props.history.loadingOlder()}>
      <span class="v2-notifications-history-status">Loading older…</span>
    </Show>
    <Show when={props.history.failed() && !props.history.loadingOlder()}>
      <span class="v2-notifications-history-status">
        Couldn't load older notifications.
      </span>
      <button
        type="button"
        class="v2-notifications-view-all"
        onClick={() => props.history.retry()}
      >
        Try again
      </button>
    </Show>
    <Show when={props.history.reachedEnd()}>
      <span class="v2-notifications-history-status">That's everything.</span>
    </Show>
    {/* Announced, not shown: the rows themselves are the visible result. */}
    <span class="sr-only" role="status" aria-live="polite">
      {props.history.olderCount() > 0
        ? `${props.history.olderCount()} older notifications loaded`
        : ""}
    </span>
  </div>
)

/** Full-screen notifications — the surface that used to be the card deck. */
export const V2NotificationsSurface: Component<{ onDone?: () => void }> = (
  props
) => {
  const { user: authUser } = useAuth()
  const uid = () => authUser()?.uid ?? ""
  const [filter, setFilter] = createSignal<NotificationFilter>(
    readNotificationFilter(uid())
  )
  // Another account has its own remembered filter.
  createEffect(
    on(uid, (next) => setFilter(readNotificationFilter(next)), { defer: true })
  )
  const chooseFilter = (next: NotificationFilter): void => {
    setFilter(next)
    writeNotificationFilter(uid(), next)
  }

  const history = useNotificationHistory(filter)

  const visible = createMemo(() =>
    v2Notifications().filter((entry) =>
      matchesNotificationFilter(entry, filter(), isV2NotificationUnread)
    )
  )
  const visibleUnread = () =>
    visible().filter((entry) => isV2NotificationUnread(entry.id))

  return (
    <section
      id="v2-attention-card-surface"
      class="v2-notifications-surface"
      aria-label="Notifications"
    >
      <header class="v2-notifications-header is-surface">
        <h2>Notifications</h2>
        <div class="v2-notifications-header-actions">
          <Show
            when={filter() !== "all"}
            fallback={
              <button
                type="button"
                class="v2-notifications-view-all"
                onClick={() => markAllV2NotificationsSeen()}
              >
                Mark all read
              </button>
            }
          >
            {/* Filtered, the button reads only what is on screen: "mark all"
                from inside Problems must not clear a pending approval. */}
            <Show when={visibleUnread().length > 0}>
              <button
                type="button"
                class="v2-notifications-view-all"
                onClick={() =>
                  markV2NotificationsSeen(
                    visibleUnread().map((entry) => entry.id)
                  )
                }
              >
                Mark these read
              </button>
            </Show>
          </Show>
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
      <div
        class="v2-notifications-filters"
        role="toolbar"
        aria-label="Filter notifications"
      >
        <For each={NOTIFICATION_FILTERS}>
          {(option) => (
            <button
              type="button"
              class="v2-notifications-filter"
              aria-pressed={filter() === option.id}
              onClick={() => chooseFilter(option.id)}
            >
              {option.label}
            </button>
          )}
        </For>
      </div>
      <V2NotificationList
        entries={visible()}
        emptyHint={emptyHintForFilter(filter())}
        onDismiss={(entry) =>
          entry.serverId && dismissV2Notification(entry.serverId)
        }
        footer={<V2NotificationHistoryFooter history={history} />}
      />
    </section>
  )
}

import {
  openWorkflowTarget,
  workflowDraftFromHref,
  workflowRunFromHref,
} from "@/components/workflows/workflowNavigation"
import { NotificationRunQuestion } from "@/components/workflows/NotificationRunQuestion"
import { type Component, createEffect, createSignal, For, Show } from "solid-js"
import {
  AlertTriangle,
  Bot,
  Check,
  CircleCheck,
  FolderTree,
  Info,
  Link2,
  LoaderCircle,
  Share2,
  ShieldAlert,
  Users,
  Workflow,
  X,
} from "lucide-solid"
import { toast } from "@/lib/toast"
import {
  dismissV2NotificationPeek,
  getV2Notification,
  getV2NotificationContent,
  getV2NotificationScopeRevision,
  isV2NotificationActionPending,
  isV2NotificationPending,
  isV2NotificationUnread,
  markAllV2NotificationsSeen,
  markV2NotificationSeen,
  removeV2Notification,
  runV2NotificationAction,
  runV2NotificationTask,
  toggleV2NotificationsPopover,
  upsertV2Notification,
  type V2Notification,
  v2Notifications,
  v2NotificationsPopoverOpen,
  v2UnreadNotificationCount,
} from "@/components/v2/v2Notifications"
import { openWhatsNewVersion } from "@/components/WhatsNew/whatsNewState"
import {
  applyUpdate,
  updateApplyError,
  updateApplying,
} from "@/lib/updateService"
import { getNotificationPendingLabel } from "./notificationActionLabel"
import { dismissV2Notification } from "@/hooks/useNotificationInbox"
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

const kindIcon = (entry: V2Notification) => {
  if (entry.feedback?.status === "loading") return LoaderCircle
  // A failure reads as a failure regardless of which family it came from —
  // "your agent task failed" should not wear the same neutral robot as
  // "your agent task finished".
  if (
    entry.feedback?.status === "error" ||
    entry.feedback?.status === "warning" ||
    entry.severity === "critical" ||
    entry.severity === "warning"
  ) {
    return AlertTriangle
  }
  if (entry.feedback?.status === "success") return Check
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

/** Reserve both labels so changing action state does not move nearby controls. */
export const V2NotificationActionLabel: Component<{
  label: string
  pendingLabel?: string
  pending: boolean
}> = (props) => {
  const t = useT()
  const progressLabel = () =>
    props.pendingLabel ?? t(msg(getNotificationPendingLabel(props.label)))
  return (
    <span class="v2-notification-action-label">
      <span class="is-reserved" aria-hidden="true">
        {props.label}
      </span>
      <span class="is-reserved" aria-hidden="true">
        {progressLabel()}
      </span>
      <span class="is-current" aria-live="polite">
        {props.pending ? progressLabel() : props.label}
      </span>
    </span>
  )
}

/** The same production decision path serves the arrival drawer and history. */
export async function runV2NotificationApproval(
  entry: V2Notification,
  decision: "approve" | "reject"
): Promise<void> {
  const approvalId = entry.approvalId
  if (!approvalId) return
  const revision = getV2NotificationScopeRevision()
  await runV2NotificationTask(entry.id, decision, async () => {
    const accepted = await (
      decision === "approve" ? allowToolApproval : declineToolApproval
    )(approvalId)
    if (revision !== getV2NotificationScopeRevision()) return false
    const current = getV2Notification(entry.id)
    if (!accepted) {
      if (current)
        upsertV2Notification({
          ...current,
          approvalId: undefined,
          body:
            decision === "approve"
              ? "Couldn’t confirm whether this tool ran. Checking its current status before another decision."
              : "Couldn’t confirm the decision. Checking its current status before another decision.",
        })
      return false
    }
    if (current)
      upsertV2Notification({ ...current, approvalId: undefined, done: true })
    return true
  })
}

export const V2NotificationApprovalActions: Component<{
  entry: V2Notification
}> = (props) => {
  const t = useT()
  return (
    <>
      <button
        type="button"
        class="v2-notification-action is-primary"
        disabled={isV2NotificationPending(props.entry.id)}
        aria-busy={
          isV2NotificationActionPending(props.entry.id, "approve")
            ? "true"
            : "false"
        }
        aria-label={t(
          isV2NotificationActionPending(props.entry.id, "approve")
            ? msg("Allowing {{tool}}…")
            : msg("Allow {{tool}}"),
          { tool: props.entry.approvalTool || props.entry.title }
        )}
        onClick={() => void runV2NotificationApproval(props.entry, "approve")}
      >
        <V2NotificationActionLabel
          label={t(msg("Allow"))}
          pendingLabel={t(msg("Allowing…"))}
          pending={isV2NotificationActionPending(props.entry.id, "approve")}
        />
      </button>
      <button
        type="button"
        class="v2-notification-action"
        disabled={isV2NotificationPending(props.entry.id)}
        aria-busy={
          isV2NotificationActionPending(props.entry.id, "reject")
            ? "true"
            : "false"
        }
        aria-label={t(
          isV2NotificationActionPending(props.entry.id, "reject")
            ? msg("Declining {{tool}}…")
            : msg("Don't run {{tool}}"),
          { tool: props.entry.approvalTool || props.entry.title }
        )}
        onClick={() => void runV2NotificationApproval(props.entry, "reject")}
      >
        <V2NotificationActionLabel
          label={t(msg("Don't run"))}
          pendingLabel={t(msg("Declining…"))}
          pending={isV2NotificationActionPending(props.entry.id, "reject")}
        />
      </button>
    </>
  )
}

/** Reuse the original callbacks whether an error is collapsed or expanded. */
const V2NotificationFeedbackActions: Component<{
  entry: V2Notification
}> = (props) => {
  return (
    <For each={props.entry.feedback?.actions}>
      {(action) => {
        const pending = () =>
          isV2NotificationActionPending(props.entry.id, action.id)
        return (
          <button
            type="button"
            class={[
              "v2-notification-action",
              { "is-primary": action.role === "primary" },
            ]}
            disabled={isV2NotificationPending(props.entry.id)}
            aria-busy={pending() ? "true" : "false"}
            onClick={(event) =>
              void runV2NotificationAction(props.entry.id, action.id, event)
            }
          >
            <V2NotificationActionLabel
              label={action.label}
              pendingLabel={action.pendingLabel}
              pending={pending()}
            />
          </button>
        )
      }}
    </For>
  )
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
  const copyDetails = async (): Promise<boolean> => {
    const copied = await copyTextToClipboard(
      formatErrorDetails(ue(), { where: facts()?.where, when: when() })
    )
    if (copied) toast.success(t(msg("Error details copied")))
    return copied
  }
  return (
    <div class="v2-notification-error-detail" id={props.id}>
      <p class="v2-notification-error-message">{props.entry.body}</p>

      <div class="v2-notification-actions">
        <Show
          when={props.entry.feedback?.actions?.length}
          fallback={
            <>
              <Show when={primary()}>
                {(action) => (
                  <button
                    type="button"
                    class="v2-notification-action is-primary"
                    disabled={isV2NotificationPending(props.entry.id)}
                    aria-busy={
                      isV2NotificationActionPending(props.entry.id, "primary")
                        ? "true"
                        : "false"
                    }
                    onClick={() =>
                      void runV2NotificationTask(
                        props.entry.id,
                        "primary",
                        () => {
                          // The fix (or the feedback draft) happens elsewhere in the
                          // app; get the drawer out of the way first.
                          toggleV2NotificationsPopover(false)
                          return action().onClick()
                        }
                      )
                    }
                  >
                    <V2NotificationActionLabel
                      label={action().label}
                      pending={isV2NotificationActionPending(
                        props.entry.id,
                        "primary"
                      )}
                    />
                  </button>
                )}
              </Show>
              <button
                type="button"
                class="v2-notification-action"
                disabled={isV2NotificationPending(props.entry.id)}
                aria-busy={
                  isV2NotificationActionPending(props.entry.id, "copy")
                    ? "true"
                    : "false"
                }
                onClick={() =>
                  void runV2NotificationTask(
                    props.entry.id,
                    "copy",
                    copyDetails
                  )
                }
              >
                <V2NotificationActionLabel
                  label={t(msg("Copy details"))}
                  pendingLabel={t(msg("Copying…"))}
                  pending={isV2NotificationActionPending(
                    props.entry.id,
                    "copy"
                  )}
                />
              </button>
            </>
          }
        >
          <V2NotificationFeedbackActions entry={props.entry} />
        </Show>
      </div>
      <Show when={facts()?.where || facts()?.ref || facts()?.code}>
        <details class="v2-feedback-diagnostics">
          <summary>{t(msg("Technical details"))}</summary>
          <dl class="v2-notification-error-facts">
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
        </details>
      </Show>
    </div>
  )
}

/** Shared list body between the popover and the full-screen surface. */
export const V2NotificationList: Component<{
  emptyHint?: string
  onDismiss?: (entry: V2Notification) => void
}> = (props) => {
  const t = useT()
  const workspaceDirectory = useWorkspaceDirectory()
  const [pendingWorkspaceEntry, setPendingWorkspaceEntry] =
    createSignal<V2Notification | null>(null)
  // The error entry whose detail is open. One at a time, so the list stays a
  // list rather than a wall of expanded panels.
  const [expandedErrorId, setExpandedErrorId] = createSignal<string | null>(
    null
  )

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
      // This drawer action is the user's consent to apply the waiting worker.
      // applyUpdate() flushes composer drafts before activation.
      applyUpdate()
      return
    }
    if (entry.releaseNotesVersion) {
      openWhatsNewVersion(entry.releaseNotesVersion)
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

  createEffect(
    () => (workspaceDirectory.isPending() ? null : pendingWorkspaceEntry()),
    (entry) => {
      if (!entry) return
      setPendingWorkspaceEntry(null)
      activate(entry)
    }
  )

  return (
    <Show
      when={v2Notifications().length > 0}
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
        </div>
      }
    >
      <ul class="v2-notifications-list">
        <For each={v2Notifications()}>
          {(entry) => {
            const Icon = kindIcon(entry)
            const detailId = `v2-notification-detail-${entry.id.replace(/[^\w-]/g, "_")}`
            const expanded = () =>
              !!entry.error && expandedErrorId() === entry.id
            return (
              <li
                class={[
                  "v2-notification-item",
                  {
                    "is-dismissible":
                      entry.action !== "apply_update" &&
                      (!!entry.serverId || !!entry.error || !!entry.feedback) &&
                      entry.feedback?.dismissible !== false,
                    // A workflow's question is a third child of the row too
                    // (see the grid in v2.css): without this it is dealt into
                    // the 44px dismiss column.
                    "has-actions":
                      !!entry.feedback?.actions?.length ||
                      !!entry.approvalId ||
                      entry.action === "apply_update" ||
                      expanded() ||
                      (!entry.done && !!waitingRun(entry)),
                  },
                ]}
                data-expanded={expanded() ? "true" : "false"}
              >
                <button
                  type="button"
                  class="v2-notification-row"
                  data-kind={entry.kind}
                  data-severity={entry.severity ?? "info"}
                  data-unread={isV2NotificationUnread(entry.id)}
                  aria-expanded={
                    entry.error ? (expanded() ? "true" : "false") : undefined
                  }
                  aria-controls={expanded() ? detailId : undefined}
                  onClick={() =>
                    entry.action === "apply_update"
                      ? markV2NotificationSeen(entry.id)
                      : activate(entry)
                  }
                >
                  <span class="v2-notification-icon" aria-hidden="true">
                    <Icon
                      class={
                        entry.feedback?.status === "loading"
                          ? "v2-feedback-spinner"
                          : undefined
                      }
                    />
                  </span>
                  <span class="v2-notification-copy">
                    <strong>
                      {getV2NotificationContent(entry.id)?.title ?? entry.title}
                    </strong>
                    <Show when={!expanded()}>
                      <span>
                        {getV2NotificationContent(entry.id)?.description ??
                          entry.body}
                      </span>
                    </Show>
                  </span>
                  <span class="v2-notification-meta">
                    <time
                      class="v2-notification-time"
                      datetime={new Date(entry.timestamp).toISOString()}
                      title={new Date(entry.timestamp).toLocaleString()}
                    >
                      {timeAgo(entry.timestamp)}
                    </time>
                    <Show when={isV2NotificationUnread(entry.id)}>
                      <span class="v2-notification-unread-dot">
                        <span class="sr-only">Unread</span>
                      </span>
                    </Show>
                  </span>
                </button>
                <Show
                  when={
                    entry.feedback?.actions?.length &&
                    !entry.approvalId &&
                    !expanded()
                  }
                >
                  <div class="v2-notification-actions">
                    <V2NotificationFeedbackActions entry={entry} />
                  </div>
                </Show>
                <Show when={entry.action === "apply_update"}>
                  <div class="v2-notification-actions">
                    <button
                      type="button"
                      class="v2-notification-action is-primary"
                      disabled={updateApplying()}
                      aria-busy={updateApplying() ? "true" : "false"}
                      onClick={() => applyUpdate()}
                    >
                      <V2NotificationActionLabel
                        label={
                          updateApplyError()
                            ? t(msg("Retry update"))
                            : t(msg("Update now"))
                        }
                        pendingLabel={t(msg("Updating…"))}
                        pending={updateApplying()}
                      />
                    </button>
                    <Show when={entry.severity !== "critical"}>
                      <button
                        type="button"
                        class="v2-notification-action"
                        disabled={updateApplying()}
                        onClick={() => {
                          markV2NotificationSeen(entry.id)
                          dismissV2NotificationPeek(entry.id)
                        }}
                      >
                        {t(msg("Later"))}
                      </button>
                    </Show>
                  </div>
                </Show>
                {/* An approval is answered here, not somewhere else. The
                    person who can allow a destructive call is usually not at
                    the machine that made it, and a queue you have to navigate
                    to is a queue that does not get cleared. */}
                <Show when={entry.approvalId}>
                  <div class="v2-notification-actions">
                    <V2NotificationApprovalActions entry={entry} />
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
                <Show
                  when={
                    entry.action !== "apply_update" &&
                    (entry.serverId || entry.error || entry.feedback) &&
                    entry.feedback?.dismissible !== false
                  }
                >
                  <button
                    type="button"
                    class="v2-notification-dismiss"
                    disabled={
                      isV2NotificationPending(entry.id) ||
                      (entry.action === "apply_update" && updateApplying())
                    }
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
  let focusRevision = 0
  const closeAndRestoreFocus = () => {
    const trigger = document.querySelector<HTMLElement>(
      ".v2-card-indicator-toggle"
    )
    // Cancel a queued opening focus before handing focus back to the bell.
    focusRevision += 1
    toggleV2NotificationsPopover(false)
    trigger?.focus({ preventScroll: true })
  }
  // Escape closes the popover and hands focus back to the bell that opened
  // it, so keyboard users return to the control that opened the drawer.
  createEffect(v2NotificationsPopoverOpen, (open) => {
    if (!open) return
    const revision = focusRevision
    queueMicrotask(() => {
      if (revision === focusRevision && v2NotificationsPopoverOpen())
        panelRef?.focus({ preventScroll: true })
    })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented)
        return
      event.preventDefault()
      closeAndRestoreFocus()
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (
        panelRef?.contains(target) ||
        (target instanceof Element &&
          target.closest(".v2-card-indicator-toggle"))
      )
        return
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
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("pointerdown", onPointerDown)
    }
  })

  return (
    <section
      ref={(element) => {
        panelRef = element
      }}
      id="v2-header-notifications-drawer"
      class="v2-notifications-popover v2-header-notifications-drawer v2-top-drawer-history"
      data-active={v2NotificationsPopoverOpen() ? "true" : "false"}
      inert={!v2NotificationsPopoverOpen()}
      aria-hidden={v2NotificationsPopoverOpen() ? undefined : "true"}
      role="dialog"
      tabindex={-1}
      aria-label="Notifications"
    >
      <header class="v2-notifications-header">
        <h2>Notifications</h2>
        <button
          type="button"
          class="v2-top-drawer-icon-button v2-notifications-close"
          aria-label="Close notifications"
          onClick={closeAndRestoreFocus}
        >
          <X size={18} aria-hidden="true" />
        </button>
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

/** Full-screen notifications — the surface that used to be the card deck. */
export const V2NotificationsSurface: Component<{ onDone?: () => void }> = (
  props
) => (
  <section
    id="v2-attention-card-surface"
    class="v2-notifications-surface"
    aria-label="Notifications"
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

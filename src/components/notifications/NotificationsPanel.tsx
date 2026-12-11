import {
  openWorkflowTarget,
  workflowDraftFromHref,
  workflowRunFromHref,
} from "@/components/workflows/workflowNavigation"
import { NotificationRunQuestion } from "@/components/workflows/NotificationRunQuestion"
import {
  type Component,
  createEffect,
  createSignal,
  For,
  Loading,
  Show,
} from "solid-js"
import {
  AlertTriangle,
  Bot,
  Check,
  CircleAlert,
  CircleCheck,
  FolderTree,
  Info,
  Link2,
  LoaderCircle,
  MessageSquareText,
  Share2,
  ShieldAlert,
  Users,
  Workflow,
  X,
} from "lucide-solid"
import { toast } from "@/lib/toast"
import {
  dismissNotificationPeek,
  getNotification,
  getNotificationContent,
  getNotificationScopeRevision,
  isNotificationActionPending,
  isNotificationPending,
  isNotificationUnread,
  markAllNotificationsSeen,
  markNotificationSeen,
  type Notification,
  notificationList,
  notificationPreviewText,
  notificationScopeUserId,
  notificationsPopoverOpen,
  removeNotification,
  runNotificationAction,
  runNotificationTask,
  toggleNotificationsPopover,
  unreadNotificationCount,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { openWhatsNewVersion } from "@/components/WhatsNew/whatsNewState"
import {
  applyUpdate,
  updateApplyError,
  updateApplying,
} from "@/lib/updateService"
import { getNotificationPendingLabel } from "./notificationActionLabel"
import { dismissInboxNotification } from "@/hooks/useNotificationInbox"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import {
  requestAgentTasks,
  requestFileSuggestionReview,
  requestThread,
} from "@/hooks/useHomeScreen"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import { reviveGenUICard } from "@/components/shell/genUIDeckIndex"
import { cardSurfaceView, showCards } from "@/components/files/cardSurfaceState"
import {
  allowToolApproval,
  declineToolApproval,
} from "@/hooks/toolApprovalDecisions"
import { msg, useT } from "@/i18n"
import { createRetainedOpen } from "@/lib/deferredOpen"
import { copyTextToClipboard } from "@/lib/clipboard"
import { openMCPReconnect } from "@/lib/mcpReconnect"
import { notificationGraphId } from "@/lib/notificationPresence"
import {
  errorPrimaryAction,
  formatErrorDetails,
  userFacingErrorFromEntry,
} from "@/lib/errors"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import { isBundledDesktopPasskeyUnsupported } from "@/api/passkeys"
import { useCachedFeature } from "@/hooks/useFeatures"
import { isNativePlatform } from "@/lib/platform"

export const kindIcon = (entry: Notification) => {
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
    // A Gen UI row only exists while its card is unanswered (ChatFeed removes
    // it once the card completes), so it always means "waiting on you". A
    // Check read as already done, like "Ditto updated" rows.
    case "gen_ui":
      return CircleAlert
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
    case "feedback":
      return MessageSquareText
    default:
      return Info
  }
}

/**
 * The run a "workflow needs you" entry is about, read from its link. Only for
 * that kind: other workflow notifications link to runs that ask nothing.
 */
const waitingRun = (
  entry: Notification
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
export const NotificationActionLabel: Component<{
  label: string
  pendingLabel?: string
  pending: boolean
}> = (props) => {
  const t = useT()
  const progressLabel = () =>
    props.pendingLabel ?? t(msg(getNotificationPendingLabel(props.label)))
  return (
    <span class="notification-action-label">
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
export async function runNotificationApproval(
  entry: Notification,
  decision: "approve" | "approve-15m" | "reject"
): Promise<void> {
  const approvalId = entry.approvalId
  if (!approvalId) return
  const revision = getNotificationScopeRevision()
  await runNotificationTask(entry.id, decision, async () => {
    const accepted = await (decision === "approve"
      ? entry.approvalRequiresPasskey
        ? allowToolApproval(approvalId, { requiresPasskey: true })
        : allowToolApproval(approvalId)
      : decision === "approve-15m"
        ? allowToolApproval(approvalId, { grantDurationMinutes: 15 })
        : declineToolApproval(approvalId))
    if (revision !== getNotificationScopeRevision()) return false
    const current = getNotification(entry.id)
    if (!accepted) {
      if (decision === "approve" && entry.approvalRequiresPasskey) {
        return false
      }
      if (current)
        upsertNotification({
          ...current,
          approvalId: undefined,
          body:
            decision !== "reject"
              ? "Couldn’t confirm whether this tool ran. Checking its current status before another decision."
              : "Couldn’t confirm the decision. Checking its current status before another decision.",
        })
      return false
    }
    if (current)
      upsertNotification({ ...current, approvalId: undefined, done: true })
    return true
  })
}

export const NotificationApprovalActions: Component<{
  entry: Notification
}> = (props) => {
  const t = useT()
  const bundledDesktopPasskeyBlocked = () =>
    Boolean(
      props.entry.approvalRequiresPasskey &&
      isBundledDesktopPasskeyUnsupported()
    )
  const nativePasskeyBlocked = () =>
    Boolean(
      props.entry.approvalRequiresPasskey &&
      (isNativePlatform() || isBundledDesktopPasskeyUnsupported())
    )
  return (
    <>
      <button
        type="button"
        class="notification-action is-primary"
        disabled={
          isNotificationPending(props.entry.id) || nativePasskeyBlocked()
        }
        title={
          bundledDesktopPasskeyBlocked()
            ? t(msg("Approve this purchase on heyditto.ai in your browser."))
            : nativePasskeyBlocked()
              ? t(
                  msg(
                    "Approve this purchase on heyditto.ai or in Ditto Desktop."
                  )
                )
              : undefined
        }
        aria-busy={
          isNotificationActionPending(props.entry.id, "approve")
            ? "true"
            : "false"
        }
        aria-label={
          bundledDesktopPasskeyBlocked()
            ? t(
                msg("Allow {{tool}} (approve on heyditto.ai in your browser)"),
                { tool: props.entry.approvalTool || props.entry.title }
              )
            : nativePasskeyBlocked()
              ? t(
                  msg(
                    "Allow {{tool}} (approve on heyditto.ai or in Ditto Desktop)"
                  ),
                  { tool: props.entry.approvalTool || props.entry.title }
                )
              : t(
                  isNotificationActionPending(props.entry.id, "approve")
                    ? msg("Allowing {{tool}}…")
                    : msg("Allow {{tool}}"),
                  { tool: props.entry.approvalTool || props.entry.title }
                )
        }
        onClick={() => void runNotificationApproval(props.entry, "approve")}
      >
        <NotificationActionLabel
          label={
            bundledDesktopPasskeyBlocked()
              ? t(msg("Approve in browser"))
              : nativePasskeyBlocked()
                ? t(msg("Approve on web/Desktop"))
                : t(msg("Allow"))
          }
          pendingLabel={t(msg("Allowing…"))}
          pending={isNotificationActionPending(props.entry.id, "approve")}
        />
      </button>
      <Show
        when={
          props.entry.approvalCanGrantScoped &&
          Boolean(
            props.entry.approvalTargetApp || props.entry.approvalTargetOrigin
          ) &&
          !nativePasskeyBlocked()
        }
      >
        <button
          type="button"
          class="notification-action"
          disabled={isNotificationPending(props.entry.id)}
          aria-busy={
            isNotificationActionPending(props.entry.id, "approve-15m")
              ? "true"
              : "false"
          }
          onClick={() =>
            void runNotificationApproval(props.entry, "approve-15m")
          }
        >
          <NotificationActionLabel
            label={t(msg("Allow {{app}} 15m"), {
              app:
                props.entry.approvalTargetApp ||
                props.entry.approvalTargetOrigin ||
                "",
            })}
            pendingLabel={t(msg("Allowing…"))}
            pending={isNotificationActionPending(props.entry.id, "approve-15m")}
          />
        </button>
      </Show>
      <Show when={props.entry.approvalActionClass === "sensitive"}>
        <span class="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
          {t(msg("Sensitive · always asks"))}
        </span>
      </Show>
      <button
        type="button"
        class="notification-action"
        disabled={isNotificationPending(props.entry.id)}
        aria-busy={
          isNotificationActionPending(props.entry.id, "reject")
            ? "true"
            : "false"
        }
        aria-label={t(
          isNotificationActionPending(props.entry.id, "reject")
            ? msg("Declining {{tool}}…")
            : msg("Don't run {{tool}}"),
          { tool: props.entry.approvalTool || props.entry.title }
        )}
        onClick={() => void runNotificationApproval(props.entry, "reject")}
      >
        <NotificationActionLabel
          label={t(msg("Don't run"))}
          pendingLabel={t(msg("Declining…"))}
          pending={isNotificationActionPending(props.entry.id, "reject")}
        />
      </button>
    </>
  )
}

/** Reuse the original callbacks whether an error is collapsed or expanded. */
const NotificationFeedbackActions: Component<{
  entry: Notification
}> = (props) => {
  return (
    <For each={props.entry.feedback?.actions}>
      {(action) => {
        const pending = () =>
          isNotificationActionPending(props.entry.id, action.id)
        return (
          <button
            type="button"
            class={[
              "notification-action",
              { "is-primary": action.role === "primary" },
            ]}
            disabled={isNotificationPending(props.entry.id)}
            aria-busy={pending() ? "true" : "false"}
            onClick={(event) =>
              void runNotificationAction(props.entry.id, action.id, event)
            }
          >
            <NotificationActionLabel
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
const ErrorNotificationDetail: Component<{
  entry: Notification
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
    <div class="notification-error-detail" id={props.id}>
      <p class="notification-error-message">{props.entry.body}</p>

      <div class="notification-actions">
        <Show
          when={props.entry.feedback?.actions?.length}
          fallback={
            <>
              <Show when={primary()}>
                {(action) => (
                  <button
                    type="button"
                    class="notification-action is-primary"
                    disabled={isNotificationPending(props.entry.id)}
                    aria-busy={
                      isNotificationActionPending(props.entry.id, "primary")
                        ? "true"
                        : "false"
                    }
                    onClick={() =>
                      void runNotificationTask(
                        props.entry.id,
                        "primary",
                        () => {
                          // The fix (or the feedback draft) happens elsewhere in the
                          // app; get the drawer out of the way first.
                          toggleNotificationsPopover(false)
                          return action().onClick()
                        }
                      )
                    }
                  >
                    <NotificationActionLabel
                      label={action().label}
                      pending={isNotificationActionPending(
                        props.entry.id,
                        "primary"
                      )}
                    />
                  </button>
                )}
              </Show>
              <button
                type="button"
                class="notification-action"
                disabled={isNotificationPending(props.entry.id)}
                aria-busy={
                  isNotificationActionPending(props.entry.id, "copy")
                    ? "true"
                    : "false"
                }
                onClick={() =>
                  void runNotificationTask(props.entry.id, "copy", copyDetails)
                }
              >
                <NotificationActionLabel
                  label={t(msg("Copy details"))}
                  pendingLabel={t(msg("Copying…"))}
                  pending={isNotificationActionPending(props.entry.id, "copy")}
                />
              </button>
            </>
          }
        >
          <NotificationFeedbackActions entry={props.entry} />
        </Show>
      </div>
      <Show when={facts()?.where || facts()?.ref || facts()?.code}>
        <details class="feedback-diagnostics">
          <summary>{t(msg("Technical details"))}</summary>
          <dl class="notification-error-facts">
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
export const NotificationList: Component<{
  emptyHint?: string
  onDismiss?: (entry: Notification) => void
  /** False while the list's container is closed but kept mounted. */
  active?: boolean
}> = (props) => {
  const t = useT()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const workspaceDirectory = useWorkspaceDirectory()
  const [pendingWorkspaceEntry, setPendingWorkspaceEntry] =
    createSignal<Notification | null>(null)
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

  const activate = (entry: Notification): void => {
    if (entry.error) {
      // An error has nowhere to navigate to: its row opens in place, with the
      // detail the toast had no room for. Opening it is reading it.
      markNotificationSeen(entry.id)
      setExpandedErrorId((open) => (open === entry.id ? null : entry.id))
      return
    }
    if (
      (entry.taskTarget || entry.fileSuggestionTarget || entry.thread) &&
      workspaceDirectory.isPending()
    ) {
      // The graph list is still loading, so an empty workspaces() result does
      // not mean access was revoked. Keep the row mounted and retry as soon as
      // its reactive pending accessor settles instead of opening the wrong
      // generic task list.
      setPendingWorkspaceEntry(entry)
      return
    }
    toggleNotificationsPopover(false)
    // Reading a row IS acknowledging it — for a server-backed entry this also
    // POSTs the durable read, so the badge clears on every device, not just here.
    markNotificationSeen(entry.id)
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
      reviveGenUICard(entry.cardUI)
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
      // A row stored before the signed-in uid was known keeps the owner's
      // canonical `user_memories_<uid>` id; ChatFeed scopes Main as "".
      // Normalize with the uid the store is bound to (even when the directory
      // has no Main entry), and again when the id matches the Main workspace.
      const thread = {
        ...entry.thread,
        graphId: notificationGraphId(
          entry.thread.graphId,
          notificationScopeUserId() || undefined
        ),
      }
      const targetWorkspace = workspaceDirectory
        .workspaces()
        .find((workspace) =>
          workspaceMatchesGraphScope(workspace, thread.graphId)
        )
      const target = targetWorkspace?.isMain
        ? { ...thread, graphId: "" }
        : thread
      // ChatFeed only opens a session in the graph it belongs to, so a reply
      // in another space must switch to that space first; without the switch
      // the request waited for a graph the person never selected and the tap
      // did nothing. The request survives the switch, like a task's.
      if (
        !workspaceMatchesGraphScope(
          workspaceDirectory.activeWorkspace(),
          target.graphId
        )
      ) {
        if (!targetWorkspace) {
          // Personal Space needs no directory entry to switch to, so a reply
          // on Main still opens when the directory failed to load.
          if (target.graphId === "") {
            setActiveGraphAlias("main")
            requestThread(target)
            return
          }
          // Revoked, or the directory failed to load. A request parked for a
          // space that is not on screen would open this conversation later,
          // the next time the person happens to enter it, so say why nothing
          // opened instead.
          toast.info(t(msg("Couldn't open that conversation's space")))
          return
        }
        workspaceDirectory.selectWorkspace(targetWorkspace)
      }
      requestThread(target)
      return
    }
    if (entry.href) {
      if (
        openMCPReconnect(entry.href, {
          useDesktopSystemBrowser: desktopSystemBrowserOAuth(),
          onOpenFailed: () => {
            toast.error(
              t(msg("Couldn't open your browser or sign-in window. Try again."))
            )
          },
        })
      )
        return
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

  // A closed drawer keeps its list mounted, so closing must still cancel what
  // the list was in the middle of: a row waiting on the workspace directory
  // must not navigate after the person has closed the drawer, and an opened
  // error starts collapsed next time, as it did when closing unmounted it.
  createEffect(
    () => props.active !== false,
    (active) => {
      if (active) return
      setPendingWorkspaceEntry(null)
      setExpandedErrorId(null)
    }
  )

  // Gated on `active` too, so a close that lands in the same flush as the
  // directory settling cannot activate the row behind a closed drawer.
  createEffect(
    () =>
      props.active === false || workspaceDirectory.isPending()
        ? null
        : pendingWorkspaceEntry(),
    (entry) => {
      if (!entry) return
      setPendingWorkspaceEntry(null)
      activate(entry)
    }
  )

  return (
    <Show
      when={notificationList().length > 0}
      fallback={
        <div class="notifications-empty">
          <span class="notifications-empty-symbol">
            <CircleCheck aria-hidden="true" />
          </span>
          <div class="notifications-empty-copy">
            <strong>You're all caught up</strong>
            <p>
              {props.emptyHint ??
                "Agent updates, approvals, and connection changes appear here."}
            </p>
          </div>
        </div>
      }
    >
      <ul class="notifications-list">
        <For each={notificationList()}>
          {(entry) => {
            const Icon = kindIcon(entry)
            const detailId = `v2-notification-detail-${entry.id.replace(/[^\w-]/g, "_")}`
            const expanded = () =>
              !!entry.error && expandedErrorId() === entry.id
            return (
              <li
                class={[
                  "notification-item",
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
                  class="notification-row"
                  data-kind={entry.kind}
                  data-severity={entry.severity ?? "info"}
                  data-unread={isNotificationUnread(entry.id)}
                  aria-expanded={
                    entry.error ? (expanded() ? "true" : "false") : undefined
                  }
                  aria-controls={expanded() ? detailId : undefined}
                  onClick={() =>
                    entry.action === "apply_update"
                      ? markNotificationSeen(entry.id)
                      : activate(entry)
                  }
                >
                  <span class="notification-icon" aria-hidden="true">
                    <Icon
                      class={
                        entry.feedback?.status === "loading"
                          ? "feedback-spinner"
                          : undefined
                      }
                    />
                  </span>
                  <span class="notification-copy">
                    <strong>
                      {getNotificationContent(entry.id)?.title ?? entry.title}
                    </strong>
                    <Show when={!expanded()}>
                      <span>
                        {getNotificationContent(entry.id)?.description ??
                          notificationPreviewText(entry)}
                      </span>
                    </Show>
                  </span>
                  <span class="notification-meta">
                    <time
                      class="notification-time"
                      datetime={new Date(entry.timestamp).toISOString()}
                      title={new Date(entry.timestamp).toLocaleString()}
                    >
                      {timeAgo(entry.timestamp)}
                    </time>
                    <Show when={isNotificationUnread(entry.id)}>
                      <span class="notification-unread-dot">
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
                  <div class="notification-actions">
                    <NotificationFeedbackActions entry={entry} />
                  </div>
                </Show>
                <Show when={entry.action === "apply_update"}>
                  <div class="notification-actions">
                    <button
                      type="button"
                      class="notification-action is-primary"
                      disabled={updateApplying()}
                      aria-busy={updateApplying() ? "true" : "false"}
                      onClick={() => applyUpdate()}
                    >
                      <NotificationActionLabel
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
                        class="notification-action"
                        disabled={updateApplying()}
                        onClick={() => {
                          markNotificationSeen(entry.id)
                          dismissNotificationPeek(entry.id)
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
                  <div class="notification-actions">
                    <NotificationApprovalActions entry={entry} />
                  </div>
                </Show>
                {/* A workflow's question is answered here too, for the same
                    reason. Only while the row is unhandled: once answered the
                    run has moved on and there is nothing left to ask. */}
                <Show when={!entry.done && waitingRun(entry)}>
                  {(run) => (
                    <div class="notification-actions">
                      <NotificationRunQuestion
                        recipeId={run().recipeId}
                        runId={run().runId}
                        // Answering IS reading it, as with an approval: the
                        // row must not keep its badge for a settled question.
                        onAnswered={() => markNotificationSeen(entry.id)}
                      />
                    </div>
                  )}
                </Show>
                <Show when={expanded()}>
                  <ErrorNotificationDetail entry={entry} id={detailId} />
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
                    class="notification-dismiss"
                    disabled={
                      isNotificationPending(entry.id) ||
                      (entry.action === "apply_update" && updateApplying())
                    }
                    aria-label={`Dismiss: ${entry.title}`}
                    onClick={() =>
                      entry.serverId
                        ? props.onDismiss?.(entry)
                        : removeNotification(entry.id)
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

/** Only while open: a closed (or closing) drawer shows no status. */
const DrawerLoadingStatus: Component<{ visible: boolean }> = (props) => {
  const t = useT()
  return (
    <Show when={props.visible}>
      <p class="notifications-loading" role="status">
        {t(msg("Loading notifications…"))}
      </p>
    </Show>
  )
}

/**
 * Notifications expand from the shell header, sharing its card and theme.
 * "View all" opens the full-screen notification surface.
 */
export const NotificationsPopover: Component<{
  /** Another top drawer (a dialog) owns the slot: stay closed under it. */
  suppressed?: boolean
}> = (props) => {
  let panelRef: HTMLElement | undefined
  let focusRevision = 0
  const active = () => notificationsPopoverOpen() && !props.suppressed
  // The drawer frame is chrome; its body reads query-backed notification
  // state. Mounting the body in the bell's own flush entangled the click with
  // whatever refetch held that state, so the drawer did not open until it
  // landed (DITTO-2802). Remounting it one task later on every open fixed
  // that but made every open wait a beat behind "Loading notifications…".
  // The body now mounts once, while the app is idle (or one task after a
  // first open that beats it), and stays mounted behind the closed drawer's
  // hidden, inert frame. Opening flips chrome state only, so the list is
  // there on the first frame of the open animation.
  const bodyReady = createRetainedOpen(active)
  const closeAndRestoreFocus = () => {
    const trigger =
      document.querySelector<HTMLElement>(
        '.shell-header[data-compact-agent-header="true"] .mobile-agent-menu-trigger'
      ) ?? document.querySelector<HTMLElement>(".card-indicator-toggle")
    // Cancel a queued opening focus before handing focus back to the bell.
    focusRevision += 1
    toggleNotificationsPopover(false)
    trigger?.focus({ preventScroll: true })
  }
  // Escape closes the popover and hands focus back to the bell that opened
  // it, so keyboard users return to the control that opened the drawer.
  createEffect(active, (open) => {
    if (!open) return
    const revision = focusRevision
    queueMicrotask(() => {
      if (revision === focusRevision && active())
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
        (target instanceof Element && target.closest(".card-indicator-toggle"))
      )
        return
      // These controls replace the drawer on click. Closing on pointerdown
      // first can restore the history shelf and move the target before mouseup.
      if (
        target instanceof Element &&
        target.closest(
          ".shell-header .header-title-pill, .shell-header .header-search-trigger, .mobile-agent-menu-trigger"
        )
      )
        return
      toggleNotificationsPopover(false)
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
      id="header-notifications-drawer"
      class="notifications-popover header-notifications-drawer top-drawer-history"
      data-active={active() ? "true" : "false"}
      inert={!active()}
      aria-hidden={active() ? undefined : "true"}
      role="dialog"
      tabindex={-1}
      aria-label="Notifications"
    >
      <header class="notifications-header">
        <h2>Notifications</h2>
        <button
          type="button"
          class="top-drawer-icon-button"
          aria-label="Close notifications"
          onClick={closeAndRestoreFocus}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <div class="notifications-header-actions">
          <Show when={bodyReady() && unreadNotificationCount() > 0}>
            <button
              type="button"
              class="notifications-view-all"
              onClick={() => markAllNotificationsSeen()}
            >
              Mark all read
            </button>
          </Show>
          <button
            type="button"
            class="notifications-view-all"
            onClick={() => {
              toggleNotificationsPopover(false)
              showCards()
            }}
          >
            View all
          </button>
        </div>
      </header>
      <Show
        when={bodyReady()}
        fallback={<DrawerLoadingStatus visible={active()} />}
      >
        {/* Local, so a body that suspends while warming up never reaches a
            boundary that would show a status over a closed drawer. */}
        <Loading fallback={<DrawerLoadingStatus visible={active()} />}>
          <NotificationList
            active={active()}
            onDismiss={(entry) =>
              entry.serverId && dismissInboxNotification(entry.serverId)
            }
          />
        </Loading>
      </Show>
    </section>
  )
}

/** Full-screen notifications — the surface that used to be the card deck. */
export const NotificationsSurface: Component<{ onDone?: () => void }> = (
  props
) => (
  <section
    id="v2-attention-card-surface"
    class="notifications-surface"
    aria-label="Notifications"
  >
    <header class="notifications-header is-surface">
      <h2>Notifications</h2>
      <div class="notifications-header-actions">
        <button
          type="button"
          class="notifications-view-all"
          onClick={() => markAllNotificationsSeen()}
        >
          Mark all read
        </button>
        <Show when={cardSurfaceView() === "cards" && props.onDone}>
          <button
            type="button"
            class="notifications-view-all"
            onClick={() => props.onDone?.()}
          >
            Done
          </button>
        </Show>
      </div>
    </header>
    <NotificationList
      emptyHint="When Ditto has something for you — an agent finishing, a card to answer, a new connection — it appears here."
      onDismiss={(entry) =>
        entry.serverId && dismissInboxNotification(entry.serverId)
      }
    />
  </section>
)

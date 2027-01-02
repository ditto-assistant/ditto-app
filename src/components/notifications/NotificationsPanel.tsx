import {
  openWorkflowTarget,
  workflowDraftFromHref,
  workflowRunFromHref,
} from "@/components/workflows/workflowNavigation"
import { Dynamic, type JSX } from "@solidjs/web"
import {
  requestApprovalCard,
  requestWorkflowQuestion,
} from "@/components/workflows/workflowQuestionNavigation"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { hydratedCardState, toolApprovalCardKey } from "@/lib/chatCardState"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  lazy,
  Loading,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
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
import {
  restoreFocusIfDropped,
  scheduleRestoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import { toast } from "@/lib/toast"
import {
  canDismissNotification,
  dismissNotificationPeek,
  getNotification,
  getNotificationContent,
  getNotificationScopeRevision,
  hasClearableNotifications,
  isNotificationActionPending,
  isNotificationPending,
  isNotificationUnread,
  markAllNotificationsSeen,
  markNotificationSeen,
  needsYou,
  needsYouList,
  type Notification,
  notificationList,
  notificationMembers,
  notificationPreviewText,
  notificationScopeUserId,
  notificationsPopoverOpen,
  onNotificationScopeReset,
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
import { NotificationPreview } from "./NotificationPreview"
import { NotificationApprovalCard } from "./NotificationApprovalCard"
import {
  chatAgentNames,
  groupBySender,
  isHandledApproval,
  type NotificationSender,
} from "./notificationSenders"
import { PanelDivider } from "@/components/shell/PanelDivider"
import { notificationsDock } from "@/lib/notificationsDock"
import {
  clearInboxNotifications,
  dismissInboxNotification,
  forgetOlderNotifications,
  hasOlderNotifications,
  inboxStatus,
  loadOlderNotifications,
  olderNotificationsStatus,
  refreshNotificationInbox,
} from "@/hooks/useNotificationInbox"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import {
  requestAgentTasks,
  requestFileSuggestionReview,
  requestFriends,
  requestThread,
} from "@/hooks/useHomeScreen"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import { reviveGenUICard } from "@/components/shell/genUIDeckIndex"
import {
  cardSurfaceView,
  showCards,
  showChat,
} from "@/components/files/cardSurfaceState"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { settledToolApprovalAlert } from "@/components/chat-message/toolApprovalNotices"
import {
  allowToolApproval,
  declineToolApproval,
} from "@/hooks/toolApprovalDecisions"
import { msg, type TranslateFn, useT } from "@/i18n"
import { replyNotificationText } from "@/components/notifications/replyNotificationText"
import { createRetainedOpen } from "@/lib/deferredOpen"
import { copyTextToClipboard } from "@/lib/clipboard"
import { hasActiveModalRoot } from "@/lib/modal-accessibility"
import { mobileHomeOpen } from "@/lib/mobileHomeHistory"
import { openMCPReconnect } from "@/lib/mcpReconnect"
import { resolveNativeNotificationHref } from "@/lib/nativeNotificationNavigation"
import { openProviderKeys } from "@/lib/providerKeys"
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
import { isComposingKey } from "@/lib/isComposingKey"

const ApprovalCard = lazy(
  () => import("@/components/chat-message/ToolApprovalCard"),
  { export: "ToolApprovalCard" }
)
/** Its form fields are only needed by a notification that asks a question. */
const NotificationRunQuestion = lazy(
  () => import("@/components/workflows/NotificationRunQuestion"),
  { export: "NotificationRunQuestion" }
)

export const kindIcon = (entry: Notification) => {
  if (entry.feedback?.status === "loading") return LoaderCircle
  if (closedWorkflowRequest(entry) && entry.severity === "warning")
    return Workflow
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

const preventRepeatedEnter = (event: KeyboardEvent) => {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

/** The drawer stays compact until asked. Keep a started answer mounted when
 * collapsed, keyed to this step, so a refresh cannot wipe what was typed. */
const WorkflowQuestionActions: Component<{
  entry: Notification
  compact?: boolean
  onOpenChat: () => void
}> = (props) => {
  const t = useT()
  const formId = createUniqueId()
  const [disclosure, setDisclosure] = createSignal<
    "initial" | "open" | "closed"
  >("initial")
  const expanded = () => !props.compact || disclosure() === "open"
  const revision = getNotificationScopeRevision()
  const { id, workflowQuestion: question } = untrack(() => props.entry)
  if (!question) return null
  const answered = () => {
    if (revision !== getNotificationScopeRevision()) return
    const current = getNotification(id)
    if (
      current?.workflowQuestion?.runId !== question.runId ||
      current.workflowQuestion.stepRunId !== question.stepRunId
    )
      return
    dismissNotificationPeek(id, "action")
    upsertNotification({
      ...current,
      actionable: false,
      done: true,
      // Keep the answered step identity to reject a late inbox response.
      thread: undefined,
      threadKey: undefined,
    })
    markNotificationSeen(id)
  }
  return (
    <div class="notification-actions">
      <Show when={props.compact}>
        <button
          type="button"
          class="notification-action is-primary"
          aria-expanded={expanded() ? "true" : "false"}
          aria-controls={formId}
          onKeyDown={preventRepeatedEnter}
          onClick={() => setDisclosure(expanded() ? "closed" : "open")}
        >
          {expanded() ? t(msg("Hide question")) : t(msg("Answer here"))}
        </button>
      </Show>
      <Show when={props.entry.thread}>
        <button
          type="button"
          class="notification-action"
          onClick={props.onOpenChat}
        >
          {t(msg("Open chat"))}
        </button>
      </Show>
      <div id={formId} class="w-full min-w-0" hidden={!expanded()}>
        <Show when={!props.compact || disclosure() !== "initial"}>
          <OptionalLazyBoundary
            name="NotificationRunQuestion"
            fallback={(retry) => (
              <p class="text-xs text-muted-foreground" role="status">
                {t(msg("Couldn't load this."))}{" "}
                <button
                  type="button"
                  class="min-h-11 underline underline-offset-4"
                  onClick={() => retry()}
                >
                  {t(msg("Retry"))}
                </button>
              </p>
            )}
          >
            <Loading
              fallback={
                <div
                  class="h-24 w-full animate-skeleton-pulse rounded-lg bg-muted/45"
                  role="status"
                  aria-label={t(msg("Loading…"))}
                />
              }
            >
              <NotificationRunQuestion
                recipeId={question.recipeId}
                runId={question.runId}
                stepRunId={question.stepRunId}
                onAnswered={answered}
              />
            </Loading>
          </OptionalLazyBoundary>
        </Show>
      </div>
    </div>
  )
}

function closedWorkflowRequest(entry: Notification): boolean {
  return (
    entry.serverKind === "workflow_needs_you" &&
    !entry.workflowFailed &&
    (entry.done === true || entry.actionable === false)
  )
}

// The inbox has no separate name field. Keep only the quoted workflow
// name from known question/approval templates. Never replay unknown demands.
function historicalWorkflowName({ title, body }: Notification): string {
  // Pending decisions use the workflow name as their title. An answer
  // accepted in this drawer still has that shape until the inbox refreshes.
  if (
    body === "Waiting for your answer" ||
    body === "Waiting for your approval"
  )
    return title
  return (
    /^"(.+)" (?:has a question for you |paused at step )/u.exec(body)?.[1] ?? ""
  )
}

const timeAgo = (timestamp: number, now: number, t: TranslateFn): string => {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000))
  if (seconds < 60) return t(msg("now"))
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

type WorkspaceDirectory = ReturnType<typeof useWorkspaceDirectory>

const workspaceMatchesGraphScope = (
  workspace: ReturnType<WorkspaceDirectory["activeWorkspace"]>,
  kgID: string
): boolean =>
  !!workspace && (kgID === "" ? workspace.isMain : workspace.kgID === kgID)

/** Open a conversation, switching to the space it belongs to first. */
function openThreadInItsSpace(
  workspaceDirectory: WorkspaceDirectory,
  from: { graphId: string; sessionId: string },
  t: TranslateFn,
  open: (target: { graphId: string; sessionId: string }) => void
): void {
  // A row stored before the signed-in uid was known keeps the owner's
  // canonical `user_memories_<uid>` id; ChatFeed scopes Main as "".
  // Normalize with the uid the store is bound to (even when the directory
  // has no Main entry), and again when the id matches the Main workspace.
  const thread = {
    ...from,
    graphId: notificationGraphId(
      from.graphId,
      notificationScopeUserId() || undefined
    ),
  }
  const targetWorkspace = workspaceDirectory
    .workspaces()
    .find((workspace) => workspaceMatchesGraphScope(workspace, thread.graphId))
  const target = targetWorkspace?.isMain ? { ...thread, graphId: "" } : thread
  const openThread = () => {
    toggleNotificationsPopover(false)
    open(target)
  }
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
        openThread()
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
  openThread()
}

type ApprovalChat = { graphId: string; sessionId: string; pairId?: string }

/** Leads to the card, or at least to the chat it is in. */
const ApprovalChatButton: Component<{
  entry: Notification
  chat: ApprovalChat
}> = (props) => {
  const t = useT()
  const workspaceDirectory = useWorkspaceDirectory()
  const busy = () =>
    isNotificationPending(props.entry.id) || workspaceDirectory.isPending()
  return (
    <button
      type="button"
      class="notification-action is-primary"
      {...busyControlAttrs(busy())}
      onClick={() => {
        const { pairId, ...thread } = props.chat
        const approvalId = props.entry.approvalId
        if (!approvalId || busy()) return
        openThreadInItsSpace(workspaceDirectory, thread, t, (target) => {
          markNotificationSeen(props.entry.id)
          dismissNotificationPeek(props.entry.id, "action")
          if (pairId) requestApprovalCard(target, approvalId, pairId)
          else requestThread(target)
        })
      }}
    >
      {props.chat.pairId ? t(msg("Check in chat")) : t(msg("Open chat"))}
    </button>
  )
}

/** The same production decision path serves the arrival drawer and history. */
export async function runNotificationApproval(
  entry: Notification,
  decision: "approve" | "approve-15m" | "reject",
  t: TranslateFn = (text) => text
): Promise<void> {
  const approvalId = entry.approvalId
  if (!approvalId) return
  const revision = getNotificationScopeRevision()
  await runNotificationTask(entry.id, decision, async () => {
    const answer = await (decision === "reject"
      ? declineToolApproval(approvalId)
      : allowToolApproval(
          approvalId,
          {
            shownMark: entry.approvalMark,
            ...(decision === "approve-15m"
              ? { grantDurationMinutes: 15 }
              : { requiresPasskey: entry.approvalRequiresPasskey }),
          },
          t
        ))
    if (revision !== getNotificationScopeRevision()) return false
    const current = getNotification(entry.id)
    if (typeof answer === "object" && "notRun" in answer) {
      // The server says why there is no result, and whether it can still be
      // approved.
      if (current)
        upsertNotification({
          ...current,
          body: answer.notRun,
          approvalNotice: answer.notRun,
          ...(answer.closed
            ? {
                approvalId: undefined,
                actionable: false,
                done: true,
                outcomeUnknown: answer.outcomeUnknown || undefined,
              }
            : answer.toolChanged && { approvedOnCardOnly: true }),
        })
      return false
    }
    if (answer === "unproven") return false
    if (!answer) {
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
      upsertNotification({
        ...current,
        ...settledToolApprovalAlert(t, current),
        approvalId: undefined,
        actionable: false,
        done: true,
      })
    return true
  })
}

const [readingApproval, setReadingApproval] = createSignal<string>()
onNotificationScopeReset(() => setReadingApproval(undefined))

/** Whether the row shows the whole request. A closed list stays mounted. */
const isReading = (props: {
  entry: Notification
  peek?: boolean
  active?: boolean
}): boolean =>
  !props.peek &&
  props.active !== false &&
  !!props.entry.approvedAfterReading &&
  !props.entry.approvedOnCardOnly &&
  !!props.entry.approvalId &&
  readingApproval() === props.entry.approvalId

/** Opens the request itself. It is approved on its card, not from the row. */
const ReviewApproval: Component<{
  entry: Notification
  peek?: boolean
  active?: boolean
}> = (props) => {
  const t = useT()
  const id = createUniqueId()
  const open = () => isReading(props)
  const tool = () => props.entry.approvalTool || props.entry.title
  let host: HTMLDivElement | undefined
  // The card goes once the request is decided, and with it the button that has
  // the focus. Its row may go as well, so the neighbours are remembered.
  createEffect(open, (isOpen) => {
    if (!isOpen) return
    const row = host?.closest("li")
    const line = (item?: Element | null) =>
      item?.querySelector<HTMLElement>(".approval-card-head, .notification-row")
    const list = host?.closest(".notifications-list")
    const targets = [
      line(row),
      line(row?.nextElementSibling),
      line(row?.previousElementSibling),
      host?.closest<HTMLElement>('[role="dialog"], [role="tabpanel"]'),
    ]
    return () => {
      scheduleRestoreFocusIfDropped(() =>
        // Its row may have moved to another part of the list.
        [...targets.slice(0, 3), line(list), targets[3]].find(
          (item) => item?.isConnected && !item.closest("[inert]")
        )
      )
    }
  })
  return (
    <>
      <button
        type="button"
        class="notification-action is-primary"
        aria-disabled={
          isNotificationPending(props.entry.id) ? "true" : undefined
        }
        aria-label={t(
          open()
            ? msg("Hide request: {{tool}}")
            : msg("Review request: {{tool}}"),
          { tool: tool() }
        )}
        aria-expanded={props.peek ? undefined : open() ? "true" : "false"}
        aria-controls={open() ? id : undefined}
        onClick={() => {
          if (isNotificationPending(props.entry.id)) return
          setReadingApproval(open() ? undefined : props.entry.approvalId)
          markNotificationSeen(props.entry.id)
          if (!props.peek) return
          dismissNotificationPeek(props.entry.id, "action")
          toggleNotificationsPopover(true)
        }}
      >
        {open() ? t(msg("Hide request")) : t(msg("Review request"))}
      </button>
      <Show when={open() && props.entry.approvalId} keyed>
        {(approvalId) => (
          <div
            id={id}
            class="order-last w-full min-w-0"
            ref={(element) => (host = element)}
          >
            <OptionalLazyBoundary
              name="NotificationApprovalCard"
              fallback={(retry) => (
                <p class="text-xs text-muted-foreground" role="status">
                  {t(msg("Couldn't load this."))}{" "}
                  <button
                    type="button"
                    class="min-h-11 underline underline-offset-4"
                    onClick={() => retry()}
                  >
                    {t(msg("Retry"))}
                  </button>
                </p>
              )}
            >
              <Loading
                fallback={
                  <div
                    class="h-24 w-full animate-skeleton-pulse rounded-lg bg-muted/45"
                    role="status"
                    aria-label={t(msg("Loading…"))}
                  />
                }
              >
                <ApprovalCard
                  fromDigest
                  proposal={{
                    kind: "tool_approval_proposal",
                    spec: { approvalId, toolName: "" },
                  }}
                />
              </Loading>
            </OptionalLazyBoundary>
          </div>
        )}
      </Show>
    </>
  )
}

export const NotificationApprovalActions: Component<{
  /** Shown over the page for a moment, without room to read. */
  peek?: boolean
  /** False in a list that is closed but stays mounted. */
  active?: boolean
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
  const card = () =>
    hydratedCardState(
      notificationScopeUserId(),
      toolApprovalCardKey(props.entry.approvalId ?? "")
    )
  const chat = (): ApprovalChat | undefined => {
    const { pairId, sessionId, graphId } = card() ?? {}
    return sessionId && graphId !== undefined
      ? { graphId, sessionId, pairId }
      : props.entry.approvalChat
  }
  return (
    <>
      <Show when={props.entry.approvalActionClass === "sensitive"}>
        <span class="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
          {t(msg("Sensitive · always asks"))}
        </span>
      </Show>
      <Show when={props.entry.approvedOnCardOnly && !chat()?.pairId}>
        <p class="notification-actions-note m-0 w-full text-xs text-muted-foreground">
          {props.entry.approvalInChat || chat()
            ? t(msg("This request is waiting in its chat."))
            : t(msg("This request can't be approved from here."))}
        </p>
      </Show>
      {/* The open card has its own Reject. */}
      <Show when={!isReading(props)}>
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
          onClick={() => void runNotificationApproval(props.entry, "reject", t)}
        >
          <NotificationActionLabel
            label={t(msg("Don't run"))}
            pendingLabel={t(msg("Declining…"))}
            pending={isNotificationActionPending(props.entry.id, "reject")}
          />
        </button>
      </Show>
      <Show when={props.entry.approvedOnCardOnly}>
        <Show when={chat()}>
          {(target) => (
            <ApprovalChatButton entry={props.entry} chat={target()} />
          )}
        </Show>
      </Show>
      <Show
        when={
          props.entry.approvedAfterReading && !props.entry.approvedOnCardOnly
        }
      >
        <ReviewApproval
          entry={props.entry}
          peek={props.peek}
          active={props.active}
        />
      </Show>
      <Show
        when={
          !props.entry.approvedAfterReading && !props.entry.approvedOnCardOnly
        }
      >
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
                  msg(
                    "Allow {{tool}} (approve on heyditto.ai in your browser)"
                  ),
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
          onClick={() =>
            void runNotificationApproval(props.entry, "approve", t)
          }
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
      </Show>
      <Show
        when={
          !props.entry.approvedOnCardOnly &&
          !props.entry.approvedAfterReading &&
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
            void runNotificationApproval(props.entry, "approve-15m", t)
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
          <summary onKeyDown={preventRepeatedEnter}>
            {t(msg("Technical details"))}
          </summary>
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

/**
 * An open approval. It is answered here, not somewhere else: the person who can
 * allow a destructive call is usually not at the machine that made it, and a
 * queue you have to navigate to is a queue that does not get cleared.
 */
const ApprovalItem: Component<{
  entry: Notification
  time: JSX.Element
  /** False in a list that is closed but stays mounted. */
  active?: boolean
}> = (props) => {
  let card: HTMLLIElement | undefined
  let hadFocus = false
  onCleanup(() => {
    if (!hadFocus || !card) return
    const panel = card.closest<HTMLElement>(
      '[role="dialog"], [role="tabpanel"]'
    )
    const target = ".approval-card-head, .notification-row"
    const list = card.closest(".notifications-list")
    const next = (
      card.nextElementSibling ?? card.previousElementSibling
    )?.querySelector<HTMLElement>(target)
    scheduleRestoreFocusIfDropped(() => {
      if (untrack(() => props.active) === false || panel?.closest("[inert]"))
        return
      return next?.isConnected
        ? next
        : (list?.querySelector<HTMLElement>(target) ?? panel)
    })
  })
  return (
    <li
      ref={(element) => {
        card = element
      }}
      class="notification-approval"
      onFocusIn={() => {
        hadFocus = true
      }}
      onFocusOut={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget as Node)
        )
          hadFocus = false
      }}
    >
      <NotificationApprovalCard
        entry={props.entry}
        time={props.time}
        unread={isNotificationUnread(props.entry.id)}
        onOpen={() => markNotificationSeen(props.entry.id)}
        link={<ApprovalCardLink entry={props.entry} />}
        actions={
          <NotificationApprovalActions
            entry={props.entry}
            active={props.active}
          />
        }
      />
    </li>
  )
}

/** The chat an approval waits in, unless its buttons already lead there. */
export const ApprovalCardLink: Component<{ entry: Notification }> = (props) => (
  <Show when={!props.entry.approvedOnCardOnly && props.entry.approvalChat}>
    {(chat) => <ApprovalChatButton entry={props.entry} chat={chat()} />}
  </Show>
)

/** Shared list body between the popover and the full-screen surface. */
export const NotificationList: Component<{
  compact?: boolean
  needsOnly?: boolean
  emptyHint?: string
  onDismiss?: (...entries: Notification[]) => void
  /** False while the list's container is closed but kept mounted. */
  active?: boolean
}> = (props) => {
  const t = useT()
  const updates = createMemo(() =>
    props.needsOnly
      ? []
      : notificationList()
          .filter((entry) => !needsYou(entry))
          .flatMap(notificationMembers)
  )
  const senders = createMemo(() =>
    groupBySender(
      updates().filter((entry) => !isHandledApproval(entry)),
      chatAgentNames(),
      t
    )
  )
  const handled = createMemo(() => updates().filter(isHandledApproval))
  // The senders whose entries are shown, and "handled" for answered approvals.
  const [openGroups, setOpenGroups] = createSignal<ReadonlySet<string>>(
    new Set()
  )
  const rows = () => [...needsYouList(), ...updates()]
  /** The entries that have a row of their own on the screen. */
  const shown = () => [
    ...needsYouList(),
    ...senders().flatMap(({ id, entries }) =>
      entries.length === 1 || openGroups().has(id) ? entries : []
    ),
    ...(openGroups().has("handled") ? handled() : []),
  ]
  const toggleGroup = (id: string) =>
    setOpenGroups((open) => {
      const next = new Set(open)
      if (!next.delete(id)) next.add(id)
      return next
    })
  // The closed drawer stays mounted. Share one clock across visible relative
  // labels and catch up immediately when the drawer opens again.
  const [now, setNow] = createSignal(Date.now())
  createEffect(
    () => props.active !== false && rows().length > 0,
    (running) => {
      if (!running) return
      const tick = () => setNow(Date.now())
      tick()
      const timer = window.setInterval(tick, 60_000)
      return () => window.clearInterval(timer)
    }
  )
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const workspaceDirectory = useWorkspaceDirectory()
  const [pendingWorkspaceEntry, setPendingWorkspaceEntry] = createSignal<{
    id: string
    revision: number
    needsOnly: boolean
  } | null>(null)
  // The error entry whose detail is open. One at a time, so the list stays a
  // list rather than a wall of expanded panels.
  const [expandedErrorId, setExpandedErrorId] = createSignal<string | null>(
    null
  )

  // Dismissing a focused row removes its button. Keep the keyboard in this
  // list without landing on another dismiss action or stealing a later focus.
  const restoreAfterDismiss = (button: HTMLButtonElement, revision: number) => {
    if (document.activeElement !== button) return
    const row = button.closest("li")
    const target = ".notification-row, .approval-card-head"
    const panel = button.closest<HTMLElement>(
      '[role="dialog"], [role="tabpanel"]'
    )
    const next = row?.nextElementSibling?.querySelector<HTMLElement>(target)
    const previous =
      row?.previousElementSibling?.querySelector<HTMLElement>(target)
    scheduleRestoreFocusIfDropped(() => {
      if (
        button.isConnected ||
        revision !== getNotificationScopeRevision() ||
        props.active === false ||
        props.needsOnly ||
        panel?.closest("[inert]")
      )
        return
      return next?.isConnected ? next : previous?.isConnected ? previous : panel
    })
  }

  // Settings, Friends and Tasks render behind the full inbox. Close it with
  // the destination change, only once any editor underneath lets us leave.
  const navigate = (open: () => void) => {
    const revision = getNotificationScopeRevision()
    runAfterSurfaceLeave(() => {
      if (revision !== getNotificationScopeRevision()) return
      if (cardSurfaceView() === "cards") showChat()
      open()
    })
  }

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
      setPendingWorkspaceEntry({
        id: entry.id,
        revision: getNotificationScopeRevision(),
        needsOnly: !!props.needsOnly,
      })
      return
    }
    // A stale workspace should leave a workflow's inline answer available.
    // Close the drawer only once we know its chat can be opened.
    if (!entry.thread) toggleNotificationsPopover(false)
    // A reconnect notice is read once Settings opens: staying in an unsaved
    // editor must leave it there to try again.
    if (
      entry.href &&
      !entry.thread &&
      !entry.taskTarget &&
      !entry.fileSuggestionTarget &&
      openMCPReconnect(
        entry.href,
        {
          useDesktopSystemBrowser: desktopSystemBrowserOAuth(),
          onOpenFailed: () => {
            toast.error(
              t(msg("Couldn't open your browser or sign-in window. Try again."))
            )
          },
        },
        () => markNotificationSeen(entry.id)
      )
    )
      return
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
    if (entry.keyCredit) {
      // In place: its href would reload the app and cut off a running chat.
      navigate(() => openProviderKeys())
      return
    }
    if (entry.taskTarget) {
      const task = entry.taskTarget
      // AgentJobsList addresses Personal Space as the empty graph, while
      // alerts for an encrypted task carry the owner's canonical graph id.
      const kgID = notificationGraphId(task.kgID, task.userId)
      navigate(() => {
        if (
          !workspaceMatchesGraphScope(
            workspaceDirectory.activeWorkspace(),
            kgID
          )
        ) {
          const targetWorkspace = workspaceDirectory
            .workspaces()
            .find((workspace) => workspaceMatchesGraphScope(workspace, kgID))
          if (!targetWorkspace) {
            // Access may have been revoked. Never open the id in another Space.
            requestAgentTasks()
            return
          }
          workspaceDirectory.selectWorkspace(targetWorkspace)
        }
        requestAgentTask({ ...task, kgID })
      })
      return
    }
    if (entry.serverKind === "friend_request") {
      navigate(requestFriends)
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
      openThreadInItsSpace(workspaceDirectory, entry.thread, t, (target) => {
        const question = entry.workflowQuestion
        if (question && needsYou(entry)) {
          requestWorkflowQuestion(
            target,
            question.runId,
            question.stepRunId,
            question.pairId
          )
        } else {
          requestThread(target)
        }
      })
      return
    }
    if (entry.href) {
      // Only a page of this app: a notification never opens another site or
      // runs a script.
      const resolved = resolveNativeNotificationHref(
        entry.href,
        window.location
      )
      if (!resolved) return
      const target = new URL(resolved.url)
      if (target.pathname === "/agents") {
        navigate(requestAgentTasks)
        return
      }
      // A kept workflow draft opens in the editor without reloading the app.
      const draft = workflowDraftFromHref(target)
      if (draft) {
        navigate(() => openWorkflowTarget({ draftRecipeId: draft }))
        return
      }
      // A run opens in place too: reloading the app to show one run loses
      // whatever the person was in the middle of.
      const run = workflowRunFromHref(target)
      if (run) {
        navigate(() => openWorkflowTarget(run))
        return
      }
      // A socket may carry a stale chat URL before the authority check.
      if (
        entry.serverKind === "workflow_needs_you" &&
        target.pathname.startsWith("/chat/")
      )
        return
      window.location.assign(resolved.path)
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

  // All and Needs you share this list. Cancel as soon as the selected row
  // leaves its tab or group, even if the directory settles in the same flush.
  createEffect(
    () => {
      const pending = pendingWorkspaceEntry()
      if (!pending) return
      const current = shown().find((row) => row.id === pending.id)
      if (
        !current ||
        props.active === false ||
        !!props.needsOnly !== pending.needsOnly ||
        getNotificationScopeRevision() !== pending.revision
      )
        return null
      if (!workspaceDirectory.isPending()) return current
    },
    (current) => {
      if (current === undefined) return
      setPendingWorkspaceEntry(null)
      if (current) activate(current)
    }
  )

  // A reply says which agent wrote it, when this app has listed its chat.
  const rowTitle = (entry: Notification) => {
    const agent = chatAgentNames().get(entry.thread?.sessionId ?? "")
    return agent && entry.title === "Ditto replied"
      ? t(msg("{{name}} replied"), { name: agent })
      : replyNotificationText(entry, entry.title, t)
  }

  const time = (entry: Notification) => (
    <time
      class="notification-time"
      datetime={new Date(entry.timestamp).toISOString()}
      title={new Date(entry.timestamp).toLocaleString()}
    >
      {timeAgo(entry.timestamp, now(), t)}
    </time>
  )

  const senderRow = (sender: Accessor<NotificationSender>) => {
    const groupId = createUniqueId()
    const revision = getNotificationScopeRevision()
    const open = () => openGroups().has(sender().id)
    const newest = () => sender().entries[0]
    const busy = () =>
      sender().entries.some((entry) => isNotificationPending(entry.id))
    const unread = () =>
      sender().entries.filter((entry) => isNotificationUnread(entry.id)).length
    return (
      <li class="notification-sender" data-open={open() ? "true" : "false"}>
        <div class="notification-item is-dismissible">
          <button
            type="button"
            class="notification-row"
            data-kind={newest().kind}
            data-unread={unread() > 0 ? "true" : "false"}
            aria-expanded={open() ? "true" : "false"}
            aria-controls={open() ? groupId : undefined}
            onKeyDown={preventRepeatedEnter}
            onClick={() => toggleGroup(sender().id)}
          >
            <span class="notification-icon">
              <Dynamic component={kindIcon(newest())} aria-hidden="true" />
              <span class="notification-count">
                <span aria-hidden="true">
                  {sender().entries.length > 99
                    ? "99+"
                    : sender().entries.length}
                </span>
                <span class="sr-only">
                  {t(msg("{{count}} notifications"), {
                    count: sender().entries.length,
                  })}
                </span>
              </span>
            </span>
            <span class="notification-copy">
              <strong dir="auto">{sender().name}</strong>
              <span class="notification-sender-latest" dir="auto">
                {newest().title === sender().name || newest().threadKey
                  ? replyNotificationText(
                      newest(),
                      notificationPreviewText(newest()) || newest().title,
                      t
                    )
                  : newest().title}
              </span>
            </span>
            <span class="notification-meta">
              {time(newest())}
              <Show when={unread() > 0}>
                <span class="notification-unread-dot">
                  <span class="sr-only">{t(msg("Unread"))}</span>
                </span>
              </Show>
              <ChevronDown class="notification-chevron" aria-hidden="true" />
            </span>
          </button>
          <button
            type="button"
            class="notification-dismiss"
            {...busyControlAttrs(busy())}
            aria-label={t(msg("Dismiss all from {{name}}"), {
              name: sender().name,
            })}
            onClick={(event) => {
              if (busy() || revision !== getNotificationScopeRevision()) return
              restoreAfterDismiss(event.currentTarget, revision)
              dismiss(sender().entries)
            }}
          >
            <X aria-hidden="true" />
          </button>
        </div>
        <Show when={open()}>
          <ul id={groupId} aria-label={sender().name}>
            <For each={sender().entries} keyed={(row) => row.id}>
              {item}
            </For>
          </ul>
        </Show>
      </li>
    )
  }

  const dismiss = (entries: readonly Notification[]) => {
    const [saved, local] = [
      entries.filter((entry) => entry.serverId),
      entries.filter((entry) => !entry.serverId),
    ]
    for (const entry of local) removeNotification(entry.id)
    if (saved.length) props.onDismiss?.(...saved)
  }

  const item = (entry: Accessor<Notification>) => {
    const revision = getNotificationScopeRevision()
    const detailId = createUniqueId()
    const previewId = createUniqueId()
    const expanded = () => !!entry().error && expandedErrorId() === entry().id
    return (
      <li
        class={[
          "notification-item",
          {
            "is-dismissible": canDismissNotification(entry()),
            // A workflow's question is a third child of the row too
            // (see the grid in v2.css): without this it is dealt into
            // the 44px dismiss column.
            "has-actions":
              !!entry().feedback?.actions?.length ||
              entry().action === "apply_update" ||
              !!entry().keyCredit ||
              expanded() ||
              (needsYou(entry()) && !!entry().workflowQuestion),
          },
        ]}
        data-expanded={expanded() ? "true" : "false"}
        data-actionable={needsYou(entry()) ? "true" : undefined}
      >
        <button
          type="button"
          class="notification-row"
          data-kind={entry().kind}
          data-severity={entry().severity ?? "info"}
          data-unread={isNotificationUnread(entry().id) ? "true" : "false"}
          aria-expanded={
            entry().error ? (expanded() ? "true" : "false") : undefined
          }
          aria-controls={expanded() ? detailId : undefined}
          onKeyDown={(event) => {
            // Dismissal can move focus here before Enter is released.
            if (event.key === "Enter" && event.repeat) event.preventDefault()
          }}
          onClick={() => {
            if (revision !== getNotificationScopeRevision()) return
            setPendingWorkspaceEntry(null)
            if (
              entry().action === "apply_update" ||
              entry().kind === "tool_approval"
            )
              markNotificationSeen(entry().id)
            else activate(entry())
          }}
        >
          <span class="notification-icon" aria-hidden="true">
            <Dynamic
              component={kindIcon(entry())}
              class={
                entry().feedback?.status === "loading"
                  ? "feedback-spinner"
                  : undefined
              }
            />
          </span>
          <span class="notification-copy">
            <strong>
              {closedWorkflowRequest(entry())
                ? t(msg("Workflow run"))
                : (getNotificationContent(entry().id)?.title ??
                  rowTitle(entry()))}
            </strong>
            <Show when={!expanded()}>
              <span id={previewId}>
                <NotificationPreview
                  text={
                    closedWorkflowRequest(entry())
                      ? historicalWorkflowName(entry())
                      : (getNotificationContent(entry().id)?.description ??
                        replyNotificationText(
                          entry(),
                          notificationPreviewText(entry()),
                          t
                        ))
                  }
                />
              </span>
            </Show>
          </span>
          <span class="notification-meta">
            <Show
              when={
                !entry().outcomeUnknown &&
                !isHandledApproval(entry()) &&
                (entry().done ||
                  (entry().actionable === false && !entry().workflowFailed))
              }
            >
              <span>{t(msg("No action needed"))}</span>
            </Show>
            {time(entry())}
            <Show when={isNotificationUnread(entry().id)}>
              <span class="notification-unread-dot">
                <span class="sr-only">{t(msg("Unread"))}</span>
              </span>
            </Show>
          </span>
        </button>
        <Show
          when={
            entry().feedback?.actions?.length &&
            !entry().workflowQuestion &&
            !expanded()
          }
        >
          <div class="notification-actions">
            <NotificationFeedbackActions entry={entry()} />
          </div>
        </Show>
        <Show when={entry().action === "apply_update"}>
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
            <Show when={entry().severity !== "critical"}>
              <button
                type="button"
                class="notification-action"
                disabled={updateApplying()}
                onClick={() => {
                  markNotificationSeen(entry().id)
                  dismissNotificationPeek(entry().id)
                }}
              >
                {t(msg("Later"))}
              </button>
            </Show>
          </div>
        </Show>
        <Show when={entry().keyCredit}>
          {(keyCredit) => (
            <div class="notification-actions">
              <Show when={keyCredit().creditUrl}>
                {(url) => (
                  <a
                    class="notification-action is-primary inline-flex items-center"
                    href={url()}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => markNotificationSeen(entry().id)}
                  >
                    {t(msg("Add credit"))}
                  </a>
                )}
              </Show>
              <button
                type="button"
                class="notification-action"
                onClick={() => activate(entry())}
              >
                {t(msg("Settings → Models"))}
              </button>
            </div>
          )}
        </Show>
        <Show
          when={needsYou(entry()) && entry().workflowQuestion?.stepRunId}
          keyed
        >
          {(_stepRunId) => (
            <WorkflowQuestionActions
              entry={entry()}
              compact={props.compact}
              onOpenChat={() => activate(entry())}
            />
          )}
        </Show>
        <Show when={expanded()}>
          <ErrorNotificationDetail entry={entry()} id={detailId} />
        </Show>
        <Show when={canDismissNotification(entry())}>
          <button
            type="button"
            class="notification-dismiss"
            disabled={isNotificationPending(entry().id)}
            aria-label={t(msg("Dismiss: {{title}}"), {
              title: replyNotificationText(entry(), entry().title, t),
            })}
            aria-describedby={expanded() ? undefined : previewId}
            onClick={(event) => {
              if (revision !== getNotificationScopeRevision()) return
              restoreAfterDismiss(event.currentTarget, revision)
              dismiss([entry()])
            }}
          >
            <X aria-hidden="true" />
          </button>
        </Show>
      </li>
    )
  }

  return (
    <Show
      when={rows().length > 0}
      fallback={
        <Show
          when={inboxStatus() === "ready"}
          fallback={
            <div class="notifications-loading" role="status">
              <Show
                when={inboxStatus() === "error"}
                fallback={t(msg("Loading notifications…"))}
              >
                <p>{t(msg("Couldn't refresh notifications."))}</p>
                <button
                  type="button"
                  class="notification-action"
                  onClick={refreshNotificationInbox}
                >
                  {t(msg("Try again"))}
                </button>
              </Show>
            </div>
          }
        >
          <div class="notifications-empty" role="status">
            <span class="notifications-empty-symbol">
              <CircleCheck aria-hidden="true" />
            </span>
            <div class="notifications-empty-copy">
              <strong>{t(msg("You're all caught up"))}</strong>
              <p>
                {props.emptyHint ??
                  t(
                    msg(
                      "Agent updates, approvals, and connection changes appear here."
                    )
                  )}
              </p>
            </div>
          </div>
        </Show>
      }
    >
      <div class="notifications-list">
        {/* One keyed list for both tabs, so switching keeps a started answer. */}
        <Show when={needsYouList().length > 0}>
          <section aria-label={t(msg("Needs you"))}>
            <Show when={updates().length > 0}>
              <h3 class="notifications-section-title">{t(msg("Needs you"))}</h3>
            </Show>
            <ul>
              <For each={needsYouList()} keyed={(row) => row.id}>
                {(entry) => (
                  <Show when={entry().approvalId} fallback={item(entry)}>
                    <ApprovalItem
                      entry={entry()}
                      time={time(entry())}
                      active={props.active}
                    />
                  </Show>
                )}
              </For>
            </ul>
          </section>
        </Show>
        <Show when={senders().length > 0}>
          <section aria-label={t(msg("Updates"))}>
            <Show when={needsYouList().length > 0}>
              <h3 class="notifications-section-title">{t(msg("Updates"))}</h3>
            </Show>
            <ul>
              <For each={senders()} keyed={(sender) => sender.id}>
                {(sender) => (
                  <Show
                    when={sender().entries.length > 1}
                    fallback={
                      <For each={sender().entries} keyed={(row) => row.id}>
                        {item}
                      </For>
                    }
                  >
                    {senderRow(sender)}
                  </Show>
                )}
              </For>
            </ul>
          </section>
        </Show>
        <Show when={handled().length > 0}>
          <section class="notifications-handled">
            <button
              type="button"
              class="notifications-handled-toggle"
              aria-expanded={openGroups().has("handled") ? "true" : "false"}
              onKeyDown={preventRepeatedEnter}
              onClick={() => toggleGroup("handled")}
            >
              <Check aria-hidden="true" />
              <span>
                {handled().length === 1
                  ? t(msg("1 approval already handled"))
                  : t(msg("{{count}} approvals already handled"), {
                      count: handled().length,
                    })}
              </span>
              <ChevronDown class="notification-chevron" aria-hidden="true" />
            </button>
            <Show when={openGroups().has("handled")}>
              <ul>
                <For each={handled()} keyed={(row) => row.id}>
                  {item}
                </For>
              </ul>
            </Show>
          </section>
        </Show>
      </div>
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

/** The bell (or the compact header's menu trigger) that opens notifications. */
function notificationsTrigger(): HTMLElement | null {
  return (
    // The phone home covers the header while it is mounted.
    document.querySelector<HTMLElement>(".mobile-home__bell") ??
    document.querySelector<HTMLElement>(
      '.shell-header[data-compact-agent-header="true"] .mobile-agent-menu-trigger'
    ) ??
    document.querySelector<HTMLElement>("button.card-indicator-toggle")
  )
}

// "View all" closes the drawer (making its button inert) and opens the full
// notifications view, which may mount a beat later behind a Loading boundary.
// Hand keyboard focus to the view's selected tab once it exists (DITTO-4020).
let surfaceFocusPending = false
function focusPendingSurface(): void {
  if (!surfaceFocusPending) return
  // The view was left (possibly before it ever mounted): drop the request.
  if (untrack(cardSurfaceView) !== "cards") {
    surfaceFocusPending = false
    return
  }
  const tab = document.querySelector<HTMLElement>(
    '#v2-attention-card-surface [role="tab"][aria-selected="true"]'
  )
  if (!tab) return
  surfaceFocusPending = false
  restoreFocusIfDropped(tab, { preventScroll: true })
}
function requestSurfaceFocus(): void {
  surfaceFocusPending = true
  requestAnimationFrame(focusPendingSurface)
}

/**
 * On desktop, notifications open as the same docked column as Chat details.
 * Elsewhere they expand from the shell header, sharing its card and theme.
 * "View all" opens the full-screen notification surface.
 */
export const NotificationsPopover: Component<{
  /** Another top drawer (a dialog) owns the slot: stay closed under it. */
  suppressed?: boolean
}> = (props) => {
  const t = useT()
  let panelRef: HTMLElement | undefined
  let viewAllRef: HTMLButtonElement | undefined
  let focusRevision = 0
  // The docked panel leaves a notch for the header's own actions, as wide as
  // they are: the bell alone, or with Live beside it.
  const [barActionsWidth, setBarActionsWidth] = createSignal<number>()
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
    const trigger = notificationsTrigger()
    // Cancel a queued opening focus before handing focus back to the bell.
    focusRevision += 1
    toggleNotificationsPopover(false)
    trigger?.focus({ preventScroll: true })
  }
  // Escape closes the popover and hands focus back to the bell that opened
  // it, so keyboard users return to the control that opened the drawer.
  createEffect(active, (open) => {
    if (!open) return
    // They can change while the panel stays open beside the chat.
    const barActions = document.querySelector<HTMLElement>(
      ".shell-header > .header-actions"
    )
    const measureBarActions = () =>
      setBarActionsWidth(barActions?.offsetWidth || undefined)
    measureBarActions()
    const barActionsResize =
      barActions && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measureBarActions)
        : undefined
    if (barActions) barActionsResize?.observe(barActions)
    const revision = focusRevision
    queueMicrotask(() => {
      if (revision === focusRevision && active())
        panelRef?.focus({ preventScroll: true })
    })
    // Capture phase: the open drawer is the top layer, so Escape closes it
    // before any page-level handler sees the press. In bubble phase the
    // Settings Escape hotkey (registered earlier on document) left Settings
    // first, and on /chat the composer editor consumes Escape (ProseMirror
    // prevents default), so the drawer never closed (DITTO-4089).
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        isComposingKey(event) ||
        event.defaultPrevented
      )
        return
      // A modal above the drawer owns Escape (it closes first).
      if (hasActiveModalRoot(panelRef)) return
      event.preventDefault()
      event.stopPropagation()
      closeAndRestoreFocus()
    }
    const onPointerDown = (event: PointerEvent) => {
      // Beside the page it stays until closed, as Chat details does.
      if (notificationsDock()?.besidePage) return
      const target = event.target as Node
      if (
        panelRef?.contains(target) ||
        (target instanceof Element &&
          target.closest(".card-indicator-toggle, .mobile-home__bell"))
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
    document.addEventListener("keydown", onKeyDown, true)
    document.addEventListener("pointerdown", onPointerDown)
    return () => {
      barActionsResize?.disconnect()
      document.removeEventListener("keydown", onKeyDown, true)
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
      // The phone home is a modal layer. Stack above it, or it would take
      // Escape and Tab from the open drawer.
      data-modal-root={active() && mobileHomeOpen() ? "true" : undefined}
      data-modal-z-index={active() && mobileHomeOpen() ? "1" : undefined}
      data-docked={notificationsDock() ? "true" : undefined}
      data-resized={notificationsDock()?.width ? "true" : undefined}
      style={{
        "--details-size": notificationsDock()?.width
          ? `${notificationsDock()?.width}px`
          : undefined,
        "--bar-actions-width": barActionsWidth()
          ? `${barActionsWidth()}px`
          : undefined,
      }}
      inert={!active()}
      aria-hidden={active() ? undefined : "true"}
      role="dialog"
      tabindex={-1}
      aria-label={t(msg("Notifications"))}
    >
      <Show when={notificationsDock()}>
        {(dock) => (
          <PanelDivider
            label={t(msg("Resize notifications"))}
            available={dock().available}
            resize={(width) => dock().resize(width)}
          />
        )}
      </Show>
      <header class="notifications-header">
        <h2>{t(msg("Notifications"))}</h2>
        <button
          type="button"
          class="top-drawer-icon-button"
          aria-label={t(msg("Close notifications"))}
          onClick={closeAndRestoreFocus}
        >
          <X size={18} aria-hidden="true" />
        </button>
        <div class="notifications-header-actions">
          <Show when={bodyReady() && unreadNotificationCount() > 0}>
            <button
              type="button"
              class="notifications-view-all"
              onClick={(event) => {
                // Marking everything read removes this button.
                if (document.activeElement === event.currentTarget)
                  viewAllRef?.focus({ preventScroll: true })
                markAllNotificationsSeen()
              }}
            >
              {t(msg("Mark all read"))}
            </button>
          </Show>
          <button
            type="button"
            class="notifications-view-all"
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.repeat) event.preventDefault()
            }}
            ref={(button) => {
              viewAllRef = button
            }}
            onClick={() => {
              toggleNotificationsPopover(false)
              showCards()
              requestSurfaceFocus()
            }}
          >
            {t(msg("View all"))}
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
            compact
            active={active()}
            onDismiss={dismissInboxNotification}
          />
        </Loading>
        <Show when={hasClearableNotifications()}>
          <footer class="notifications-footer">
            <ClearAllButton focusAfter={() => panelRef ?? null} />
          </footer>
        </Show>
      </Show>
    </section>
  )
}

/** Clearing removes this button, so keyboard focus moves to the list. */
const ClearAllButton: Component<{ focusAfter: () => HTMLElement | null }> = (
  props
) => {
  const t = useT()
  return (
    <button
      type="button"
      class="notifications-view-all"
      onClick={() => {
        clearInboxNotifications(t)
        scheduleRestoreFocusIfDropped(props.focusAfter, {
          preventScroll: true,
        })
      }}
    >
      {t(msg("Clear all"))}
    </button>
  )
}

/** The end of the full list: the next page of older notifications. */
const OlderNotifications: Component = () => {
  const t = useT()
  const loading = () => olderNotificationsStatus() === "loading"
  const loadOlder = async () => {
    await loadOlderNotifications()
    // The last page removes this button. Keep keyboard focus in the list.
    scheduleRestoreFocusIfDropped(
      () => document.getElementById("notifications-panel"),
      { preventScroll: true }
    )
  }
  return (
    <Show when={hasOlderNotifications()}>
      <div class="notifications-loading">
        <Show when={olderNotificationsStatus() === "error"}>
          <p role="status">{t(msg("Couldn't load older notifications."))}</p>
        </Show>
        <button
          type="button"
          class="notification-action"
          aria-disabled={loading() ? "true" : undefined}
          aria-busy={loading() ? "true" : "false"}
          onKeyDown={preventRepeatedEnter}
          onClick={() => void loadOlder()}
        >
          {loading()
            ? t(msg("Loading notifications…"))
            : olderNotificationsStatus() === "error"
              ? t(msg("Try again"))
              : t(msg("Load older"))}
        </button>
      </div>
    </Show>
  )
}

/** Both filters share one keyed list, so switching tabs preserves a draft. */
export const NotificationsSurface: Component<{ onDone?: () => void }> = (
  props
) => {
  const t = useT()
  const [tab, setTab] = createSignal<"needs" | "all">("all")
  // Mounting late (behind Loading) still picks up a pending "View all" focus.
  onSettled(() => {
    requestAnimationFrame(focusPendingSurface)
  })
  // Leaving the cards view before the tab appeared cancels the request, so a
  // later, unrelated mount of this view cannot take focus for it.
  onCleanup(() => {
    if (untrack(cardSurfaceView) !== "cards") surfaceFocusPending = false
    forgetOlderNotifications()
  })
  // Done unmounts this view and its button, so focus would fall to the body.
  // Return it to the bell that opens notifications.
  const done = () => {
    surfaceFocusPending = false
    props.onDone?.()
    scheduleRestoreFocusIfDropped(() => notificationsTrigger(), {
      preventScroll: true,
    })
  }
  return (
    <section
      id="v2-attention-card-surface"
      class="notifications-surface"
      aria-label={t(msg("Notifications"))}
    >
      <header class="notifications-header is-surface">
        <h2>{t(msg("Notifications"))}</h2>
        <Show when={cardSurfaceView() === "cards" && props.onDone}>
          <button type="button" class="notifications-view-all" onClick={done}>
            {t(msg("Done"))}
          </button>
        </Show>
      </header>
      <div class="notifications-toolbar">
        <div role="tablist" aria-label={t(msg("Filter notifications"))}>
          <For each={["needs", "all"] as const}>
            {(filter) => (
              <button
                type="button"
                role="tab"
                class="notifications-tab"
                id={`notifications-${filter}`}
                aria-controls="notifications-panel"
                aria-selected={tab() === filter ? "true" : "false"}
                aria-label={
                  filter === "needs"
                    ? t(msg("Needs you, {{count}} waiting"), {
                        count: needsYouList().length,
                      })
                    : undefined
                }
                tabindex={tab() === filter ? 0 : -1}
                onClick={() => setTab(filter)}
                onKeyDown={(event) => {
                  if (
                    isComposingKey(event) ||
                    event.altKey ||
                    event.ctrlKey ||
                    event.metaKey ||
                    event.shiftKey
                  )
                    return
                  const next =
                    event.key === "Home"
                      ? "needs"
                      : event.key === "End"
                        ? "all"
                        : event.key === "ArrowLeft" ||
                            event.key === "ArrowRight"
                          ? filter === "all"
                            ? "needs"
                            : "all"
                          : null
                  if (!next) return
                  event.preventDefault()
                  setTab(next)
                  document.getElementById(`notifications-${next}`)?.focus()
                }}
              >
                <Show when={filter === "needs"} fallback={t(msg("All"))}>
                  {t(msg("Needs you"))}
                  <span class="notifications-count" aria-hidden="true">
                    {needsYouList().length}
                  </span>
                </Show>
              </button>
            )}
          </For>
        </div>
        <span class="sr-only" role="status" aria-atomic="true">
          {t(msg("{{count}} waiting for you"), {
            count: needsYouList().length,
          })}
        </span>
        <div class="notifications-header-actions">
          <button
            type="button"
            class="notifications-view-all"
            disabled={!unreadNotificationCount()}
            onClick={(event) => {
              // Move focus within this toolbar before the button disables.
              const button = event.currentTarget
              if (document.activeElement === button)
                button
                  .closest(".notifications-toolbar")
                  ?.querySelector<HTMLElement>(
                    '[role="tab"][aria-selected="true"]'
                  )
                  ?.focus({ preventScroll: true })
              markAllNotificationsSeen()
            }}
          >
            {t(msg("Mark all read"))}
          </button>
          <Show when={tab() === "all" && hasClearableNotifications()}>
            <ClearAllButton
              focusAfter={() => document.getElementById("notifications-panel")}
            />
          </Show>
        </div>
      </div>
      <div
        id="notifications-panel"
        role="tabpanel"
        aria-labelledby={`notifications-${tab()}`}
        tabindex={0}
      >
        <NotificationList
          needsOnly={tab() === "needs"}
          emptyHint={
            tab() === "needs"
              ? t(msg("No questions or approvals are waiting for you."))
              : t(
                  msg("Your updates, questions and approvals will appear here.")
                )
          }
          onDismiss={dismissInboxNotification}
        />
        <Show when={tab() === "all"}>
          <OlderNotifications />
        </Show>
      </div>
    </section>
  )
}

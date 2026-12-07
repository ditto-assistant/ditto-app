/** Visual fixtures only: every sample uses production drawer components and
 * service APIs, while its actions stay inside this simulator session. */
import {
  createComponent,
  createRoot,
  createSignal,
  flush,
  getOwner,
  runWithOwner,
} from "solid-js"
import { insert } from "@solidjs/web"
import {
  prepareWhatsAppApprovalReview,
  WhatsAppApprovalReview,
} from "./WhatsAppApprovalReview"
import {
  GroupMeApprovalReview,
  prepareGroupMeApprovalReview,
} from "./GroupMeApprovalReview"
import {
  prepareTelegramApprovalReview,
  TelegramApprovalReview,
} from "./TelegramApprovalReview"
import {
  ConnectedSendReview,
  prepareConnectedSendReview,
} from "./ConnectedSendReview"
import type { ConnectedSendVariant } from "./connectedSendReviewRequests"
import AIDataConsentDialog from "@/components/AIDataConsentDialog"
import PersonalityInfoDialog from "@/components/PersonalityInfoDialog"
import FeedbackFlagDialog from "@/components/chat-message/FeedbackFlagDialog"
import { NativeNotificationPermissionDialog } from "@/components/NativeNotificationPermissionPrompt"
import { LiveModeApprovalDialog } from "@/components/LiveModeApprovalDialog"
import { runNotificationApproval } from "@/components/notifications/NotificationsPanel"
import { addCardReceipt } from "@/components/files/cardSurfaceState"
import {
  clearSimulatorOverride,
  setSimulatorOverride,
} from "./simulatorOverrides"
import {
  clearFeedbackReviewRequests,
  setFeedbackReviewQuestion,
} from "./feedbackReviewRequests"
import {
  feedbackReviewCases,
  type FeedbackReviewState,
  feedbackReviewStates,
} from "./feedbackReviewCases"
export {
  feedbackReviewCases,
  feedbackReviewStates,
  type FeedbackReviewState,
} from "./feedbackReviewCases"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { PREF_APP_UPDATES } from "@/hooks/useNotificationInbox"
import { queryClient } from "@/lib/queryClient"
import {
  closeWhatsNew,
  openWhatsNewVersion,
} from "@/components/WhatsNew/whatsNewState"
import {
  dismissNotificationPeek,
  getNotification,
  getNotificationIds,
  type Notification,
  notificationList,
  notificationPeek,
  notificationPeekQueue,
  removeNotification,
  runNotificationAction,
  runNotificationTask,
  setNotificationPeekPaused,
  setNotificationRuntime,
  toggleNotificationsPopover,
  upsertNotification,
} from "@/components/notifications/notificationList"
import { toast, type ToastId, toastNotificationId } from "@/lib/toast"
import {
  getUpdateState,
  setUpdateActivationReviewState,
  UPDATE_COMPLETED,
  UPDATE_ERROR,
  UPDATE_READY,
} from "@/lib/updateService"
import type { JSX } from "@solidjs/web"

export type FeedbackReviewCatalogEntry = {
  id: string
  title: string
  description?: string
  status: "info" | "success" | "error" | "warning" | "loading"
  retention?: "transient" | "history"
  actions?: string[]
  actionRoles?: ("primary" | "secondary")[]
  dismissible?: boolean
  kind?: "toast" | "confirmation" | "dismiss"
}

declare global {
  interface Window {
    __dittoFeedbackReview?: {
      show: (name: FeedbackReviewState, options?: { duration?: number }) => void
      showCatalogEntry: (
        entry: FeedbackReviewCatalogEntry,
        options?: { duration?: number }
      ) => void
      clear: () => void
      cases: typeof feedbackReviewCases
      whenReady: () => Promise<void>
      pause: (paused: boolean) => void
      resolveLoading: () => void
      openHistory: () => void
      snapshot: () => {
        activeId?: string
        caseId?: FeedbackReviewState
        ready: boolean
        preparationError?: string
        activeTitle?: string
        queue: readonly string[]
        actions: readonly string[]
        rows: {
          id: string
          title: string
          status?: string
          retention?: string
        }[]
      }
    }
  }
}

export function installSimulatorFeedbackReview(
  initial?: string | null,
  owner = getOwner()
): (() => void) | undefined {
  if (!import.meta.env.VITE_SIMULATOR || typeof window === "undefined") return
  const confirmations = useConfirmationDialog()
  let disposeView: (() => void) | undefined
  let caseId: FeedbackReviewState | undefined
  let ready = false
  let preparationError: string | undefined
  let preparation = Promise.resolve()
  const approvalPath =
    /\/api\/v5\/tool-approvals\/review-approval-[^/?]+\/(?:approve|reject)/
  const mountView = (view: () => JSX.Element): void => {
    const mount = document.createElement("div")
    mount.dataset.feedbackReviewMount = "true"
    // Inside the app's render root, whose delegated event listeners are what
    // make the view's buttons and fields work; the review sections are fixed.
    ;(document.getElementById("root") ?? document.body).append(mount)
    // Mount under the app's owner for its providers, but flush outside it:
    // a flush inside an owned scope makes every effect it runs an owned
    // write, which Solid 2 refuses. (render() would do both, and registers
    // its own container for event delegation; the app root already is one.)
    const dispose = runWithOwner(owner, () =>
      createRoot((release) => {
        insert(mount, view)
        return release
      })
    )
    flush()
    disposeView = () => {
      dispose()
      mount.remove()
    }
  }
  const actions: string[] = []
  const pendingPreviews = new Set<() => void>()
  const holdPreviewAction = (): Promise<void> =>
    new Promise((resolve) => pendingPreviews.add(resolve))
  let loadingId: ToastId | undefined
  let catalogRevision = 0
  let catalogConfirmation: { id: string; title: string } | undefined
  let savedAppUpdatesPrefs:
    | readonly [
        readonly unknown[],
        { preferences: Record<string, boolean> } | undefined,
      ][]
    | undefined
  const clear = (): void => {
    disposeView?.()
    disposeView = undefined
    clearFeedbackReviewRequests()
    clearSimulatorOverride(approvalPath)
    clearSimulatorOverride(/^\/api\/v5\/notifications(?:\?|$)/)
    clearSimulatorOverride(/^\/api\/v5\/notifications\/preferences(?:\?|$)/)
    clearSimulatorOverride(/^\/api\/v5\/notifications\/errors(?:\?|$)/)
    clearSimulatorOverride(/^\/api\/v5\/tool-approvals(?:\?|$)/)
    if (savedAppUpdatesPrefs) {
      for (const [key, data] of savedAppUpdatesPrefs) {
        queryClient.setQueryData(key, data)
      }
      savedAppUpdatesPrefs = undefined
    }
    setUpdateActivationReviewState(undefined)
    // Reset the production controller's previous fixture before changing its
    // activation signals again; otherwise a completed row can reappear in the
    // next scenario simply because applying/error changed.
    window.dispatchEvent(
      new CustomEvent(UPDATE_COMPLETED, {
        detail: {
          ...getUpdateState(),
          status: "idle",
          needsRefresh: false,
          justUpdated: false,
        },
      })
    )
    ready = false
    caseId = undefined
    preparationError = undefined
    preparation = Promise.resolve()
    for (const resolve of pendingPreviews) resolve()
    pendingPreviews.clear()
    catalogRevision += 1
    catalogConfirmation = undefined
    toggleNotificationsPopover(false)
    closeWhatsNew()
    confirmations.hideConfirmationDialog()
    for (const id of [...notificationPeekQueue()])
      dismissNotificationPeek(id, "action")
    // This controller exists only in the simulator. A review starts with a
    // clean local inbox so seeded scenario rows cannot obscure its target.
    for (const id of getNotificationIds()) removeNotification(id)
    setNotificationPeekPaused(false)
    actions.splice(0)
  }
  const prepareState = async (
    name: FeedbackReviewState,
    revision: number
  ): Promise<void> => {
    const waitFor = async <T>(
      read: () => T | undefined
    ): Promise<T | undefined> => {
      const deadline = Date.now() + 8_000
      while (revision === catalogRevision && Date.now() < deadline) {
        const result = read()
        if (result !== undefined) return result
        await new Promise((resolve) => window.setTimeout(resolve, 50))
      }
      if (revision === catalogRevision)
        throw new Error(`Review state did not settle: ${name}`)
      return undefined
    }
    const visible = (selector: string): HTMLElement | undefined =>
      [...document.querySelectorAll<HTMLElement>(selector)].find(
        (element) =>
          element.getClientRects().length > 0 &&
          !element.closest('[hidden], [inert], [aria-hidden="true"]')
      )
    if (name === "dialog-feedback-flag") {
      const reason = await waitFor(() =>
        [
          ...document.querySelectorAll<HTMLButtonElement>(
            '[role="dialog"] button'
          ),
        ].find(
          (button) =>
            button.textContent?.trim() === "Harmful" &&
            button.getClientRects().length > 0
        )
      )
      if (!reason || revision !== catalogRevision) return
      reason.click()
      await waitFor(() =>
        reason.getAttribute("aria-pressed") === "true" ? reason : undefined
      )
    } else if (name.startsWith("dialog-")) {
      await waitFor(() => visible('[role="dialog"]'))
    } else if (name.startsWith("workflow-")) {
      const form = await waitFor(() => visible("[data-run-question]"))
      if (!form || revision !== catalogRevision) return
      if (name === "workflow-pending" || name === "workflow-failure") {
        const send = [
          ...form.querySelectorAll<HTMLButtonElement>("button"),
        ].find((button) => button.textContent?.includes("Send answer"))
        if (!send || send.disabled)
          throw new Error("The sample question cannot be submitted")
        send.click()
        await waitFor(() =>
          name === "workflow-pending"
            ? visible('[data-run-question] button[aria-busy="true"]')
            : notificationList().find((entry) => entry.kind === "error")
        )
      }
    } else if (
      name === "confirmation-error" ||
      name === "confirmation-pending"
    ) {
      const button = await waitFor(() =>
        [
          ...document.querySelectorAll<HTMLButtonElement>(
            ".confirmation-drawer .confirmation-actions button"
          ),
        ].find(
          (entry) =>
            !entry.disabled &&
            entry.textContent?.includes("Delete memory") &&
            entry.getClientRects().length > 0
        )
      )
      if (!button || revision !== catalogRevision) return
      button.click()
      await waitFor(() =>
        visible(
          name === "confirmation-pending"
            ? '.confirmation-drawer[aria-busy="true"]'
            : ".confirmation-drawer .feedback-dialog-error"
        )
      )
    } else if (name === "history-expanded" || name === "history-pending") {
      const row = await waitFor(() =>
        visible('.top-drawer-history .notification-row[aria-expanded="false"]')
      )
      row?.click()
      await waitFor(() =>
        visible('.top-drawer-history .notification-row[aria-expanded="true"]')
      )
    } else if (name === "update-completed") {
      await waitFor(() => visible(".top-drawer-peek"))
    } else if (name === "history-updates") {
      await waitFor(() =>
        notificationList().some((entry) => entry.id.startsWith("app-updated:"))
      )
    }
    // Capture only after the real drawer's entrance transition can settle.
    await new Promise((resolve) => window.setTimeout(resolve, 400))
  }
  const isolateReviewInbox = (): void => {
    setSimulatorOverride(/^\/api\/v5\/notifications(?:\?|$)/, {
      method: "GET",
      status: 200,
      body: { items: [] },
    })
    setSimulatorOverride(/^\/api\/v5\/tool-approvals(?:\?|$)/, {
      method: "GET",
      status: 200,
      body: { approvals: [], canDecide: true },
    })
  }
  const enableAppUpdatesForReview = (): void => {
    const existingEntries = queryClient.getQueriesData<{
      preferences: Record<string, boolean>
    }>({ queryKey: ["notifications", "preferences"] })
    savedAppUpdatesPrefs = existingEntries.map(([key, data]) => [
      key,
      data ? { preferences: { ...data.preferences } } : undefined,
    ])
    const basePreferences = existingEntries.find(([, data]) => data)?.[1]
      ?.preferences
    const merged = {
      ...(basePreferences ?? {}),
      [PREF_APP_UPDATES]: true,
    }
    setSimulatorOverride(/^\/api\/v5\/notifications\/preferences(?:\?|$)/, {
      method: "GET",
      status: 200,
      body: { preferences: merged },
    })
    queryClient.setQueriesData<{ preferences: Record<string, boolean> }>(
      { queryKey: ["notifications", "preferences"] },
      (current) => ({
        preferences: {
          ...(current?.preferences ?? {}),
          [PREF_APP_UPDATES]: true,
        },
      })
    )
  }
  const show = (
    name: FeedbackReviewState,
    options: { duration?: number } = {}
  ): void => {
    clear()
    isolateReviewInbox()
    caseId = name
    const duration = options.duration ?? 60_000
    const record = (value: string) => {
      actions.push(value)
    }
    switch (name) {
      case "whatsapp-approval":
      case "whatsapp-uncertain": {
        const id = prepareWhatsAppApprovalReview(name === "whatsapp-uncertain")
        mountView(() => createComponent(WhatsAppApprovalReview, { id }))
        break
      }
      case "telegram-approval":
      case "telegram-contact":
      case "telegram-reply":
      case "telegram-unknown":
      case "telegram-long-name":
      case "telegram-review-changed":
      case "telegram-uncertain": {
        const variants = {
          "telegram-approval": "self",
          "telegram-contact": "contact",
          "telegram-reply": "reply",
          "telegram-unknown": "unknown",
          "telegram-long-name": "long-name",
          "telegram-review-changed": "review-changed",
          "telegram-uncertain": "uncertain",
        } as const
        const id = prepareTelegramApprovalReview(variants[name])
        mountView(() => createComponent(TelegramApprovalReview, { id }))
        break
      }
      case "send-whatsapp":
      case "send-slack-self":
      case "send-gmail":
      case "send-gmail-html":
      case "send-gmail-html-images":
      case "send-gmail-sender-unknown":
      case "send-gmail-contacts-off":
      case "send-gmail-contacts-failing":
      case "send-gmail-uncertain":
      case "send-gmail-sender-changed":
      case "send-outlook":
      case "send-outlook-reply":
      case "send-outlook-draft":
      case "send-gmail-reply":
      case "send-slack-channel":
      case "send-slack-blocks":
      case "send-gmail-compose":
      case "send-gmail-alias":
      case "send-gmail-cc-only":
      case "send-gmail-head-style":
      case "send-gmail-remote-style":
      case "send-outlook-reply-unknown": {
        const variant = name.slice("send-".length) as ConnectedSendVariant
        const id = prepareConnectedSendReview(variant)
        mountView(() => createComponent(ConnectedSendReview, { id, variant }))
        break
      }
      case "groupme-delivered":
      case "groupme-failed":
      case "groupme-uncertain": {
        const id = prepareGroupMeApprovalReview(
          name === "groupme-delivered"
            ? "delivered"
            : name === "groupme-failed"
              ? "failed"
              : "uncertain"
        )
        mountView(() => createComponent(GroupMeApprovalReview, { id }))
        break
      }
      case "dialog-feedback-flag":
      case "dialog-personality-info":
      case "dialog-ai-consent-error": {
        const close = () => {
          record("close")
          disposeView?.()
          disposeView = undefined
        }
        mountView(() =>
          name === "dialog-feedback-flag"
            ? createComponent(FeedbackFlagDialog, {
                open: true,
                onClose: close,
                onSubmit: async () => {
                  record("sample-report")
                  close()
                  return true
                },
              })
            : name === "dialog-personality-info"
              ? createComponent(PersonalityInfoDialog, {
                  isOpen: true,
                  onClose: close,
                })
              : createComponent(AIDataConsentDialog, {
                  open: true,
                  surface: "chat_send",
                  isAccepting: false,
                  error: "Permission could not be saved. Try again.",
                  onAccept: () => {
                    record("sample-consent")
                    close()
                  },
                  onCancel: close,
                })
        )
        break
      }
      case "receipt":
        toast.success("Link copied", {
          id: "review:receipt",
          duration: options.duration,
        })
        break
      case "card-receipt":
        addCardReceipt(
          {
            id: "review:card-receipt",
            title: "Saved to chat",
            detail: "Your reply is ready",
          },
          { ttlMs: options.duration }
        )
        break
      case "loading":
      case "import-completed":
        loadingId = toast.loading("Importing your memories", {
          id: "review:loading",
          description: "38 of 120 memories imported.",
          progress: 32,
          duration,
          cancel: {
            label: "Cancel",
            onClick: () => {
              record("cancel")
              toast.dismiss(loadingId)
            },
          },
        })
        if (name === "import-completed")
          toast.success("Memories imported", {
            id: loadingId,
            description: "All 120 memories are ready.",
            duration,
          })
        break
      case "success":
        toast.success("Chat archived", {
          id: "review:success",
          description: "You can find it in Settings, under Archived.",
          duration: options.duration,
          action: { label: "Undo", onClick: () => record("undo") },
        })
        break
      case "error":
        toast.error("Couldn't save your changes", {
          id: "review:error",
          description:
            "Check your connection and try again. Your draft is kept.",
          duration,
          action: { label: "Try again", onClick: () => record("retry") },
          cancel: { label: "Copy details", onClick: () => record("copy") },
        })
        break
      case "action-pending": {
        const id = `review:action-pending:${catalogRevision}`
        toast.error("Couldn't save your changes", {
          id,
          description:
            "Check your connection and try again. Your draft is kept.",
          duration,
          action: { label: "Try again", onClick: holdPreviewAction },
          cancel: { label: "Copy details", onClick: () => record("copy") },
        })
        void runNotificationAction(toastNotificationId(id), "action")
        break
      }
      case "history-empty":
        toggleNotificationsPopover(true)
        break
      case "history":
      case "history-expanded":
      case "history-pending": {
        const id = `review:expanded-error:${catalogRevision}`
        setNotificationRuntime(id, {
          actions: {
            primary:
              name === "history-pending"
                ? holdPreviewAction
                : () => record("retry"),
            copy: () => record("copy"),
          },
        })
        upsertNotification({
          id,
          kind: "error",
          serverKind: "error",
          title: "Couldn't save your changes",
          body: "Check your connection and try again. Your draft is kept.",
          timestamp: Date.now(),
          severity: "warning",
          feedback: {
            status: "error",
            retention: "history",
            duration,
            dismissible: true,
            actions: [
              { id: "primary", label: "Try again", role: "primary" },
              { id: "copy", label: "Copy details", role: "secondary" },
            ],
          },
          error: {
            ref: "REVIEW-ERROR-001",
            code: "NETWORK_UNAVAILABLE",
            action: "retry",
            where: "Saving a memory",
            status: 503,
            reportable: false,
            retryable: true,
          },
        })
        toggleNotificationsPopover(true)
        if (name === "history-pending")
          void runNotificationAction(id, "primary")
        break
      }
      case "warning":
        toast.warning("GitHub needs your attention", {
          id: "review:warning",
          description:
            "Reconnect GitHub to continue syncing your repositories.",
          duration,
          action: { label: "Reconnect", onClick: () => record("reconnect") },
        })
        break
      case "update-ready": {
        const readyRevision = catalogRevision
        setUpdateActivationReviewState("ready")
        window.dispatchEvent(
          new CustomEvent(UPDATE_READY, {
            detail: {
              ...getUpdateState(),
              status: "update-ready",
              needsRefresh: true,
              justUpdated: false,
            },
          })
        )
        queueMicrotask(() => {
          if (readyRevision !== catalogRevision) return
          upsertNotification({
            id: "app-update:pending",
            kind: "system",
            title: "Update available",
            body: "New version ready. Drafts are kept.",
            timestamp: Date.now(),
            action: "apply_update",
            severity: "info",
            feedback: {
              status: "info",
              retention: "history",
              duration,
              dismissible: true,
            },
          })
        })
        break
      }
      case "update-applying":
      case "update-error":
      case "history-update-applying":
      case "history-update-error":
        setUpdateActivationReviewState(
          name === "update-applying" || name === "history-update-applying"
            ? "applying"
            : "error"
        )
        window.dispatchEvent(
          new CustomEvent(UPDATE_READY, {
            detail: {
              ...getUpdateState(),
              status: "update-ready",
              needsRefresh: true,
            },
          })
        )
        if (name.startsWith("history-")) toggleNotificationsPopover(true)
        break
      case "update-required":
      case "update-required-applying":
      case "update-required-error":
        setUpdateActivationReviewState(
          name === "update-required-applying"
            ? "applying"
            : name === "update-required-error"
              ? "error"
              : "ready"
        )
        window.dispatchEvent(
          new CustomEvent(UPDATE_ERROR, { detail: { outdated: true } })
        )
        break
      case "history-updates":
        enableAppUpdatesForReview()
        setUpdateActivationReviewState("ready")
        window.dispatchEvent(
          new CustomEvent(UPDATE_COMPLETED, {
            detail: {
              ...getUpdateState(),
              status: "outdated",
              needsRefresh: true,
              justUpdated: true,
            },
          })
        )
        toggleNotificationsPopover(true)
        break
      case "update-completed":
        enableAppUpdatesForReview()
        window.dispatchEvent(
          new CustomEvent(UPDATE_COMPLETED, {
            detail: {
              ...getUpdateState(),
              status: "idle",
              needsRefresh: false,
              justUpdated: true,
            },
          })
        )
        break
      case "approval":
      case "approval-history":
      case "approval-pending":
      case "approval-declining":
      case "approval-expired":
      case "approval-decided":
      case "approval-approved":
      case "approval-declined":
      case "approval-uncertain": {
        const id = `review:approval:${catalogRevision}`
        const approvalRevision = catalogRevision
        const settled =
          name === "approval-expired" || name === "approval-decided"
        const approvalId = `review-approval-${catalogRevision}`
        setSimulatorOverride(approvalPath, {
          method: "POST",
          status: name === "approval-uncertain" ? 504 : 200,
          body:
            name === "approval-uncertain"
              ? {
                  error: "The sample decision response could not be confirmed.",
                }
              : {
                  id: approvalId,
                  status:
                    name === "approval-declined" ? "rejected" : "approved",
                  toolName: "update_readme",
                  toolTitle: "Update README",
                },
        })
        const entry: Notification = {
          id,
          kind: "tool_approval",
          serverKind: "tool_approval_requested",
          approvalId: settled ? undefined : approvalId,
          approvalTool: "Update README",
          title: "Allow this repository change?",
          body: "Ditto wants to update the README in your project.",
          timestamp: Date.now(),
          severity: "warning",
          done: settled,
          feedback: {
            status: "warning",
            retention: "history",
            duration,
            dismissible: true,
          },
        }
        upsertNotification(entry)
        if (name === "approval-pending" || name === "approval-declining")
          void runNotificationTask(
            id,
            name === "approval-pending" ? "approve" : "reject",
            holdPreviewAction
          )
        if (
          name !== "approval" &&
          name !== "approval-pending" &&
          name !== "approval-declining"
        )
          toggleNotificationsPopover(true)
        if (name === "approval-uncertain")
          preparation = runNotificationApproval(entry, "approve").then(() => {
            if (approvalRevision !== catalogRevision) return
            for (const other of getNotificationIds())
              if (other !== id) removeNotification(other)
          })
        if (name === "approval-approved" || name === "approval-declined")
          preparation = runNotificationApproval(
            entry,
            name === "approval-approved" ? "approve" : "reject"
          ).then(() => {
            if (approvalRevision !== catalogRevision) return
            dismissNotificationPeek(id, "action")
            toggleNotificationsPopover(false)
          })
        break
      }
      case "permission":
      case "permission-pending":
      case "permission-error": {
        const [open, setOpen] = createSignal(true)
        const [busy, setBusy] = createSignal(name === "permission-pending")
        const [error, setError] = createSignal(name === "permission-error")
        mountView(() =>
          createComponent(NativeNotificationPermissionDialog, {
            get open() {
              return open()
            },
            get busy() {
              return busy()
            },
            get error() {
              return error()
            },
            onOpenChange: setOpen,
            onAllow: () => {
              setError(false)
              setBusy(true)
              record("permission-requested")
            },
            onIgnore: () => {
              setOpen(false)
              record("permission-not-now")
            },
            onIgnoreForever: () => {
              setOpen(false)
              record("permission-do-not-ask")
            },
          })
        )
        break
      }
      case "live-consent":
      case "live-consent-tool":
        mountView(() =>
          createComponent(LiveModeApprovalDialog, {
            approval: {
              id: "review-live-consent",
              name:
                name === "live-consent"
                  ? "file_feedback_for_team"
                  : "share_project_summary",
              args: {
                title: "Notification drawer feedback",
                summary:
                  "Share this sample description of the notification layout with the Ditto team.",
              },
            },
            onDecision: (approved) => {
              record(approved ? "live-approved" : "live-declined")
              disposeView?.()
              disposeView = undefined
            },
          })
        )
        break
      case "workflow-question":
      case "workflow-validation":
      case "workflow-pending":
      case "workflow-failure": {
        const runId = `review-question-${catalogRevision}`
        if (name === "workflow-failure") {
          // The review inbox is deliberately empty. Keep this offline failure
          // local; otherwise a successful error report adopts a server identity
          // and the empty review inbox immediately reconciles it away.
          setSimulatorOverride(/^\/api\/v5\/notifications\/errors(?:\?|$)/, {
            method: "POST",
            status: 503,
            body: { error: "Sample offline error reporting" },
          })
        }
        setFeedbackReviewQuestion(
          runId,
          name === "workflow-question"
            ? "fields"
            : name === "workflow-validation"
              ? "validation"
              : name === "workflow-pending"
                ? "pending"
                : "failure"
        )
        upsertNotification({
          id: `review:workflow:${catalogRevision}`,
          kind: "workflow",
          serverKind: "workflow_needs_you",
          title: "Project summary needs your answer",
          body: "Choose how to prepare the summary.",
          href: `/ai/workflows?r=review-workflow&run=${runId}`,
          timestamp: Date.now(),
        })
        toggleNotificationsPopover(true)
        break
      }
      case "confirmation":
      case "confirmation-error":
      case "confirmation-pending":
        confirmations.showConfirmationDialog({
          title: "Delete this memory?",
          content:
            "This removes the memory from your workspace. This action cannot be undone.",
          confirmLabel: "Delete memory",
          cancelLabel: "Keep memory",
          variant: "destructive",
          onConfirm: () => {
            record("confirm")
            if (name === "confirmation-error")
              throw new Error("Simulated confirmation failure")
            if (name === "confirmation-pending") return holdPreviewAction()
          },
          onCancel: () => record("cancel"),
        })
        break
      case "release-notes":
        setUpdateActivationReviewState("ready")
        openWhatsNewVersion(getUpdateState().currentVersion)
        break
      case "release-notes-reloading":
      case "release-notes-reload-error":
        setUpdateActivationReviewState(
          name === "release-notes-reloading" ? "applying" : "error"
        )
        openWhatsNewVersion(getUpdateState().currentVersion, "retry-error")
        break
      case "release-notes-loading":
      case "release-notes-error":
      case "release-notes-retry-error":
      case "release-notes-unavailable":
        setUpdateActivationReviewState("ready")
        openWhatsNewVersion(
          getUpdateState().currentVersion,
          name === "release-notes-loading"
            ? "loading"
            : name === "release-notes-retry-error"
              ? "retry-error"
              : name === "release-notes-error"
                ? "error"
                : "unavailable"
        )
        break
      case "long-message":
        toast.warning("Choose a workspace to finish importing", {
          id: "review:long-message",
          description:
            "Your imported memories are saved. Choose a workspace for the remaining files to finish the import.",
          duration,
          action: {
            label: "Review files",
            onClick: () => record("review"),
          },
        })
        break
      case "queue":
        toast.success("Link copied", {
          id: "review:queue-1",
          duration: options.duration,
        })
        toast.success("Changes saved", {
          id: "review:queue-2",
          duration: options.duration,
        })
        toast.warning("GitHub needs your attention", {
          id: "review:queue-3",
          duration,
        })
        break
    }
    const revision = catalogRevision
    preparation = preparation
      .then(() => prepareState(name, revision))
      .then(() => {
        if (revision === catalogRevision) ready = true
      })
      .catch((error: unknown) => {
        if (revision === catalogRevision)
          preparationError =
            error instanceof Error ? error.message : String(error)
      })
  }
  const showCatalogEntry = (
    entry: FeedbackReviewCatalogEntry,
    options: { duration?: number } = {}
  ): void => {
    clear()
    isolateReviewInbox()
    const revision = catalogRevision
    const id = `review:catalog:${entry.id}`
    const normalize = (value: string | null | undefined): string =>
      (value ?? "").replace(/\s+/g, " ").trim()
    const visible = (selector: string): HTMLElement | undefined =>
      [...document.querySelectorAll<HTMLElement>(selector)].find((element) => {
        const style = window.getComputedStyle(element)
        return (
          element.getClientRects().length > 0 &&
          !element.closest("[hidden], [inert]") &&
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number(style.opacity) > 0.02
        )
      })
    const waitFor = async (
      condition: () => boolean,
      description: string
    ): Promise<boolean> => {
      const deadline = Date.now() + 8_000
      while (revision === catalogRevision && Date.now() < deadline) {
        if (condition()) return true
        await new Promise((resolve) => window.setTimeout(resolve, 25))
      }
      if (revision === catalogRevision)
        throw new Error(
          `Catalog sample ${entry.id} did not settle: ${description}`
        )
      return false
    }
    const record = (label: string): void => {
      if (revision !== catalogRevision) return
      actions.push(`catalog:${entry.id}:${label}`)
    }
    const prepareCatalog = async (): Promise<void> => {
      // The real provider keeps a closing request for its 200ms exit lifecycle.
      // Do not enqueue another sample until that request has fully released.
      // A newer show/clear cancels this generation before it can publish.
      if (
        !(await waitFor(
          () => confirmations.config() === null,
          "previous confirmation teardown"
        )) ||
        revision !== catalogRevision
      )
        return
      if (entry.kind === "dismiss") {
        await waitFor(
          () =>
            !visible(
              ".top-drawer-peek, .top-drawer-history, .top-drawer-dialog"
            ),
          "all feedback dismissed"
        )
        return
      }
      if (entry.kind === "confirmation") {
        catalogConfirmation = { id, title: entry.title }
        const confirmLabel = entry.actions?.[0] ?? "Confirm"
        const cancelLabel = entry.actions?.[1] ?? "Cancel"
        confirmations.showConfirmationDialog({
          title: entry.title,
          content: entry.description ?? "",
          confirmLabel,
          cancelLabel,
          variant: entry.status === "error" ? "destructive" : "default",
          onConfirm: () => {
            record(confirmLabel)
            if (revision === catalogRevision) catalogConfirmation = undefined
          },
          onCancel: () => {
            record(cancelLabel)
            if (revision === catalogRevision) catalogConfirmation = undefined
          },
        })
        await waitFor(() => {
          const drawer = visible(".confirmation-drawer")
          return (
            !!drawer &&
            normalize(
              drawer.querySelector('[data-slot="dialog-title"]')?.textContent
            ) === normalize(entry.title)
          )
        }, "requested confirmation title visible")
        return
      }

      // Plain catalog copy enters the same adapter as production calls. Replay
      // never carries source callbacks, links, update actions or backend requests.
      toast[entry.status](entry.title, {
        id,
        description: entry.description,
        duration: options.duration ?? Infinity,
        retention: entry.retention,
        dismissible: entry.dismissible,
      })
      const notificationId = toastNotificationId(id)
      if (entry.actions?.length) {
        const notification = getNotification(notificationId)
        if (!notification?.feedback)
          throw new Error(`Catalog notification ${entry.id} was not published`)
        const labels = [...entry.actions]
        setNotificationRuntime(notificationId, {
          actions: Object.fromEntries(
            labels.map((label, index) => [
              `catalog-action-${index}`,
              () => record(label),
            ])
          ),
        })
        upsertNotification({
          ...notification,
          feedback: {
            ...notification.feedback,
            actions: labels.map((label, index) => ({
              id: `catalog-action-${index}`,
              label,
              role:
                entry.actionRoles?.[index] ??
                (index === 0 ? "primary" : "secondary"),
            })),
          },
        })
      }
      await waitFor(() => {
        const peek = visible(".top-drawer-peek")
        return (
          notificationPeek()?.id === notificationId &&
          !!peek &&
          normalize(
            peek.querySelector(".top-drawer-feedback-title")?.textContent
          ) === normalize(entry.title)
        )
      }, "requested notification title visible")
    }
    preparation = prepareCatalog()
      .then(() => {
        if (revision === catalogRevision) ready = true
      })
      .catch((error: unknown) => {
        if (revision === catalogRevision)
          preparationError =
            error instanceof Error ? error.message : String(error)
      })
  }
  window.__dittoFeedbackReview = {
    show,
    showCatalogEntry,
    clear,
    cases: feedbackReviewCases,
    whenReady: () => preparation,
    pause: setNotificationPeekPaused,
    resolveLoading: () => {
      if (loadingId !== undefined)
        toast.success("Memories imported", {
          id: loadingId,
          description: "All 120 memories are ready.",
          duration: 60000,
        })
    },
    openHistory: () => toggleNotificationsPopover(true),
    snapshot: () => ({
      caseId,
      ready,
      preparationError,
      activeId: notificationPeek()?.id ?? catalogConfirmation?.id,
      activeTitle: notificationPeek()?.title ?? catalogConfirmation?.title,
      queue: notificationPeekQueue(),
      actions: [...actions],
      rows: notificationList().map((entry) => ({
        id: entry.id,
        title: entry.title,
        status: entry.feedback?.status,
        retention: entry.feedback?.retention,
      })),
    }),
  }
  const installed = window.__dittoFeedbackReview
  let initialTimer: number | undefined
  if (feedbackReviewStates.includes(initial as FeedbackReviewState)) {
    // Let the actual shell, translations, and update listener finish mounting.
    initialTimer = window.setTimeout(
      () => show(initial as FeedbackReviewState),
      900
    )
  }
  return () => {
    window.clearTimeout(initialTimer)
    if (window.__dittoFeedbackReview !== installed) return
    clear()
    delete window.__dittoFeedbackReview
  }
}

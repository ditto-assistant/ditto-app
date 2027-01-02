import { workflowCompletionHref } from "@/lib/workflowCompletion"
import { queryData } from "@/lib/queryData"
import { createEffect, createSignal } from "solid-js"
import {
  openWorkflowTarget,
  workflowRunFromHref,
} from "@/components/workflows/workflowNavigation"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import {
  InboxRowSchema,
  markNotificationRead,
  normalizeInboxRow,
} from "@/api/notifications"
import { type FileNotification, NotificationSchema } from "@/api/notifications"
import {
  fileSuggestionTargetFromNotification,
  ingestSocketNotification,
  markNotificationSeen,
  toggleNotificationsPopover,
} from "@/components/notifications/notificationList"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import {
  type RequestedThread,
  requestFileSuggestionReview,
  requestFriends,
  requestLocalComputerLiveView,
  requestThread,
} from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import { notificationGraphId } from "@/lib/notificationPresence"
import { toast } from "@/lib/toast"
import { refreshNotificationInbox } from "@/hooks/useNotificationInbox"
import { openFileNotification } from "@/hooks/useNotifications"
import { suppressForegroundNotification } from "@/lib/foregroundNotifications"
import { resolveNativeNotificationHref } from "@/lib/nativeNotificationNavigation"

/** A tapped device notification, from the native apps or the installed PWA. */
export interface NotificationTap {
  id?: string
  title?: string
  body?: string
  data: unknown
}

export function notificationData(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {}
}

export function dataString(
  data: Record<string, unknown>,
  ...keys: string[]
): string {
  for (const key of keys) {
    const value = data[key]
    if (typeof value === "string" && value) return value
  }
  return ""
}

/**
 * A redacted push carries identifiers only. Its visible title and body are
 * generic copy ("A file was shared with you"), so nothing about the sender or
 * the file can be read from it. The text comes from the inbox row with the same
 * `notificationId`. The server redacts notifications from an encrypted Space:
 * those keep `schemaVersion` 1, with `title` and `body` sent empty and "Ditto"
 * as the actor. `schemaVersion` 2 or later is always redacted.
 */
export function isRedactedPush(dataValue: unknown): boolean {
  const data = notificationData(dataValue)
  const raw = data.schemaVersion ?? data.schema_version
  // FCM data values are strings; accept a number from any other transport.
  const version =
    typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : 0
  if (Number.isFinite(version) && version >= 2) return true
  return data.title === "" && data.body === "" && data.actorName === "Ditto"
}

export function parseNotification(
  id: string | undefined,
  title: string | undefined,
  body: string | undefined,
  dataValue: unknown
) {
  const data = notificationData(dataValue)
  // The generic copy of a redacted push must not stand in for the sender or
  // the file: a share dialog would name its sender "A file was shared with you".
  const redacted = isRedactedPush(data)
  const fallback = redacted
    ? { title: "", body: "" }
    : { title: title ?? "", body: body ?? "" }
  return NotificationSchema.safeParse({
    notificationId: dataString(data, "notificationId", "notification_id") || id,
    type: dataString(data, "type", "notificationType"),
    actorUid: dataString(data, "actorUid", "actor_uid"),
    actorName: redacted
      ? ""
      : dataString(data, "actorName", "actor_name") || fallback.title,
    title:
      dataString(data, "title", "artifactTitle", "artifact_title") ||
      fallback.body,
    body: dataString(data, "body") || fallback.body,
    kind: dataString(data, "kind"),
    href: dataString(data, "href"),
    severity: dataString(data, "severity") || "info",
    resourceType: dataString(data, "resourceType", "resource_type"),
    resourceId: dataString(data, "resourceId", "resource_id"),
    artifactId: dataString(data, "artifactId", "artifact_id"),
    agentId: dataString(data, "agentId", "agent_id"),
    kgId: dataString(data, "kgId", "kg_id"),
    read: false,
    createdAt: dataString(data, "createdAt", "created_at"),
  })
}

/**
 * Routes a tapped device notification to where it belongs in the app. Shared
 * by the native controller (Capacitor FCM) and the installed web app's
 * controller (service-worker clicks), so both open the same place.
 */
export function useNotificationTapRouter() {
  const t = useT()
  const auth = useAuth()
  const localComputersEnabled = useCachedFeature(FLAG_LOCAL_COMPUTERS)
  const accessibleGraphs = useAccessibleKnowledgeGraphs()
  const [pendingJobTarget, setPendingJobTarget] = createSignal<{
    jobId: string
    kgID: string
  } | null>(null)
  const [pendingFileSuggestionTarget, setPendingFileSuggestionTarget] =
    createSignal<{ kgID: string } | null>(null)
  const [pendingThreadTarget, setPendingThreadTarget] =
    createSignal<RequestedThread | null>(null)
  const [pendingNotificationId, setPendingNotificationId] = createSignal<
    string | null
  >(null)

  const jobTargetFromData = (dataValue: unknown) => {
    const data = notificationData(dataValue)
    const resourceType = dataString(data, "resourceType", "resource_type")
    const jobID =
      dataString(data, "jobId", "jobID", "job_id") ||
      (resourceType === "agent_job"
        ? dataString(data, "resourceId", "resource_id")
        : "")
    const userID = auth.user()?.uid ?? ""
    if (!jobID || !userID) return null
    return {
      jobId: jobID,
      userId: userID,
      kgID: dataString(data, "kgId", "kgID", "kg_id"),
    }
  }

  const openJobFromData = (dataValue: unknown): boolean => {
    const target = jobTargetFromData(dataValue)
    if (!target) return false
    routeToJob(target)
    return true
  }

  const routeToJob = (target: { jobId: string; kgID: string }): void => {
    const userID = auth.user()?.uid ?? ""
    if (!userID || (target.kgID && !accessibleGraphs.isSuccess)) {
      setPendingJobTarget(target)
      return
    }

    if (!target.kgID) {
      setActiveGraphAlias("main")
    } else {
      const graph = queryData(accessibleGraphs)?.knowledgeGraphs.find(
        (item) => item.kgID === target.kgID
      )
      if (graph) setActiveGraphAlias(graph.alias)
    }
    setPendingJobTarget(null)
    requestAgentTask({ ...target, userId: userID })
  }

  const openJobFromURL = (urlString: string): boolean => {
    try {
      const url = new URL(urlString)
      if (url.pathname.replace(/\/+$/, "") !== "/agents") return false
      const jobId =
        url.searchParams.get("job") ?? url.searchParams.get("jobId") ?? ""
      if (!jobId) return false
      routeToJob({
        jobId,
        kgID: url.searchParams.get("kg") ?? url.searchParams.get("kgID") ?? "",
      })
      return true
    } catch {
      return false
    }
  }

  // ChatFeed opens a session only inside its own graph, so a reply from
  // another space switches to that space first; the parked thread request is
  // then consumed once the active graph matches.
  const routeToThread = (raw: RequestedThread): void => {
    const uid = auth.user()?.uid
    if (!uid) {
      // Park the server's id: Personal Main can only be recognised once the
      // signed-in uid is known, so normalise on every attempt, not at tap time.
      setPendingThreadTarget(raw)
      return
    }
    const target = { ...raw, graphId: notificationGraphId(raw.graphId, uid) }
    if (target.graphId && accessibleGraphs.isPending) {
      setPendingThreadTarget(raw)
      return
    }
    setPendingThreadTarget(null)
    if (!target.graphId) {
      setActiveGraphAlias("main")
    } else {
      const graph = accessibleGraphs.isSuccess
        ? queryData(accessibleGraphs)?.knowledgeGraphs.find(
            (item) => item.kgID === target.graphId
          )
        : undefined
      if (!graph) {
        // Revoked, or the graph list failed to load. A request parked for a
        // space that is not on screen would open this conversation later, the
        // next time the person happens to enter it, so say why nothing opened.
        toast.info(t(msg("Couldn't open that conversation's space")))
        return
      }
      if (graph.isMain) {
        // ChatFeed scopes Main as "", whatever id the list gives it.
        setActiveGraphAlias("main")
        requestThread({ ...target, graphId: "" })
        return
      }
      setActiveGraphAlias(graph.alias)
    }
    requestThread(target)
  }

  const routeToFileSuggestions = (target: { kgID: string }): void => {
    if (!auth.user()?.uid || accessibleGraphs.isPending) {
      setPendingFileSuggestionTarget(target)
      return
    }
    const graph = accessibleGraphs.isSuccess
      ? queryData(accessibleGraphs)?.knowledgeGraphs.find((item) =>
          target.kgID === "" ? item.isMain : item.kgID === target.kgID
        )
      : undefined
    setPendingFileSuggestionTarget(null)
    requestFileSuggestionReview({
      ...target,
      workspaceName: graph
        ? graph.isMain
          ? "Personal Space"
          : graph.name?.trim() || graph.alias
        : "this memory",
      canWrite: graph?.canWrite ?? false,
      accessState: graph
        ? "available"
        : accessibleGraphs.isError
          ? "unknown"
          : "unavailable",
    })
  }

  const openNotificationFromData = (
    dataValue: unknown,
    parsed?: FileNotification
  ): boolean => {
    if (parsed?.type === "file_shared") {
      openFileNotification(parsed)
      return true
    }
    if (parsed?.type === "friend_request") {
      requestFriends()
      return true
    }
    const fileSuggestionTarget = parsed
      ? fileSuggestionTargetFromNotification(parsed)
      : undefined
    if (fileSuggestionTarget) {
      routeToFileSuggestions(fileSuggestionTarget)
      return true
    }
    if (openJobFromData(dataValue)) return true

    const data = notificationData(dataValue)
    const kind = dataString(data, "kind", "type", "notificationType")
    const resourceType = dataString(data, "resourceType", "resource_type")
    if (
      kind === "tool_approval_requested" ||
      resourceType === "tool_approval"
    ) {
      const computerId = dataString(data, "computerId", "computer_id")
      if (localComputersEnabled() && computerId.startsWith("host:")) {
        const parseCoord = (value: unknown): number | undefined => {
          if (value === null || value === undefined) return undefined
          if (typeof value === "string" && value.trim() === "") return undefined
          const n = Number(value)
          return Number.isFinite(n) ? n : undefined
        }
        const parsedX = parseCoord(data.targetX ?? data.target_x)
        const parsedY = parseCoord(data.targetY ?? data.target_y)
        const parsedW = parseCoord(
          data.targetFrameWidth ?? data.target_frame_width
        )
        const parsedH = parseCoord(
          data.targetFrameHeight ?? data.target_frame_height
        )
        const targetLabel = dataString(
          data,
          "targetLabel",
          "target_label",
          "targetApp",
          "target_app"
        )
        const approvalId = dataString(
          data,
          "approvalId",
          "approval_id",
          "resourceId",
          "resource_id"
        )
        const hasCoords = parsedX !== undefined && parsedY !== undefined
        requestLocalComputerLiveView({
          computerId,
          computerName:
            dataString(data, "computerName", "computer_name") || undefined,
          focusTarget:
            hasCoords || targetLabel || approvalId
              ? {
                  x: hasCoords ? parsedX : undefined,
                  y: hasCoords ? parsedY : undefined,
                  frameWidth: parsedW,
                  frameHeight: parsedH,
                  label: targetLabel || undefined,
                  approvalId: approvalId || undefined,
                }
              : undefined,
        })
      }
      toggleNotificationsPopover(true)
      return true
    }
    const agentID = dataString(data, "agentId", "agent_id")
    if (kind === "turn_completed" && agentID) {
      routeToThread({
        graphId: dataString(data, "kgId", "kg_id"),
        sessionId: agentID,
      })
      return true
    }

    const href = dataString(data, "href")
    if (!href) return false
    const target = resolveNativeNotificationHref(href, window.location)
    if (!target) return false
    if (openJobFromURL(target.url)) return true
    // A push about a workflow run opens that run in place, where its question
    // or approval is, instead of reloading the app.
    const run = workflowRunFromHref(new URL(target.url))
    if (run) {
      openWorkflowTarget(run)
      return true
    }
    window.location.assign(target.path)
    return true
  }

  let latestTap = 0
  const handleNotificationTap = (tap: NotificationTap): void => {
    const tapNumber = ++latestTap
    const parsed = parseNotification(tap.id, tap.title, tap.body, tap.data)
    const data = notificationData(tap.data)
    const notificationID =
      (parsed.success ? parsed.data.notificationId : "") ||
      dataString(data, "notificationId", "notification_id") ||
      tap.id ||
      ""
    const completion =
      dataString(data, "kind", "type", "notificationType") ===
      "workflow_run_finished"
    const href = dataString(data, "href").trim()
    const link =
      completion && href && resolveNativeNotificationHref(href, window.location)
    // Encrypted pushes omit href. Older pushes can point to Main. Use the
    // authenticated read response, never open the stale thread in the meantime.
    const resolveRun =
      completion && !(link && workflowRunFromHref(new URL(link.url)))
    if (parsed.success && !resolveRun) {
      ingestSocketNotification(
        {
          type: "notification",
          data: parsed.data,
          createdAt: parsed.data.createdAt,
        },
        { userId: auth.user()?.uid ?? "" }
      )
    }
    if (notificationID) {
      suppressForegroundNotification(notificationID)
      markNotificationSeen(`srv:${notificationID}`)
      // A tap made offline still refreshes the inbox; the next sync marks it.
      const read = markNotificationRead(notificationID)
        .catch(() => undefined)
        .finally(() => refreshNotificationInbox())
      if (resolveRun) {
        const uid = auth.user()?.uid
        void read.then((result) => {
          if (latestTap !== tapNumber || auth.user()?.uid !== uid) return
          const row = InboxRowSchema.safeParse(result)
          const href =
            row.success &&
            row.data.id === notificationID &&
            workflowCompletionHref(row.data)
          if (href) openNotificationFromData({ href })
          else toggleNotificationsPopover(true)
        })
        return
      }
    }
    if (resolveRun) return toggleNotificationsPopover(true)
    openNotificationFromData(tap.data, parsed.success ? parsed.data : undefined)
  }

  /**
   * Opens the notification with this id as the signed-in account's inbox has
   * it. For an id from the address bar, which anyone can write: an id that is
   * not in the inbox opens the notifications list.
   */
  const openNotificationById = (id: string): void => {
    setPendingNotificationId(id)
  }

  const openFromInbox = async (id: string, uid: string): Promise<void> => {
    const tapNumber = ++latestTap
    suppressForegroundNotification(id)
    markNotificationSeen(`srv:${id}`)
    const result = await markNotificationRead(id).catch(() => undefined)
    void refreshNotificationInbox()
    if (latestTap !== tapNumber || auth.user()?.uid !== uid) return
    const row = InboxRowSchema.safeParse(result)
    if (row.success && row.data.id === id) {
      const notification = normalizeInboxRow(row.data)
      const data = {
        ...notification,
        ...row.data.metadata,
        href: workflowCompletionHref(row.data) || notification.href,
      }
      if (openNotificationFromData(data, notification)) return
    }
    toggleNotificationsPopover(true)
  }

  // A launch can come before auth has settled.
  createEffect(
    () => ({ id: pendingNotificationId(), uid: auth.user()?.uid }),
    ({ id, uid }) => {
      if (!id || !uid) return
      setPendingNotificationId(null)
      void openFromInbox(id, uid)
    }
  )

  createEffect(
    () => ({
      target: pendingFileSuggestionTarget(),
      uid: auth.user()?.uid,
      pending: accessibleGraphs.isPending,
      graphs: accessibleGraphs.isSuccess
        ? queryData(accessibleGraphs)
        : undefined,
    }),
    ({ target, uid, pending }) => {
      if (!target || !uid || pending) return
      routeToFileSuggestions(target)
    }
  )

  createEffect(
    () => ({
      target: pendingJobTarget(),
      uid: auth.user()?.uid,
      success: accessibleGraphs.isSuccess,
      graphs: accessibleGraphs.isSuccess
        ? queryData(accessibleGraphs)
        : undefined,
    }),
    ({ target, uid, success }) => {
      if (!target || !uid || (target.kgID && !success)) {
        return
      }
      routeToJob(target)
    }
  )

  createEffect(
    () => ({
      target: pendingThreadTarget(),
      uid: auth.user()?.uid,
      pending: accessibleGraphs.isPending,
      graphs: accessibleGraphs.isSuccess
        ? queryData(accessibleGraphs)
        : undefined,
    }),
    ({ target, uid, pending }) => {
      if (!target || !uid) return
      if (pending && notificationGraphId(target.graphId, uid)) return
      routeToThread(target)
    }
  )

  return {
    jobTargetFromData,
    openJobFromURL,
    openNotificationFromData,
    handleNotificationTap,
    openNotificationById,
  }
}

import { App as CapacitorApp } from "@capacitor/app"
import {
  FirebaseMessaging,
  Importance,
  Visibility,
} from "@capacitor-firebase/messaging"
import type { PluginListenerHandle } from "@capacitor/core"
import { createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import {
  type AgentJob,
  AgentJobListResponseSchema,
  type AgentJobStatus,
} from "@/api/agentJobs"
import {
  listNotifications,
  markNotificationRead,
  normalizeInboxRow,
} from "@/api/notifications"
import {
  registerLiveActivityToken,
  registerNativeNotificationDevice,
} from "@/api/nativeNotifications"
import { type FileNotification, NotificationSchema } from "@/api/notifications"
import {
  fileSuggestionTargetFromNotification,
  ingestV2SocketNotification,
  markV2NotificationSeen,
} from "@/components/v2/v2Notifications"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useAuth } from "@/hooks/useAuth"
import {
  requestFileSuggestionReview,
  requestFriends,
  requestThread,
} from "@/hooks/useHomeScreen"
import { refreshNotificationInbox } from "@/hooks/useNotificationInbox"
import {
  handleIncomingNotification,
  openFileNotification,
} from "@/hooks/useNotifications"
import { setActivityIslandDynamicIslandCapability } from "@/lib/activityIslandDevice"
import { APP_VERSION, getDeviceID } from "@/lib/deviceId"
import {
  type DittoLiveActivityCapabilities,
  type DittoLiveActivityJob,
  endAllDittoLiveActivities,
  endDittoJobLiveActivity,
  getDittoLiveActivityCapabilities,
  listenForDittoLiveActivityTokens,
  UNAVAILABLE_LIVE_ACTIVITY_CAPABILITIES,
  upsertDittoJobLiveActivity,
} from "@/lib/dittoLiveActivity"
import {
  presentForegroundNotification,
  setNativeNotificationAppActive,
  suppressForegroundNotification,
} from "@/lib/foregroundNotifications"
import { resolveNativeNotificationHref } from "@/lib/nativeNotificationNavigation"
import {
  isNativeAndroidPlatform,
  isNativeIOSPlatform,
  isNativePlatform,
} from "@/lib/platform"
import { useDittoQuery } from "@/lib/useDittoQuery"

export type NativeNotificationPermission =
  | "unavailable"
  | "prompt"
  | "granted"
  | "denied"
export type NativeNotificationRegistrationState =
  | "idle"
  | "registering"
  | "registered"
  | "error"

const [nativeNotificationPermission, setNativeNotificationPermission] =
  createSignal<NativeNotificationPermission>("unavailable")
const [nativeNotificationRegistrationState, setRegistrationState] =
  createSignal<NativeNotificationRegistrationState>("idle")
const [dittoLiveActivityCapabilities, setDittoLiveActivityCapabilities] =
  createSignal<DittoLiveActivityCapabilities>(
    UNAVAILABLE_LIVE_ACTIVITY_CAPABILITIES
  )

function normalizePermission(permission: string): NativeNotificationPermission {
  if (permission === "granted") return "granted"
  if (permission === "denied") return "denied"
  return "prompt"
}

export async function refreshNativeNotificationPermission(): Promise<NativeNotificationPermission> {
  if (!isNativePlatform()) {
    setNativeNotificationPermission("unavailable")
    return "unavailable"
  }

  try {
    const permission = normalizePermission(
      (await FirebaseMessaging.checkPermissions()).receive
    )
    setNativeNotificationPermission(permission)
    return permission
  } catch (error) {
    console.warn("[notifications] Unable to check native permission", error)
    setNativeNotificationPermission("unavailable")
    return "unavailable"
  }
}

export async function requestNativeNotificationPermission(): Promise<NativeNotificationPermission> {
  if (!isNativePlatform()) return "unavailable"
  try {
    const permission = normalizePermission(
      (await FirebaseMessaging.requestPermissions()).receive
    )
    setNativeNotificationPermission(permission)
    return permission
  } catch (error) {
    console.warn("[notifications] Unable to request native permission", error)
    return refreshNativeNotificationPermission()
  }
}

export async function refreshDittoLiveActivityCapabilities(): Promise<DittoLiveActivityCapabilities> {
  const capabilities = await getDittoLiveActivityCapabilities()
  setDittoLiveActivityCapabilities(capabilities)
  setActivityIslandDynamicIslandCapability(capabilities.dynamicIslandCapable)
  return capabilities
}

function notificationData(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {}
}

function dataString(data: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = data[key]
    if (typeof value === "string" && value) return value
  }
  return ""
}

function parseNotification(
  id: string | undefined,
  title: string | undefined,
  body: string | undefined,
  dataValue: unknown
) {
  const data = notificationData(dataValue)
  const contentFree = dataString(data, "schemaVersion") === "2"
  return NotificationSchema.safeParse({
    notificationId: dataString(data, "notificationId", "notification_id") || id,
    type: dataString(data, "type", "notificationType"),
    actorUid: dataString(data, "actorUid", "actor_uid"),
    actorName: contentFree
      ? ""
      : dataString(data, "actorName", "actor_name") || title,
    title: contentFree
      ? ""
      : dataString(data, "title", "artifactTitle", "artifact_title") || body,
    body: contentFree ? "" : dataString(data, "body") || body,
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

async function loadPushContentFromInbox(
  id: string
): Promise<FileNotification | undefined> {
  if (!id) return undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      listNotifications(50).then((inbox) => {
        const row = inbox.items.find((item) => item.id === id)
        return row ? normalizeInboxRow(row) : undefined
      }),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 3_000)
      }),
    ])
  } catch (error) {
    console.warn("[notifications] Unable to load push content", error)
    return undefined
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function jobActivity(job: AgentJob, userID: string): DittoLiveActivityJob {
  const statusDetail: Record<AgentJobStatus, string> = {
    awaiting_approval: "Waiting for your approval",
    pending: "Preparing to start",
    running: "Working in the background",
    completed: "Completed",
    failed: job.errorMessage || "Needs attention",
    cancelled: "Cancelled",
  }
  return {
    jobID: job.id,
    userID,
    kgID: job.kgId,
    title: job.title?.trim() || "Ditto task",
    detail: statusDetail[job.status],
    status: job.status,
  }
}

const ACTIVE_JOB_STATUSES = new Set<AgentJobStatus>([
  "awaiting_approval",
  "pending",
  "running",
])

async function configureAndroidNotificationChannels(): Promise<void> {
  if (!isNativeAndroidPlatform()) return
  await Promise.all([
    FirebaseMessaging.createChannel({
      id: "ditto_updates",
      name: "Ditto updates",
      description: "Replies, completed work, shares, and account updates.",
      importance: Importance.Default,
      vibration: true,
      visibility: Visibility.Private,
    }),
    FirebaseMessaging.createChannel({
      id: "ditto_attention",
      name: "Needs your attention",
      description: "Approvals, failures, and other time-sensitive updates.",
      importance: Importance.High,
      vibration: true,
      visibility: Visibility.Private,
    }),
  ])
}

export default function NativeNotificationsController() {
  // Platform identity cannot change during a running Capacitor session. Avoid
  // creating native plugin listeners in the browser/PWA.
  if (!isNativePlatform()) return null

  const auth = useAuth()
  const accessibleGraphs = useAccessibleKnowledgeGraphs()
  const jobsQuery = useDittoQuery({
    queryKey: "native-live-activity-jobs",
    url: (userID) => `/api/v2/users/${userID}/agent/jobs?limit=50`,
    schema: AgentJobListResponseSchema,
    enabled: () => isNativeIOSPlatform(),
    refetchInterval: 15_000,
    staleTime: 10_000,
  })
  const syncedJobStatuses = new Map<string, AgentJobStatus>()
  const listenerHandles: PluginListenerHandle[] = []
  let liveActivityListener: PluginListenerHandle | undefined
  let registeredToken = ""
  let registeredUID = ""
  let registrationVersion = 0
  let disposed = false
  const [pendingJobTarget, setPendingJobTarget] = createSignal<{
    jobId: string
    kgID: string
  } | null>(null)
  const [pendingFileSuggestionTarget, setPendingFileSuggestionTarget] =
    createSignal<{ kgID: string } | null>(null)

  const retainListener = (handle: PluginListenerHandle): void => {
    if (disposed) {
      void handle.remove()
      return
    }
    listenerHandles.push(handle)
  }

  const registerToken = async (uid: string, token: string): Promise<void> => {
    if (!uid || !token) return
    if (registeredUID === uid && registeredToken === token) return
    const version = registrationVersion + 1
    registrationVersion = version
    setRegistrationState("registering")
    try {
      await registerNativeNotificationDevice(getDeviceID(), {
        token,
        platform: isNativeAndroidPlatform() ? "android" : "ios",
        appVersion: APP_VERSION,
      })
      if (registrationVersion !== version || auth.user()?.uid !== uid) return
      registeredUID = uid
      registeredToken = token
      setRegistrationState("registered")
    } catch (error) {
      if (registrationVersion !== version) return
      console.warn("[notifications] Unable to register device token", error)
      setRegistrationState("error")
    }
  }

  const registerActivityToken = async (
    uid: string,
    event: Parameters<typeof registerLiveActivityToken>[1]
  ): Promise<void> => {
    if (!uid || !event.token) return
    try {
      await registerLiveActivityToken(getDeviceID(), event)
    } catch (error) {
      console.warn("[live-activity] Unable to register push token", error)
    }
  }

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
      const graph = accessibleGraphs.data?.knowledgeGraphs.find(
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

  const routeToFileSuggestions = (target: { kgID: string }): void => {
    if (!auth.user()?.uid || accessibleGraphs.isPending) {
      setPendingFileSuggestionTarget(target)
      return
    }
    const graph = accessibleGraphs.isSuccess
      ? accessibleGraphs.data?.knowledgeGraphs.find((item) =>
          target.kgID === "" ? item.isMain : item.kgID === target.kgID
        )
      : undefined
    setPendingFileSuggestionTarget(null)
    requestFileSuggestionReview({
      ...target,
      workspaceName: graph
        ? graph.isMain
          ? "Main Memory"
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
    const agentID = dataString(data, "agentId", "agent_id")
    if (kind === "turn_completed" && agentID) {
      requestThread({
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
    window.location.assign(target.path)
    return true
  }

  onMount(() => {
    // Cleanup intentionally silences both native and WebSocket presentation.
    // On a remount, keep that conservative state until Capacitor reports the
    // app's real lifecycle instead of briefly presenting into a backgrounded
    // WebView. The module default still covers the first foreground startup.
    void (async () => {
      const initialState = await CapacitorApp.getState().catch(() => ({
        isActive: false,
      }))
      setNativeNotificationAppActive(initialState.isActive)
      await refreshNativeNotificationPermission()
      await configureAndroidNotificationChannels().catch((error) => {
        console.warn(
          "[notifications] Unable to configure Android channels",
          error
        )
      })
      if (isNativeIOSPlatform()) {
        await refreshDittoLiveActivityCapabilities()
      }

      retainListener(
        await CapacitorApp.addListener("appStateChange", ({ isActive }) => {
          setNativeNotificationAppActive(isActive)
          if (!isActive) return
          void refreshNativeNotificationPermission()
          void refreshNotificationInbox()
          if (isNativeIOSPlatform()) {
            void refreshDittoLiveActivityCapabilities()
          }
        })
      )
      retainListener(
        await CapacitorApp.addListener("appUrlOpen", ({ url }) => {
          openJobFromURL(url)
        })
      )
      const launchURL = await CapacitorApp.getLaunchUrl()
      if (launchURL?.url) openJobFromURL(launchURL.url)

      retainListener(
        await FirebaseMessaging.addListener("tokenReceived", (event) => {
          void registerToken(auth.user()?.uid ?? "", event.token)
        })
      )
      retainListener(
        await FirebaseMessaging.addListener("notificationReceived", (event) => {
          const data = notificationData(event.notification.data)
          const parsed = parseNotification(
            event.notification.id,
            event.notification.title,
            event.notification.body,
            event.notification.data
          )
          const deliver = (resolved?: FileNotification) => {
            if (resolved) {
              ingestV2SocketNotification(
                {
                  type: "notification",
                  data: resolved,
                  createdAt: resolved.createdAt,
                },
                { userId: auth.user()?.uid ?? "" }
              )
              refreshNotificationInbox()
              if (
                resolved.type === "file_shared" ||
                resolved.type === "friend_request"
              ) {
                handleIncomingNotification(resolved)
                return
              }
            }
            const jobTarget = jobTargetFromData(event.notification.data)
            const id =
              dataString(data, "notificationId", "notification_id") ||
              event.notification.id ||
              `${Date.now()}`
            const canOpen =
              Boolean(jobTarget) ||
              Boolean(dataString(data, "href")) ||
              Boolean(dataString(data, "artifactId", "artifact_id")) ||
              dataString(data, "type") === "friend_request" ||
              dataString(data, "kind", "type", "notificationType") ===
                "folder_merge_suggested" ||
              (dataString(data, "kind", "type") === "turn_completed" &&
                Boolean(dataString(data, "agentId", "agent_id")))
            presentForegroundNotification({
              id,
              kind: dataString(data, "kind", "type") || "notification",
              graphId: dataString(data, "kgId", "kg_id"),
              sessionId: dataString(data, "agentId", "agent_id"),
              eyebrow: dataString(data, "eyebrow") || "Ditto",
              title:
                resolved?.title || event.notification.title || "Ditto update",
              body:
                resolved?.body ||
                event.notification.body ||
                "Something changed.",
              severity: resolved?.severity ?? "info",
              actionLabel: canOpen
                ? jobTarget
                  ? "Open task"
                  : "Open"
                : undefined,
              onAction: canOpen
                ? () =>
                    openNotificationFromData(
                      event.notification.data,
                      resolved ?? (parsed.success ? parsed.data : undefined)
                    )
                : undefined,
            })
          }

          if (dataString(data, "schemaVersion") === "2") {
            // Push text is deliberately generic. Only the authenticated inbox
            // may supply names and content for the foreground presentation.
            const id = dataString(data, "notificationId", "notification_id")
            void loadPushContentFromInbox(id).then((resolved) => {
              if (!resolved) refreshNotificationInbox()
              deliver(resolved)
            })
            return
          }
          deliver(parsed.success ? parsed.data : undefined)
        })
      )
      retainListener(
        await FirebaseMessaging.addListener(
          "notificationActionPerformed",
          (event) => {
            const parsed = parseNotification(
              event.notification.id,
              event.notification.title,
              event.notification.body,
              event.notification.data
            )
            const data = notificationData(event.notification.data)
            const notificationID =
              (parsed.success ? parsed.data.notificationId : "") ||
              dataString(data, "notificationId", "notification_id") ||
              event.notification.id ||
              ""
            if (parsed.success && dataString(data, "schemaVersion") !== "2") {
              ingestV2SocketNotification(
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
              markV2NotificationSeen(`srv:${notificationID}`)
              void markNotificationRead(notificationID).finally(() =>
                refreshNotificationInbox()
              )
            }
            openNotificationFromData(
              event.notification.data,
              parsed.success ? parsed.data : undefined
            )
          }
        )
      )

      if (isNativeIOSPlatform()) {
        const activityListener = await listenForDittoLiveActivityTokens(
          (event) => {
            void registerActivityToken(auth.user()?.uid ?? "", event)
          }
        )
        if (disposed) {
          void activityListener?.remove()
        } else {
          liveActivityListener = activityListener
        }
      }
    })()
  })

  createEffect(() => {
    const target = pendingFileSuggestionTarget()
    if (!target || !auth.user()?.uid || accessibleGraphs.isPending) return
    routeToFileSuggestions(target)
  })

  createEffect(
    on(
      () => [auth.user()?.uid ?? "", nativeNotificationPermission()] as const,
      ([uid, permission], previous) => {
        const previousUID = previous?.[0] ?? ""
        const identityChanged = Boolean(previous && previousUID !== uid)
        if (identityChanged) {
          registrationVersion += 1
          registeredUID = ""
          registeredToken = ""
          setRegistrationState("idle")
          syncedJobStatuses.clear()
          if (isNativeIOSPlatform()) void endAllDittoLiveActivities()

          const resetToken = FirebaseMessaging.deleteToken().catch(
            () => undefined
          )
          if (!uid) {
            setRegistrationState("idle")
            return
          }
          if (permission === "granted") {
            void resetToken
              .then(() => FirebaseMessaging.getToken())
              .then(({ token }) => registerToken(uid, token))
              .catch((error) => {
                console.warn(
                  "[notifications] Token refresh failed after reset",
                  error
                )
              })
          }
          return
        }

        if (!uid) {
          setRegistrationState("idle")
          void FirebaseMessaging.deleteToken().catch(() => undefined)
          if (isNativeIOSPlatform()) void endAllDittoLiveActivities()
          return
        }
        if (permission !== "granted") return
        void FirebaseMessaging.getToken().then(({ token }) =>
          registerToken(uid, token)
        )
      }
    )
  )

  createEffect(() => {
    const target = pendingJobTarget()
    if (
      !target ||
      !auth.user()?.uid ||
      (target.kgID && !accessibleGraphs.isSuccess)
    ) {
      return
    }
    routeToJob(target)
  })

  createEffect(() => {
    if (!isNativeIOSPlatform()) return
    const userID = auth.user()?.uid ?? ""
    const capabilities = dittoLiveActivityCapabilities()
    if (!userID || !capabilities.pushToStartToken) return
    void registerActivityToken(userID, {
      token: capabilities.pushToStartToken,
      tokenKind: "push-to-start",
      environment: capabilities.environment,
    })
  })

  createEffect(() => {
    if (!isNativeIOSPlatform()) return
    if (!jobsQuery.isSuccess) return
    const userID = auth.user()?.uid ?? ""
    if (!userID) return

    for (const job of jobsQuery.data?.jobs ?? []) {
      const previousStatus = syncedJobStatuses.get(job.id)
      if (previousStatus === job.status) continue
      syncedJobStatuses.set(job.id, job.status)
      const activity = jobActivity(job, userID)
      if (ACTIVE_JOB_STATUSES.has(job.status)) {
        void upsertDittoJobLiveActivity(activity)
      } else if (previousStatus && ACTIVE_JOB_STATUSES.has(previousStatus)) {
        void endDittoJobLiveActivity(activity)
      }
    }
  })

  onCleanup(() => {
    disposed = true
    setNativeNotificationAppActive(false)
    for (const handle of listenerHandles) void handle.remove()
    void liveActivityListener?.remove()
  })

  return null
}

export {
  dittoLiveActivityCapabilities,
  nativeNotificationPermission,
  nativeNotificationRegistrationState,
}

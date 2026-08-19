import { App as CapacitorApp } from "@capacitor/app"
import { FirebaseMessaging } from "@capacitor-firebase/messaging"
import type { PluginListenerHandle } from "@capacitor/core"
import { createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import { toast } from "sonner-solid"
import {
  type AgentJob,
  AgentJobListResponseSchema,
  type AgentJobStatus,
} from "@/api/agentJobs"
import {
  registerLiveActivityToken,
  registerNativeNotificationDevice,
} from "@/api/nativeNotifications"
import { NotificationSchema } from "@/api/notifications"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useAuth } from "@/hooks/useAuth"
import { requestFriends } from "@/hooks/useHomeScreen"
import {
  handleIncomingNotification,
  openFileNotification,
} from "@/hooks/useNotifications"
import {
  enqueueActivityIslandNotification,
  liquidActivityIslandAlertsEnabled,
} from "@/lib/activityIslandNotifications"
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
  type DittoJobStartAnnouncement,
  listenForDittoJobStarts,
  shouldPresentDittoJobStart,
} from "@/lib/dittoLiveActivityLifecycle"
import { isNativeIOSPlatform } from "@/lib/platform"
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
  if (!isNativeIOSPlatform()) {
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
  if (!isNativeIOSPlatform()) return "unavailable"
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
  return NotificationSchema.safeParse({
    notificationId: dataString(data, "notificationId", "notification_id") || id,
    type: dataString(data, "type", "notificationType"),
    actorUid: dataString(data, "actorUid", "actor_uid"),
    actorName: dataString(data, "actorName", "actor_name") || title,
    title: dataString(data, "title", "artifactTitle", "artifact_title") || body,
    body: dataString(data, "body") || body,
    resourceId: dataString(data, "resourceId", "resource_id"),
    artifactId: dataString(data, "artifactId", "artifact_id"),
    agentId: dataString(data, "agentId", "agent_id"),
    kgId: dataString(data, "kgId", "kg_id"),
    read: false,
    createdAt: dataString(data, "createdAt", "created_at"),
  })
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

export default function NativeNotificationsController() {
  // Platform identity cannot change during a running Capacitor session. Avoid
  // creating a background jobs query or plugin listeners for web/Android.
  if (!isNativeIOSPlatform()) return null

  const auth = useAuth()
  const accessibleGraphs = useAccessibleKnowledgeGraphs()
  const jobsQuery = useDittoQuery({
    queryKey: "native-live-activity-jobs",
    url: (userID) => `/api/v2/users/${userID}/agent/jobs?limit=50`,
    schema: AgentJobListResponseSchema,
    refetchInterval: 15_000,
    staleTime: 10_000,
  })
  const syncedJobStatuses = new Map<string, AgentJobStatus>()
  const foregroundJobStarts = new Map<string, DittoJobStartAnnouncement>()
  const [foregroundJobStartVersion, setForegroundJobStartVersion] =
    createSignal(0)
  const [appIsActive, setAppIsActive] = createSignal(true)
  let hasHydratedJobStatuses = false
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
  const removeJobStartListener = listenForDittoJobStarts((start) => {
    foregroundJobStarts.set(start.jobID, start)
    setForegroundJobStartVersion((version) => version + 1)
    void jobsQuery.refetch()
  })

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
        platform: "ios",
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
    const jobID = dataString(data, "jobId", "jobID", "job_id")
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

  onMount(() => {
    void (async () => {
      await refreshNativeNotificationPermission()
      await refreshDittoLiveActivityCapabilities()
      setAppIsActive((await CapacitorApp.getState()).isActive)

      retainListener(
        await CapacitorApp.addListener("appStateChange", ({ isActive }) => {
          setAppIsActive(isActive)
          if (!isActive) return
          void refreshNativeNotificationPermission()
          void refreshDittoLiveActivityCapabilities()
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
          const parsed = parseNotification(
            event.notification.id,
            event.notification.title,
            event.notification.body,
            event.notification.data
          )
          if (
            parsed.success &&
            (parsed.data.type === "file_shared" ||
              parsed.data.type === "friend_request")
          ) {
            handleIncomingNotification(parsed.data)
            return
          }
          const data = notificationData(event.notification.data)
          const jobTarget = jobTargetFromData(event.notification.data)
          const id =
            dataString(data, "notificationId", "notification_id") ||
            event.notification.id ||
            `${Date.now()}`
          const title = event.notification.title || "Ditto update"
          const body = event.notification.body || "Something changed."
          if (liquidActivityIslandAlertsEnabled()) {
            enqueueActivityIslandNotification({
              id,
              kind: dataString(data, "type") || "notification",
              eyebrow: dataString(data, "eyebrow") || "Ditto",
              title,
              body,
              actionLabel: jobTarget ? "Open task" : undefined,
              onAction: jobTarget ? () => routeToJob(jobTarget) : undefined,
            })
          } else {
            toast(title, {
              id,
              description: body,
              action: jobTarget
                ? {
                    label: "Open task",
                    onClick: () => routeToJob(jobTarget),
                  }
                : undefined,
              duration: 10_000,
            })
          }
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
            if (parsed.success && parsed.data.type === "file_shared") {
              openFileNotification(parsed.data)
              return
            }
            if (parsed.success && parsed.data.type === "friend_request") {
              requestFriends()
              return
            }
            openJobFromData(event.notification.data)
          }
        )
      )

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
    })()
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
          foregroundJobStarts.clear()
          hasHydratedJobStatuses = false
          void endAllDittoLiveActivities()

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
          hasHydratedJobStatuses = false
          void FirebaseMessaging.deleteToken().catch(() => undefined)
          void endAllDittoLiveActivities()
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
    foregroundJobStartVersion()
    if (!jobsQuery.isSuccess) return
    const userID = auth.user()?.uid ?? ""
    if (!userID) return
    const capabilities = dittoLiveActivityCapabilities()
    const hasHydratedJobs = hasHydratedJobStatuses

    const jobs = [...(jobsQuery.data?.jobs ?? [])]
    for (const start of foregroundJobStarts.values()) {
      if (start.job && !jobs.some((job) => job.id === start.jobID)) {
        jobs.push(start.job)
      }
    }

    for (const queriedJob of jobs) {
      const announcedStart = foregroundJobStarts.get(queriedJob.id)
      const job = announcedStart
        ? { ...queriedJob, status: announcedStart.status }
        : queriedJob
      const previousStatus = syncedJobStatuses.get(job.id)
      if (previousStatus === job.status && !announcedStart) continue
      syncedJobStatuses.set(job.id, job.status)
      const presentForegroundActivity =
        appIsActive() &&
        capabilities.dynamicIslandCapable &&
        shouldPresentDittoJobStart(
          previousStatus,
          job.status,
          hasHydratedJobs,
          Boolean(announcedStart)
        )
      const activity = {
        ...jobActivity(job, userID),
        presentForegroundActivity,
      }
      if (ACTIVE_JOB_STATUSES.has(job.status)) {
        void upsertDittoJobLiveActivity(activity)
      } else if (previousStatus && ACTIVE_JOB_STATUSES.has(previousStatus)) {
        void endDittoJobLiveActivity(activity)
      }
      if (presentForegroundActivity || !ACTIVE_JOB_STATUSES.has(job.status)) {
        foregroundJobStarts.delete(job.id)
      }
    }
    hasHydratedJobStatuses = true
  })

  onCleanup(() => {
    disposed = true
    removeJobStartListener()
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

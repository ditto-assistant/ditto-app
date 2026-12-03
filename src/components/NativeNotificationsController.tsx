import { queryData } from "@/lib/queryData"
import { App as CapacitorApp } from "@capacitor/app"
import {
  FirebaseMessaging,
  Importance,
  Visibility,
} from "@capacitor-firebase/messaging"
import type { PluginListenerHandle } from "@capacitor/core"
import { createEffect, createSignal, onCleanup, onSettled } from "solid-js"
import {
  type AgentJob,
  AgentJobListResponseSchema,
  type AgentJobStatus,
} from "@/api/agentJobs"
import {
  registerLiveActivityToken,
  registerNativeNotificationDevice,
} from "@/api/nativeNotifications"
import { ingestSocketNotification } from "@/components/notifications/notificationList"
import {
  allowToolApproval,
  declineToolApproval,
} from "@/hooks/toolApprovalDecisions"
import { useAuth } from "@/hooks/useAuth"
import { refreshNotificationInbox } from "@/hooks/useNotificationInbox"
import {
  dataString,
  notificationData,
  parseNotification,
  useNotificationTapRouter,
} from "@/hooks/useNotificationTapRouter"
import { handleIncomingNotification } from "@/hooks/useNotifications"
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
} from "@/lib/foregroundNotifications"
import {
  nativeNotificationPermission,
  refreshNativeNotificationPermission,
} from "@/lib/nativeNotificationPermission"
import {
  isNativeAndroidPlatform,
  isNativeIOSPlatform,
  isNativePlatform,
} from "@/lib/platform"
import { useDittoQuery } from "@/lib/useDittoQuery"

const [dittoLiveActivityCapabilities, setDittoLiveActivityCapabilities] =
  createSignal<DittoLiveActivityCapabilities>(
    UNAVAILABLE_LIVE_ACTIVITY_CAPABILITIES
  )

export async function refreshDittoLiveActivityCapabilities(): Promise<DittoLiveActivityCapabilities> {
  const capabilities = await getDittoLiveActivityCapabilities()
  setDittoLiveActivityCapabilities(capabilities)
  setActivityIslandDynamicIslandCapability(capabilities.dynamicIslandCapable)
  return capabilities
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

  const retainListener = (handle: PluginListenerHandle): void => {
    if (disposed) {
      void handle.remove()
      return
    }
    listenerHandles.push(handle)
  }

  const registerToken = async (uid: string, token: string): Promise<void> => {
    if (
      disposed ||
      !uid ||
      !token ||
      auth.user()?.uid !== uid ||
      nativeNotificationPermission() !== "granted"
    )
      return
    if (registeredUID === uid && registeredToken === token) return
    const version = registrationVersion + 1
    registrationVersion = version
    try {
      await registerNativeNotificationDevice(getDeviceID(), {
        token,
        platform: isNativeAndroidPlatform() ? "android" : "ios",
        appVersion: APP_VERSION,
      })
      if (registrationVersion !== version || auth.user()?.uid !== uid) return
      registeredUID = uid
      registeredToken = token
    } catch (error) {
      if (registrationVersion !== version) return
      console.warn("[notifications] Unable to register device token", error)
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

  const {
    jobTargetFromData,
    openJobFromURL,
    openNotificationFromData,
    handleNotificationTap,
  } = useNotificationTapRouter()

  onSettled(() => {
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
          const parsed = parseNotification(
            event.notification.id,
            event.notification.title,
            event.notification.body,
            event.notification.data
          )
          const data = notificationData(event.notification.data)
          if (parsed.success) {
            ingestSocketNotification(
              {
                type: "notification",
                data: parsed.data,
                createdAt: parsed.data.createdAt,
              },
              { userId: auth.user()?.uid ?? "" }
            )
            refreshNotificationInbox()
            if (
              parsed.data.type === "file_shared" ||
              parsed.data.type === "friend_request"
            ) {
              handleIncomingNotification(parsed.data)
              return
            }
          }
          const jobTarget = jobTargetFromData(event.notification.data)
          const id =
            dataString(data, "notificationId", "notification_id") ||
            event.notification.id ||
            `${Date.now()}`
          const title = event.notification.title || "Ditto update"
          const body = event.notification.body || "Something changed."
          const canOpen =
            Boolean(jobTarget) ||
            Boolean(dataString(data, "href")) ||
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
            title,
            body,
            severity: parsed.success ? parsed.data.severity : "info",
            actionLabel: canOpen
              ? jobTarget
                ? "Open task"
                : "Open"
              : undefined,
            onAction: canOpen
              ? () =>
                  openNotificationFromData(
                    event.notification.data,
                    parsed.success ? parsed.data : undefined
                  )
              : undefined,
          })
        })
      )
      retainListener(
        await FirebaseMessaging.addListener(
          "notificationActionPerformed",
          (event) => {
            const actionId = event.actionId
            const data = notificationData(event.notification.data)
            const approvalId =
              dataString(data, "approvalId", "approval_id") ||
              (dataString(data, "resourceType", "resource_type") ===
              "tool_approval"
                ? dataString(data, "resourceId", "resource_id")
                : "")
            const requiresPasskey =
              data.requiresPasskey === true ||
              dataString(data, "requiresPasskey", "requires_passkey") === "true"
            if (
              approvalId &&
              !requiresPasskey &&
              actionId === "APPROVE_ACTION"
            ) {
              void allowToolApproval(approvalId).finally(() => {
                void refreshNotificationInbox()
              })
              return
            }
            if (
              approvalId &&
              !requiresPasskey &&
              actionId === "APPROVE_15M_ACTION"
            ) {
              const rawMins = data.allowGrantMinutes ?? data.allow_grant_minutes
              const parsedMins =
                typeof rawMins === "number"
                  ? Math.trunc(rawMins)
                  : Number.parseInt(
                      dataString(
                        data,
                        "allowGrantMinutes",
                        "allow_grant_minutes"
                      ),
                      10
                    )
              const mins =
                Number.isFinite(parsedMins) && parsedMins > 0 ? parsedMins : 15
              void allowToolApproval(approvalId, {
                grantDurationMinutes: Math.max(1, Math.min(60, mins)),
              }).finally(() => {
                void refreshNotificationInbox()
              })
              return
            }
            if (approvalId && actionId === "DENY_ACTION") {
              void declineToolApproval(approvalId).finally(() => {
                void refreshNotificationInbox()
              })
              return
            }
            handleNotificationTap({
              id: event.notification.id,
              title: event.notification.title,
              body: event.notification.body,
              data: event.notification.data,
            })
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

  createEffect(
    () => [auth.user()?.uid ?? "", nativeNotificationPermission()] as const,
    ([uid, permission], previous) => {
      const previousUID = previous?.[0] ?? ""
      const identityChanged = Boolean(previous && previousUID !== uid)
      if (identityChanged) {
        registrationVersion += 1
        registeredUID = ""
        registeredToken = ""
        syncedJobStatuses.clear()
        if (isNativeIOSPlatform()) void endAllDittoLiveActivities()

        const resetToken = FirebaseMessaging.deleteToken().catch(
          () => undefined
        )
        if (!uid) {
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
        void FirebaseMessaging.deleteToken().catch(() => undefined)
        if (isNativeIOSPlatform()) void endAllDittoLiveActivities()
        return
      }
      if (permission !== "granted") {
        // Forget the successful registration when access is revoked so a
        // later grant reconnects even if FCM returns the same token. Ignore
        // any registration response that was already in flight.
        registrationVersion += 1
        registeredUID = ""
        registeredToken = ""
        return
      }
      void FirebaseMessaging.getToken().then(({ token }) =>
        registerToken(uid, token)
      )
    }
  )

  createEffect(
    () => ({
      userID: auth.user()?.uid ?? "",
      capabilities: dittoLiveActivityCapabilities(),
    }),
    ({ userID, capabilities }) => {
      if (!isNativeIOSPlatform()) return
      if (!userID || !capabilities.pushToStartToken) return
      void registerActivityToken(userID, {
        token: capabilities.pushToStartToken,
        tokenKind: "push-to-start",
        environment: capabilities.environment,
      })
    }
  )

  createEffect(
    () => {
      const userID = auth.user()?.uid ?? ""
      return {
        userID,
        jobs: (queryData(jobsQuery)?.jobs ?? []).map((job) =>
          jobActivity(job, userID)
        ),
      }
    },
    ({ userID, jobs }) => {
      if (!isNativeIOSPlatform() || !userID) return

      for (const activity of jobs) {
        const previousStatus = syncedJobStatuses.get(activity.jobID)
        if (previousStatus === activity.status) continue
        syncedJobStatuses.set(activity.jobID, activity.status)
        if (ACTIVE_JOB_STATUSES.has(activity.status)) {
          void upsertDittoJobLiveActivity(activity)
        } else if (previousStatus && ACTIVE_JOB_STATUSES.has(previousStatus)) {
          void endDittoJobLiveActivity(activity)
        }
      }
    }
  )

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
  refreshNativeNotificationPermission,
}

export {
  requestNativeNotificationPermission,
  type NativeNotificationPermission,
} from "@/lib/nativeNotificationPermission"

import { queryData } from "@/lib/queryData"
import { App as CapacitorApp } from "@capacitor/app"
import {
  FirebaseMessaging,
  type Notification as PushNotification,
} from "@capacitor-firebase/messaging"
import type { PluginListenerHandle } from "@capacitor/core"
import { createEffect, createSignal, onCleanup, onSettled } from "solid-js"
import {
  type AgentJob,
  AgentJobListResponseSchema,
  type AgentJobStatus,
} from "@/api/agentJobs"
import { NOT_SHOWN } from "@/api/chatToolApprovals"
import { registerLiveActivityToken } from "@/api/nativeNotifications"
import { ingestSocketNotification } from "@/components/notifications/notificationList"
import {
  allowToolApproval,
  declineToolApproval,
} from "@/hooks/toolApprovalDecisions"
import type { FileNotification } from "@/api/notifications"
import { useAuth } from "@/hooks/useAuth"
import { useT } from "@/i18n"
import {
  refreshInboxNotification,
  refreshNotificationInbox,
} from "@/hooks/useNotificationInbox"
import {
  dataString,
  isRedactedPush,
  notificationData,
  parseNotification,
  useNotificationTapRouter,
} from "@/hooks/useNotificationTapRouter"
import { handleIncomingNotification } from "@/hooks/useNotifications"
import {
  createAndroidNotificationChannels,
  removeLegacyAndroidChannel,
} from "@/lib/androidNotificationChannels"
import { resolveNotificationApprovalAction } from "@/lib/notificationApprovalAction"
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
import { forgetPushDevice, registerPushDevice } from "@/lib/pushDevice"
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

export default function NativeNotificationsController() {
  // Platform identity cannot change during a running Capacitor session. Avoid
  // creating native plugin listeners in the browser/PWA.
  if (!isNativePlatform()) return null

  const auth = useAuth()
  const t = useT()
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
  // Whether the phone has a channel per alert category. The server must not
  // name one that doesn't exist, so a registration waits for this.
  let channelsReady: Promise<boolean> | undefined
  const androidChannelsReady = (): Promise<boolean> => {
    if (!isNativeAndroidPlatform()) return Promise.resolve(false)
    channelsReady ??= createAndroidNotificationChannels(t).then(
      () => true,
      (error) => {
        console.warn(
          "[notifications] Unable to configure Android channels",
          error
        )
        channelsReady = undefined
        return false
      }
    )
    return channelsReady
  }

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
      const supportsCategories = await androidChannelsReady()
      if (
        disposed ||
        registrationVersion !== version ||
        auth.user()?.uid !== uid
      )
        return
      await registerPushDevice(uid, {
        token,
        platform: isNativeAndroidPlatform() ? "android" : "ios",
        appVersion: APP_VERSION,
        supportsCategories,
      })
      if (supportsCategories) {
        void removeLegacyAndroidChannel().catch((error) => {
          console.warn(
            "[notifications] Unable to remove the old Android channel",
            error
          )
        })
      }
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

  /**
   * Present one foreground push. `parsed` is the notification as the inbox
   * knows it, when there is one, and `copy` is the text the toast shows. It
   * does not write the notification center; each caller does that its own way.
   * `provisional` marks copy that stands in for content still to come, so the
   * real alert for the same id replaces this toast instead of being dropped.
   */
  const presentPush = (
    push: PushNotification,
    parsed: FileNotification | undefined,
    copy: { title?: string; body?: string },
    { provisional = false } = {}
  ): void => {
    const data = notificationData(push.data)
    if (
      parsed &&
      (parsed.type === "file_shared" || parsed.type === "friend_request")
    ) {
      handleIncomingNotification(parsed)
      return
    }
    const jobTarget = jobTargetFromData(push.data)
    const serverId = dataString(data, "notificationId", "notification_id")
    const id = serverId || push.id || `${Date.now()}`
    const title = copy.title || "Ditto update"
    const body = copy.body || "Something changed."
    const completion =
      dataString(data, "kind", "type", "notificationType") ===
      "workflow_run_finished"
    const canOpen =
      completion ||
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
      severity: parsed?.severity ?? "info",
      actionLabel: canOpen ? (jobTarget ? "Open task" : "Open") : undefined,
      onAction: canOpen
        ? () =>
            completion
              ? handleNotificationTap({ id, title, body, data })
              : openNotificationFromData(push.data, parsed)
        : undefined,
      provisional,
      serverId: serverId || undefined,
    })
  }

  /**
   * A redacted push carries identifiers only, and its title and body are
   * generic copy. Seeding the stores from it would name a file's sender "A file
   * was shared with you", and the store's id dedupe would then drop the real
   * socket frame. So read the row from the refreshed inbox and present that;
   * whichever of this and the socket frame lands second is deduplicated by id.
   * Without the row, the generic toast is provisional, and the socket frame's
   * alert replaces it.
   *
   * The refresh itself puts the authoritative row in the notification center,
   * with the decision fields (`approvalId`, `actionable`) a socket projection
   * lacks, so nothing is ingested here. The result is only presented if the
   * account that received the push is still the active one.
   */
  const receiveRedactedPush = async (push: PushNotification): Promise<void> => {
    const data = notificationData(push.data)
    const id = dataString(data, "notificationId", "notification_id")
    const uid = auth.user()?.uid ?? ""
    if (!id || !uid) {
      refreshNotificationInbox()
      presentPush(push, undefined, push, { provisional: true })
      return
    }
    const row = await refreshInboxNotification(id, uid)
    if (disposed || auth.user()?.uid !== uid) return
    // Without the row the generic copy is still true, just uninformative. The
    // socket frame for the same id can still bring the sender and text, so the
    // toast must not claim the id that alert is deduplicated by.
    // An encrypted Space's push omits the link too, so take it from the row.
    const target = row?.href
      ? { ...push, data: { ...data, href: row.href } }
      : push
    presentPush(target, row, row ?? push, { provisional: !row })
  }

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
      await androidChannelsReady()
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
          if (isRedactedPush(event.notification.data)) {
            void receiveRedactedPush(event.notification)
            return
          }
          const parsed = parseNotification(
            event.notification.id,
            event.notification.title,
            event.notification.body,
            event.notification.data
          )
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
          }
          presentPush(
            event.notification,
            parsed.success ? parsed.data : undefined,
            event.notification
          )
        })
      )
      retainListener(
        await FirebaseMessaging.addListener(
          "notificationActionPerformed",
          (event) => {
            const resolved = resolveNotificationApprovalAction(
              event.actionId,
              notificationData(event.notification.data)
            )
            if (
              resolved?.kind === "approve" ||
              resolved?.kind === "approve-15m"
            ) {
              // It says itself what came of it. The list stays closed: it
              // would cover that.
              void allowToolApproval(
                resolved.approvalId,
                {
                  // The phone's own notification shows no row.
                  shownMark: NOT_SHOWN,
                  fromNotification: true,
                  grantDurationMinutes:
                    resolved.kind === "approve-15m"
                      ? resolved.grantDurationMinutes
                      : undefined,
                },
                t
              )
              return
            }
            if (resolved?.kind === "deny") {
              void declineToolApproval(resolved.approvalId).finally(() => {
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
        forgetPushDevice()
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
        forgetPushDevice()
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

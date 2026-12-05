import { createEffect } from "solid-js"
import type { PluginListenerHandle } from "@capacitor/core"
import { FLAG_MOBILE_EGRESS_TUNNEL } from "@/api/features"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { browserOpen } from "@/hooks/useHomeScreen"
import {
  dailyCapBytesFor,
  getMobileEgressPlatform,
  getMobileEgressPlugin,
  isMobileEgressEnvOverrideEnabled,
  mobileEgressSettings,
  type MobileEgressStatus,
  setMobileEgressStatus,
  updateMobileEgressSettings,
} from "@/lib/mobileEgressTunnel"

const INITIAL_BACKOFF_MS = 1_000
const MAX_BACKOFF_MS = 60_000
const STABLE_UPTIME_RESET_MS = 30_000

const TERMINAL_PAUSE_REASONS = new Set([
  "cap_reached",
  "wifi_required",
  "charging_required",
  "backgrounded",
  "os_timeout",
  "kill_switch",
  "opt_in_required",
  "revoked",
  "replaced",
  "auth_failed",
])

const RETRYABLE_ON_ONLINE_REASONS = new Set(["wifi_required"])

const RECOVERABLE_PAUSE_REASONS = new Set([
  "cap_reached",
  "wifi_required",
  "charging_required",
  "backgrounded",
  "os_timeout",
])

/**
 * Coordinates the native mobile egress tunnel (Android dataSync foreground
 * service / iOS foreground-only relay) with Firebase auth, Live browser view
 * visibility, and the OFF-by-default `mobile_egress_tunnel` feature flag.
 *
 * When the flag is off, this controller does zero network work and guarantees
 * any previously started tunnel is stopped.
 */
export default function MobileEgressController() {
  const flagEnabled = useFeature(FLAG_MOBILE_EGRESS_TUNNEL)
  const auth = useAuth()

  const isEnabled = () => flagEnabled() || isMobileEgressEnvOverrideEnabled()

  createEffect(
    () => ({
      flagOn: isEnabled(),
      user: auth.user(),
      settings: mobileEgressSettings(),
      liveViewOpen: browserOpen(),
    }),
    ({ flagOn, user, settings, liveViewOpen }) => {
      const plugin = getMobileEgressPlugin()
      const platform = getMobileEgressPlatform()
      if (!plugin || !platform) return

      const shouldRun =
        flagOn &&
        Boolean(user) &&
        settings.consentAccepted &&
        settings.enabled &&
        (settings.mode !== "live_view" || liveViewOpen)

      if (!shouldRun) {
        void plugin
          .stop()
          .then((st) => {
            if (st) setMobileEgressStatus(st)
          })
          .catch(() => {})
        return
      }

      let disposed = false
      let connecting = false
      let terminalStopReason: string | null = null
      let connected = false
      let lastSeq = -1
      let backoffMs = INITIAL_BACKOFF_MS
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      let stableTimer: ReturnType<typeof setTimeout> | undefined
      let statusHandle: PluginListenerHandle | undefined
      let killHandle: PluginListenerHandle | undefined

      const clearRetry = () => {
        if (retryTimer !== undefined) {
          clearTimeout(retryTimer)
          retryTimer = undefined
        }
      }

      const clearStable = () => {
        if (stableTimer !== undefined) {
          clearTimeout(stableTimer)
          stableTimer = undefined
        }
      }

      const isOffline = () =>
        typeof navigator !== "undefined" && navigator.onLine === false

      const scheduleReconnect = (immediate = false) => {
        if (disposed || terminalStopReason !== null || isOffline()) return
        if (immediate) {
          clearRetry()
          void connect()
          return
        }
        if (retryTimer !== undefined) return
        const jitter = Math.floor(
          Math.random() * Math.min(1_000, backoffMs * 0.25)
        )
        const delay = backoffMs + jitter
        backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS)
        retryTimer = setTimeout(() => {
          retryTimer = undefined
          if (
            !disposed &&
            terminalStopReason === null &&
            !connected &&
            !isOffline()
          ) {
            void connect()
          }
        }, delay)
      }

      const handleStatus = (st: MobileEgressStatus) => {
        if (disposed) return
        if (typeof st.seq === "number" && st.seq > 0) {
          if (st.seq < lastSeq) return
          lastSeq = st.seq
        }
        setMobileEgressStatus(st)

        const wasRecoverablePause =
          terminalStopReason !== null &&
          RECOVERABLE_PAUSE_REASONS.has(terminalStopReason)
        const stopReason = st.revoked
          ? "revoked"
          : st.replaced
            ? "replaced"
            : st.authFailed
              ? "auth_failed"
              : TERMINAL_PAUSE_REASONS.has(st.pauseReason)
                ? st.pauseReason
                : null
        if (stopReason !== null) {
          terminalStopReason = stopReason
          connected = false
          clearRetry()
          clearStable()
          return
        }
        if (
          wasRecoverablePause &&
          !RECOVERABLE_PAUSE_REASONS.has(st.pauseReason)
        ) {
          terminalStopReason = null
          if (!st.connected) {
            connected = false
            clearStable()
            scheduleReconnect(false)
            return
          }
        }

        if (st.connected) {
          terminalStopReason = null
          connected = true
          clearRetry()
          if (stableTimer === undefined) {
            stableTimer = setTimeout(() => {
              stableTimer = undefined
              if (connected) backoffMs = INITIAL_BACKOFF_MS
            }, STABLE_UPTIME_RESET_MS)
          }
          return
        }

        connected = false
        clearStable()
        if (st.state === "disconnected") {
          scheduleReconnect(false)
        }
      }

      const connect = async () => {
        if (
          disposed ||
          terminalStopReason !== null ||
          connecting ||
          isOffline()
        ) {
          return
        }
        clearRetry()
        connecting = true
        try {
          const base = getAPIBaseURL()
          const token = await user!.getIdToken()
          if (disposed || auth.user()?.uid !== user!.uid) return
          const st = await plugin.start({
            optIn: true,
            token,
            apiBase: base,
            deviceId: settings.deviceId,
            wifiOnly: settings.wifiOnly,
            chargingOnly: settings.chargingOnly,
            dailyCapBytes: dailyCapBytesFor(settings),
            allowLocal: import.meta.env?.DEV === true,
          })
          if (st) handleStatus(st)
        } catch {
          if (!disposed && terminalStopReason === null) {
            scheduleReconnect(false)
          }
        } finally {
          connecting = false
        }
      }

      void plugin
        .addListener("statusChange", handleStatus)
        .then((handle) => {
          if (disposed) {
            void handle.remove()
          } else {
            statusHandle = handle
          }
        })
        .catch(() => {})

      void plugin
        .addListener("killSwitch", () => {
          if (disposed) return
          terminalStopReason = "kill_switch"
          clearRetry()
          clearStable()
          updateMobileEgressSettings({ enabled: false })
        })
        .then((handle) => {
          if (disposed) {
            void handle.remove()
          } else {
            killHandle = handle
          }
        })
        .catch(() => {})

      const onOnline = () => {
        if (disposed) return
        // Only retry transient network pauses (e.g. wifi_required); never
        // override terminal stops like revoked, replaced, auth_failed, or cap_reached.
        if (terminalStopReason !== null) {
          if (!RETRYABLE_ON_ONLINE_REASONS.has(terminalStopReason)) {
            return
          }
          terminalStopReason = null
        }
        backoffMs = INITIAL_BACKOFF_MS
        if (!connected) scheduleReconnect(true)
      }
      const onOffline = () => {
        clearRetry()
      }
      window.addEventListener("online", onOnline)
      window.addEventListener("offline", onOffline)

      void connect()

      return () => {
        disposed = true
        clearRetry()
        clearStable()
        window.removeEventListener("online", onOnline)
        window.removeEventListener("offline", onOffline)
        void statusHandle?.remove()
        void killHandle?.remove()
        void plugin.stop().catch(() => {})
      }
    }
  )

  return null
}

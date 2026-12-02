import { type PluginListenerHandle, registerPlugin } from "@capacitor/core"
import {
  getPlatformString,
  isNativeAndroidPlatform,
  isNativeIOSPlatform,
} from "@/lib/platform"

export const SCREEN_VISIBILITY_HEARTBEAT_MS = 5_000

export interface ScreenVisibilityReport {
  visible: boolean | null
  platform: string
  source: string
  clientTimestampMs: number
}

export interface NativeScreenVisibilityState {
  visible: boolean
  source?: string
  observedAtMs?: number
}

export interface DittoScreenVisibilityPlugin {
  getState(): Promise<NativeScreenVisibilityState>
  addListener(
    eventName: "visibilityChange",
    listenerFunc: (event: NativeScreenVisibilityState) => void
  ): Promise<PluginListenerHandle>
}

const defaultNativePlugin = registerPlugin<DittoScreenVisibilityPlugin>(
  "DittoScreenVisibility"
)

export interface ScreenVisibilityMonitorOptions {
  heartbeatMs?: number
  now?: () => number
  platform?: () => string
  isNativeIOS?: () => boolean
  isNativeAndroid?: () => boolean
  nativePlugin?: DittoScreenVisibilityPlugin
  desktopBridge?: () =>
    | NonNullable<Window["dittoDesktop"]>["screenVisibility"]
    | undefined
  doc?: Pick<
    Document,
    "visibilityState" | "addEventListener" | "removeEventListener"
  > | null
  win?: Pick<Window, "addEventListener" | "removeEventListener"> | null
}

export interface ScreenVisibilityMonitor {
  start(): void
  stop(): void
  reportNow(): void
  current(): ScreenVisibilityReport
}

function readDocumentVisible(
  doc:
    | Pick<
        Document,
        "visibilityState" | "addEventListener" | "removeEventListener"
      >
    | null
    | undefined
): boolean | null {
  if (!doc) return null
  if (doc.visibilityState === "visible") return true
  if (doc.visibilityState === "hidden") return false
  return null
}

/**
 * Monitors platform-specific screen visibility and reports updates plus a
 * periodic heartbeat for server-side verbal-approval gating.
 *
 * Fail-closed contract:
 * - Web / PWA: Page Visibility API + pagehide/freeze events.
 * - Desktop (Electron): main-process powerMonitor (lock-screen / suspend /
 *   shutdown) via window.dittoDesktop.screenVisibility; fails closed (null) if
 *   the preload bridge is unavailable or errors.
 * - iOS (Capacitor): DittoScreenVisibility native plugin (UIApplication active
 *   + protectedDataAvailable) combined with document.visibilityState; fails
 *   closed (null) if the native plugin is unavailable or errors.
 * - Android (Capacitor): DittoScreenVisibility native plugin (PowerManager
 *   isInteractive + !KeyguardManager.isKeyguardLocked + resumed activity)
 *   combined with document.visibilityState; fails closed (null) if the native
 *   plugin is unavailable or errors.
 */
export function createScreenVisibilityMonitor(
  onReport: (report: ScreenVisibilityReport) => void,
  options: ScreenVisibilityMonitorOptions = {}
): ScreenVisibilityMonitor {
  const heartbeatMs = options.heartbeatMs ?? SCREEN_VISIBILITY_HEARTBEAT_MS
  const now = options.now ?? Date.now
  const resolvePlatform = options.platform ?? getPlatformString
  const resolveIOS = options.isNativeIOS ?? isNativeIOSPlatform
  const resolveAndroid = options.isNativeAndroid ?? isNativeAndroidPlatform
  const nativePlugin = options.nativePlugin ?? defaultNativePlugin
  const resolveDesktopBridge =
    options.desktopBridge ??
    (() =>
      typeof window !== "undefined"
        ? window.dittoDesktop?.screenVisibility
        : undefined)
  const doc =
    options.doc !== undefined
      ? options.doc
      : typeof document !== "undefined"
        ? document
        : null
  const win =
    options.win !== undefined
      ? options.win
      : typeof window !== "undefined"
        ? window
        : null

  let running = false
  let generation = 0
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null
  let pageHidden = false
  let pageFrozen = false
  let desktopVisible: boolean | null = null
  let desktopSource = "electron_bridge_unavailable"
  let hasReceivedDesktopEvent = false
  let lastDesktopObservedAtMs: number | null = null
  let nativeVisible: boolean | null = null
  let nativeSource = "native_plugin_unavailable"
  let hasReceivedNativeEvent = false
  let lastNativeObservedAtMs: number | null = null
  let cleanups: Array<() => void> = []

  function isDesktopMode(): boolean {
    return (
      resolvePlatform() === "desktop" ||
      (typeof window !== "undefined" &&
        window.dittoDesktop?.platform === "electron")
    )
  }

  function current(): ScreenVisibilityReport {
    const platform = resolvePlatform()
    const clientTimestampMs = now()

    if (isDesktopMode()) {
      return {
        visible: desktopVisible,
        platform: "desktop",
        source: desktopSource,
        clientTimestampMs,
      }
    }

    const docVisible = readDocumentVisible(doc)
    const webVisible: boolean | null =
      docVisible === null
        ? null
        : !pageHidden && !pageFrozen && docVisible === true

    if (resolveIOS()) {
      const visible: boolean | null =
        nativeVisible === null
          ? null
          : nativeVisible === true && webVisible === true
      return {
        visible,
        platform: "ios",
        source:
          nativeVisible === null ? nativeSource : "ios_native_and_document",
        clientTimestampMs,
      }
    }

    if (resolveAndroid()) {
      const visible: boolean | null =
        nativeVisible === null
          ? null
          : nativeVisible === true && webVisible === true
      return {
        visible,
        platform: "android",
        source:
          nativeVisible === null ? nativeSource : "android_native_and_document",
        clientTimestampMs,
      }
    }

    return {
      visible: webVisible,
      platform,
      source:
        webVisible === null ? "document_unavailable" : "document_visibility",
      clientTimestampMs,
    }
  }

  function emit(): void {
    if (!running) return
    onReport(current())
  }

  function attachDocumentListeners(): void {
    const handleVisibilityChange = () => {
      if (doc?.visibilityState === "visible") {
        pageHidden = false
        pageFrozen = false
      }
      emit()
    }
    const handlePageHide = () => {
      pageHidden = true
      emit()
    }
    const handlePageShow = () => {
      pageHidden = false
      pageFrozen = false
      emit()
    }
    const handleFreeze = () => {
      pageFrozen = true
      emit()
    }
    const handleResume = () => {
      pageFrozen = false
      emit()
    }

    if (doc) {
      doc.addEventListener("visibilitychange", handleVisibilityChange)
      doc.addEventListener("freeze", handleFreeze)
      doc.addEventListener("resume", handleResume)
      cleanups.push(() => {
        doc.removeEventListener("visibilitychange", handleVisibilityChange)
        doc.removeEventListener("freeze", handleFreeze)
        doc.removeEventListener("resume", handleResume)
      })
    }
    if (win) {
      win.addEventListener("pagehide", handlePageHide)
      win.addEventListener("pageshow", handlePageShow)
      cleanups.push(() => {
        win.removeEventListener("pagehide", handlePageHide)
        win.removeEventListener("pageshow", handlePageShow)
      })
    }
  }

  function startDesktop(expectedGen: number): void {
    desktopVisible = null
    desktopSource = "electron_bridge_unavailable"
    hasReceivedDesktopEvent = false
    lastDesktopObservedAtMs = null
    const bridge = resolveDesktopBridge()
    if (!bridge) {
      emit()
      return
    }
    const applyDesktopState = (
      snap:
        | {
            visible: boolean
            source?: string
            observedAtMs?: number
          }
        | undefined,
      fromEvent: boolean
    ) => {
      if (!running || generation !== expectedGen) return
      const observedAtMs =
        typeof snap?.observedAtMs === "number" &&
        Number.isFinite(snap.observedAtMs)
          ? snap.observedAtMs
          : null
      if (fromEvent) {
        hasReceivedDesktopEvent = true
      } else if (
        hasReceivedDesktopEvent &&
        (observedAtMs === null ||
          lastDesktopObservedAtMs === null ||
          observedAtMs <= lastDesktopObservedAtMs)
      ) {
        return
      }
      if (
        observedAtMs !== null &&
        lastDesktopObservedAtMs !== null &&
        observedAtMs < lastDesktopObservedAtMs
      ) {
        return
      }
      if (observedAtMs !== null) {
        lastDesktopObservedAtMs = observedAtMs
      }
      let nextVisible: boolean | null
      let nextSource: string
      if (typeof snap?.visible === "boolean") {
        nextVisible = snap.visible
        nextSource = snap.source || "electron_power_monitor"
      } else {
        nextVisible = null
        nextSource = "electron_bridge_invalid"
      }
      if (
        !fromEvent &&
        desktopVisible === nextVisible &&
        desktopSource === nextSource
      ) {
        return
      }
      desktopVisible = nextVisible
      desktopSource = nextSource
      emit()
    }
    try {
      const unsub = bridge.onChange((snap) => {
        applyDesktopState(snap, true)
      })
      cleanups.push(unsub)
    } catch {
      desktopVisible = null
      desktopSource = "electron_bridge_error"
      emit()
      return
    }

    const pollDesktopStatus = () => {
      void bridge
        .status()
        .then((res) => {
          if (!running || generation !== expectedGen) return
          if (res?.ok === true && res.value) {
            applyDesktopState(res.value, false)
          } else {
            desktopVisible = null
            desktopSource = "electron_bridge_error"
            emit()
          }
        })
        .catch(() => {
          if (!running || generation !== expectedGen) return
          desktopVisible = null
          desktopSource = "electron_bridge_error"
          emit()
        })
    }
    pollDesktopStatus()
    if (heartbeatMs > 0) {
      const pollTimer = setInterval(pollDesktopStatus, heartbeatMs)
      cleanups.push(() => clearInterval(pollTimer))
    }
  }

  function startNative(expectedGen: number, isIOS: boolean): void {
    nativeVisible = null
    nativeSource = isIOS
      ? "ios_plugin_unavailable"
      : "android_plugin_unavailable"
    hasReceivedNativeEvent = false
    lastNativeObservedAtMs = null
    attachDocumentListeners()

    let listenerHandle: PluginListenerHandle | null = null
    let disposed = false
    cleanups.push(() => {
      disposed = true
      if (listenerHandle) {
        void listenerHandle.remove().catch(() => {})
        listenerHandle = null
      }
    })

    const applyNativeState = (
      state: NativeScreenVisibilityState | undefined,
      fromEvent: boolean
    ) => {
      if (!running || generation !== expectedGen || disposed) return
      const observedAtMs =
        typeof state?.observedAtMs === "number" &&
        Number.isFinite(state.observedAtMs)
          ? state.observedAtMs
          : null
      if (fromEvent) {
        hasReceivedNativeEvent = true
      } else if (
        hasReceivedNativeEvent &&
        (observedAtMs === null ||
          lastNativeObservedAtMs === null ||
          observedAtMs <= lastNativeObservedAtMs)
      ) {
        return
      }
      if (
        observedAtMs !== null &&
        lastNativeObservedAtMs !== null &&
        observedAtMs < lastNativeObservedAtMs
      ) {
        return
      }
      if (observedAtMs !== null) {
        lastNativeObservedAtMs = observedAtMs
      }
      let nextVisible: boolean | null
      let nextSource: string
      if (typeof state?.visible === "boolean") {
        nextVisible = state.visible
        nextSource =
          state.source ||
          (isIOS ? "ios_application_state" : "android_power_manager")
      } else {
        nextVisible = null
        nextSource = isIOS ? "ios_plugin_invalid" : "android_plugin_invalid"
      }
      if (
        !fromEvent &&
        nativeVisible === nextVisible &&
        nativeSource === nextSource
      ) {
        return
      }
      nativeVisible = nextVisible
      nativeSource = nextSource
      emit()
    }

    const pollNativeState = () => {
      try {
        void nativePlugin
          .getState()
          .then((state) => {
            applyNativeState(state, false)
          })
          .catch(() => {
            if (!running || generation !== expectedGen || disposed) return
            nativeVisible = null
            nativeSource = isIOS
              ? "ios_plugin_unavailable"
              : "android_plugin_unavailable"
            emit()
          })
      } catch {
        if (!running || generation !== expectedGen || disposed) return
        nativeVisible = null
        nativeSource = isIOS
          ? "ios_plugin_unavailable"
          : "android_plugin_unavailable"
        emit()
      }
    }

    try {
      void nativePlugin
        .addListener("visibilityChange", (event) => {
          applyNativeState(event, true)
        })
        .then((handle) => {
          if (disposed || !running || generation !== expectedGen) {
            void handle.remove().catch(() => {})
            return
          }
          listenerHandle = handle
        })
        .catch(() => {
          if (!running || generation !== expectedGen || disposed) return
          nativeVisible = null
          nativeSource = isIOS
            ? "ios_plugin_unavailable"
            : "android_plugin_unavailable"
          emit()
        })

      pollNativeState()
      if (heartbeatMs > 0) {
        const pollTimer = setInterval(pollNativeState, heartbeatMs)
        cleanups.push(() => clearInterval(pollTimer))
      }
    } catch {
      nativeVisible = null
      nativeSource = isIOS
        ? "ios_plugin_unavailable"
        : "android_plugin_unavailable"
      emit()
    }
  }

  function start(): void {
    if (running) {
      emit()
      return
    }
    running = true
    const myGen = ++generation
    pageHidden = false
    pageFrozen = false

    if (isDesktopMode()) {
      startDesktop(myGen)
    } else if (resolveIOS()) {
      startNative(myGen, true)
    } else if (resolveAndroid()) {
      startNative(myGen, false)
    } else {
      attachDocumentListeners()
      emit()
    }

    if (heartbeatMs > 0) {
      heartbeatTimer = setInterval(() => {
        emit()
      }, heartbeatMs)
    }
  }

  function stop(): void {
    if (!running) return
    running = false
    generation += 1
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
    const pendingCleanups = cleanups
    cleanups = []
    for (const fn of pendingCleanups) {
      try {
        fn()
      } catch {
        // Best-effort cleanup
      }
    }
  }

  function reportNow(): void {
    emit()
  }

  return {
    start,
    stop,
    reportNow,
    current,
  }
}

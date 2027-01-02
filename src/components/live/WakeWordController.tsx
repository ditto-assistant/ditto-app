import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { useAuth } from "@/hooks/useAuth"
import { listAccountSessions } from "@/lib/firebase"
import { isSimulator } from "@/simulator/useSimulatorGate"
import { canCompileWebAssembly } from "@/lib/wakeWord/support"
import {
  adoptWakeWordPreference,
  setWakeWordScore,
  setWakeWordStatus,
  wakeWordPreference,
} from "@/lib/wakeWord/preferences"
import type { WakeWordSensitivity } from "@/lib/wakeWord/detector"
import type { WakeWordEngine } from "@/lib/wakeWord/runtime"

/** Grace period after a call ends so its tail audio cannot re-trigger. */
const RESUME_AFTER_CALL_MS = 1500

/**
 * Listens for "Hey Ditto" while the wake word is enabled and no Live session
 * is running, then starts Live mode. The microphone is released before the
 * call starts and re-opened after it ends. Ditto Desktop keeps listening with
 * the window in the background; browsers and mobile web views pause while the
 * page is hidden (a call started from a hidden tab cannot play audio). It
 * listens only for the signed-in account that turned it on.
 */
export function WakeWordController() {
  const live = useLiveMode()
  const auth = useAuth()
  // A memo, so republishing the same user does not restart the microphone.
  const uid = createMemo(() => auth.user()?.uid)
  const keepsListeningHidden = !!window.dittoDesktop
  const [visible, setVisible] = createSignal(
    document.visibilityState === "visible"
  )
  // Bumped to re-evaluate after a timer or a failed call start.
  const [tick, setTick] = createSignal(0)
  const recheck = () => setTick((n) => n + 1)
  // Plain timestamp, not a signal: Solid defers writes, and a deferred
  // "cooling down" flag let the mic reopen for a tick after every call.
  let resumeAt = 0
  const onVisibility = () => setVisible(document.visibilityState === "visible")
  document.addEventListener("visibilitychange", onVisibility)

  // Plain mutable holder: the engine is imperative state, not UI state.
  const run: { engine: WakeWordEngine | null; generation: number } = {
    engine: null,
    generation: 0,
  }
  let resumeTimer: ReturnType<typeof setTimeout> | undefined

  const release = () => {
    run.generation++
    const current = run.engine
    run.engine = null
    setWakeWordScore(0)
    void current?.stop()
  }

  const start = async (sensitivity: WakeWordSensitivity) => {
    const mine = ++run.generation
    setWakeWordStatus({ kind: "starting" })
    try {
      const { startWakeWordEngine } = await import("@/lib/wakeWord/runtime")
      const started = await startWakeWordEngine({
        sensitivity,
        onScore: (p) => setWakeWordScore(p),
        onInterrupted: () => {
          if (mine !== run.generation) return
          release()
          setWakeWordStatus({ kind: "error", reason: "failed" })
        },
        onWake: () => {
          if (mine !== run.generation) return
          release()
          setWakeWordStatus({ kind: "paused", reason: "live" })
          // If the call never starts (consent declined, mic busy), listen again.
          void live
            .startLiveMode()
            .catch(() => {})
            .finally(() => {
              if (!live.isActive()) recheck()
            })
        },
      })
      if (mine !== run.generation) {
        void started.stop()
        return
      }
      run.engine = started
      setWakeWordStatus({ kind: "listening" })
    } catch (error) {
      if (mine !== run.generation) return
      const name = error instanceof DOMException ? error.name : ""
      console.warn("[WakeWord] could not start", error)
      const wasmBlocked = !(await canCompileWebAssembly())
      if (mine !== run.generation) return
      setWakeWordStatus({
        kind: "error",
        reason:
          name === "NotAllowedError" || name === "SecurityError"
            ? "permission"
            : wasmBlocked && window.dittoDesktop
              ? "update-desktop"
              : wasmBlocked || typeof AudioWorkletNode === "undefined"
                ? "unsupported"
                : "failed",
      })
    }
  }

  createEffect(uid, (uid) => {
    if (uid && listAccountSessions().length <= 1) adoptWakeWordPreference(uid)
  })

  createEffect(
    () => {
      const pref = wakeWordPreference(uid())
      return {
        enabled: pref.enabled && !isSimulator,
        sensitivity: pref.sensitivity,
        active: live.isActive(),
        visible: visible() || keepsListeningHidden,
        tick: tick(),
      }
    },
    (want, previous) => {
      release()
      clearTimeout(resumeTimer)
      if (previous?.active && !want.active) {
        resumeAt = Date.now() + RESUME_AFTER_CALL_MS
      }
      if (!want.enabled) {
        setWakeWordStatus({ kind: "off" })
        return
      }
      if (want.active) {
        setWakeWordStatus({ kind: "paused", reason: "live" })
        return
      }
      const wait = resumeAt - Date.now()
      if (wait > 0) {
        setWakeWordStatus({ kind: "paused", reason: "live" })
        resumeTimer = setTimeout(recheck, wait)
        return
      }
      if (!want.visible) {
        setWakeWordStatus({ kind: "paused", reason: "hidden" })
        return
      }
      void start(want.sensitivity)
    }
  )

  onCleanup(() => {
    document.removeEventListener("visibilitychange", onVisibility)
    clearTimeout(resumeTimer)
    release()
    setWakeWordStatus({ kind: "off" })
  })

  return null
}

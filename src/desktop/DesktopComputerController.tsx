import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onSettled,
  untrack,
} from "solid-js"
import {
  useLiveAgentLabel,
  useLiveOrbStatus,
  useLiveSessionCaption,
  useReturnToLiveCall,
} from "@/components/live/LiveModeDock"
import { resolvePixelLookForThread } from "@/components/live/livePixelLook"
import { liveMoodForState } from "@/components/chat/pixelEngine"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { activeChatEmote, defaultMotionForMood } from "@/lib/chatEmote"
import { isDelegatedApproval } from "@/lib/liveDelegatedApproval"
import type { DesktopLiveMirrorSnapshot } from "@/types/desktop"
import {
  computerLiveBridge,
  computerLiveValue,
  onComputerLiveEvent,
} from "./desktopComputerLive"
import { answerDesktopLiveTokens } from "./desktopLive"
import { connectDesktopLiveActions } from "./desktopLiveActions"
import {
  desktopOverlayOpen,
  followComputerEnabled,
  followLiveActive,
  setComputerLiveAvailable,
  setDesktopComputerEnabled,
  setDesktopLiveActive,
  setDesktopOverlayOpen,
} from "./liveLauncherState"

/** The per-user backend flag behind Desktop Computer Use in Live Mode. */
export const DESKTOP_LIVE_FLAG = "desktop_live_mode"

const EMOTE_HOLD_MS = 7500
const LEVEL_PUSH_INTERVAL_MS = 66
const OVERLAY_OPEN_RETRY_DELAYS_MS = [500, 1500, 3000] as const

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 0
  return Math.round(Math.max(0, Math.min(1, level)) * 100) / 100
}

function approvalSummaryText(args: Record<string, unknown>): string | null {
  for (const key of ["summary", "description", "title", "message", "text"]) {
    const value = args[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return null
}

// Unified Live Mode bridge for Ditto Desktop.
// Renders nothing. Coordinates:
// 1. Account sign-in state (enables global Cmd+Shift+L for all signed-in users).
// 2. Feature flag + native Computer Use consent tracking (`desktop_live_mode`).
// 3. The floating, always-on-top Ditto Pixel avatar window mirrored from the
//    single LiveModeContext session (moods, shapes, agent palette, live level,
//    timer, captions, approvals, and controls).
export default function DesktopComputerController() {
  const maybeDesktop = computerLiveBridge()
  if (!maybeDesktop) return null
  const desktop = maybeDesktop

  const t = useT()
  const auth = useAuth()
  const live = useLiveMode()
  const flag = useFeature(DESKTOP_LIVE_FLAG)
  const { sessions, sidebarAgents } = useThreads()
  const activeKgID = useActiveGraphKgID()
  const agentLabel = useLiveAgentLabel()
  const caption = useLiveSessionCaption()
  const returnToCall = useReturnToLiveCall()

  const statusText = useLiveOrbStatus(
    () => live.state(),
    () => live.desktopActing()
  )

  const overlayWanted = createMemo(
    () => !!auth.user() && live.isActive() && live.mode() === "live"
  )

  // Mirror the called agent's exact Pixel silhouette and colour palette.
  const callPixelLook = createMemo(() => {
    const thread = live.callThreadId() ?? null
    const kg = live.callGraph()?.kgID ?? activeKgID()
    return resolvePixelLookForThread(thread, sessions(), sidebarAgents(), kg)
  })

  // Track fresh in-call server emotes for 7.5s, matching PixelCompanion.
  const callEmote = createMemo(() =>
    activeChatEmote(live.callGraph()?.kgID ?? "", live.callThreadId() ?? "main")
  )
  const [emoteHoldExpired, setEmoteHoldExpired] = createSignal(false)
  let emoteHoldTimer: ReturnType<typeof setTimeout> | undefined
  createEffect(
    () => [callEmote()?.seq ?? 0, callEmote()?.phase] as const,
    ([seq, phase]) => {
      if (emoteHoldTimer !== undefined) {
        clearTimeout(emoteHoldTimer)
        emoteHoldTimer = undefined
      }
      if (!seq || phase === "draft") {
        setEmoteHoldExpired(false)
        return
      }
      setEmoteHoldExpired(false)
      emoteHoldTimer = setTimeout(
        () => setEmoteHoldExpired(true),
        EMOTE_HOLD_MS
      )
    }
  )
  onCleanup(() => {
    if (emoteHoldTimer !== undefined) clearTimeout(emoteHoldTimer)
  })

  const effectiveMood = createMemo(() => {
    if (live.desktopActing()) return "determined"
    const emote = callEmote()
    const startedAt = live.callStartedAt() ?? 0
    if (
      emote &&
      emote.phase !== "draft" &&
      emote.at >= startedAt &&
      !emoteHoldExpired()
    ) {
      return emote.mood
    }
    return liveMoodForState(live.state())
  })

  const effectiveMotion = createMemo(() => {
    const mood = effectiveMood()
    const emote = callEmote()
    if (emote && emote.mood === mood && emote.phase !== "draft") {
      return emote.motion ?? defaultMotionForMood(mood)
    }
    return defaultMotionForMood(mood)
  })

  const currentLevel = (): number => {
    const state = live.state()
    if (live.isMuted() && state !== "speaking") return 0
    return clampLevel(
      state === "speaking" ? live.speechAmplitude() : live.amplitude()
    )
  }

  const baseSnapshot = createMemo<DesktopLiveMirrorSnapshot>(() => {
    const acting = live.desktopActing()
    const state = acting ? "acting" : live.state()
    const look = callPixelLook()
    const approval = live.pendingApproval()
    return {
      state,
      mood: effectiveMood(),
      motion: effectiveMotion(),
      emoteSeq: callEmote()?.seq ?? 0,
      level: 0,
      muted: live.isMuted(),
      status: statusText(),
      caption: caption(),
      agent: agentLabel(),
      shape: look.shape,
      tint: look.tint,
      rimColor: look.rimColor,
      coreColor: look.coreColor,
      headColor: look.headColor,
      startedAt: live.callStartedAt(),
      cameraOn: live.cameraOn(),
      cameraVisible: false,
      cameraAvailable: live.cameraAvailable(),
      computerUseAvailable: live.desktopAvailable(),
      computerUseEnabled: live.desktopComputerEnabled(),
      computerUseActive: live.desktopComputerActive(),
      pendingApproval: approval
        ? {
            id: approval.id,
            title: isDelegatedApproval(approval)
              ? t(msg("Confirm action"))
              : t(msg("Approve {{name}}"), { name: approval.name }),
            summary: approvalSummaryText(approval.args),
            delegated: approval.delegated,
          }
        : null,
    }
  })

  let lastSentLevel = -1
  function pushMirrorSnapshot(
    snapshot: DesktopLiveMirrorSnapshot = baseSnapshot(),
    level: number = currentLevel()
  ): void {
    lastSentLevel = level
    void desktop.overlayUpdate?.({ ...snapshot, level })
  }

  // 1. Report who is signed in, for global Cmd+Shift+L and so that Computer Use
  //    comes back on for the account that enabled it.
  createEffect(
    () => auth.user()?.uid,
    (uid) => {
      void desktop.setSignedIn?.(!!uid, uid)
      if (!uid) {
        setDesktopOverlayOpen(false)
        void desktop.overlayClose?.()
      }
    }
  )

  // 2. Report `desktop_live_mode` flag for Computer Use gating.
  createEffect(
    () => !!auth.user() && flag(),
    (available) => {
      setComputerLiveAvailable(available)
      void desktop.setAvailable(available)
    }
  )

  // 3. Keep legacy token/action shims wired for compatibility.
  createEffect(auth.user, (user) => answerDesktopLiveTokens(user, desktop))
  onCleanup(connectDesktopLiveActions(desktop))

  // 4. Open/close the floating Pixel avatar window in lockstep with Live Mode.
  //    Retries boundedly if overlayOpen fails transiently while the call stays active.
  let openSeq = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  const clearRetryTimer = () => {
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer)
      retryTimer = undefined
    }
  }
  onCleanup(clearRetryTimer)

  createEffect(overlayWanted, (wanted) => {
    const seq = ++openSeq
    clearRetryTimer()
    if (!wanted) {
      setDesktopOverlayOpen(false)
      void desktop.overlayClose?.()
      return
    }
    if (!desktop.overlayOpen) return

    const attemptOpen = (attempt: number) => {
      if (seq !== openSeq || !untrack(overlayWanted)) return
      const scheduleRetry = () => {
        if (seq !== openSeq || !untrack(overlayWanted)) return
        const delay =
          OVERLAY_OPEN_RETRY_DELAYS_MS[attempt] ??
          OVERLAY_OPEN_RETRY_DELAYS_MS[OVERLAY_OPEN_RETRY_DELAYS_MS.length - 1]!
        retryTimer = setTimeout(() => {
          retryTimer = undefined
          attemptOpen(attempt + 1)
        }, delay)
      }
      void desktop.overlayOpen!().then(
        (res) => {
          const stillWanted = untrack(overlayWanted)
          if (seq !== openSeq || !stillWanted) {
            if (computerLiveValue(res) === true && !stillWanted) {
              void desktop.overlayClose?.()
            }
            return
          }
          if (computerLiveValue(res) === true) {
            setDesktopOverlayOpen(true)
            pushMirrorSnapshot(untrack(baseSnapshot), untrack(currentLevel))
          } else {
            scheduleRetry()
          }
        },
        () => {
          scheduleRetry()
        }
      )
    }
    attemptOpen(0)
    return () => clearRetryTimer()
  })

  // 5. Push reactive Pixel state/emotion/controls to the floating window.
  createEffect(
    () => ({
      open: desktopOverlayOpen(),
      wanted: overlayWanted(),
      snapshot: baseSnapshot(),
    }),
    ({ open, wanted, snapshot }) => {
      if (!open || !wanted) return
      pushMirrorSnapshot(snapshot, untrack(currentLevel))
    }
  )

  // 6. Throttled 15Hz audio-level mirror while listening or speaking.
  createEffect(
    () => ({
      open: desktopOverlayOpen(),
      wanted: overlayWanted(),
      activeAudio: live.state() === "listening" || live.state() === "speaking",
    }),
    ({ open, wanted, activeAudio }) => {
      if (!open || !wanted || !activeAudio) return
      const timer = setInterval(() => {
        const level = untrack(currentLevel)
        if (Math.abs(level - lastSentLevel) >= 0.04) {
          pushMirrorSnapshot(untrack(baseSnapshot), level)
        }
      }, LEVEL_PUSH_INTERVAL_MS)
      return () => clearInterval(timer)
    }
  )

  // 7. Subscribe to native events (global shortcut, lock/suspend, overlay buttons).
  onSettled(() => {
    const stopFollowingLive = followLiveActive(desktop, setDesktopLiveActive)
    const stopFollowingComputer = followComputerEnabled(
      desktop,
      setDesktopComputerEnabled
    )
    const stopToggle = onComputerLiveEvent(
      desktop,
      "live-toggle-request",
      () => {
        if (!auth.user()) return
        if (live.isActive()) {
          live.stopLiveMode()
        } else {
          void live.startLiveMode()
        }
      }
    )
    const stopRequest = onComputerLiveEvent(
      desktop,
      "live-stop-request",
      () => {
        if (live.isActive()) live.stopLiveMode()
      }
    )
    const stopOverlayGone = onComputerLiveEvent(desktop, "overlay-gone", () => {
      setDesktopOverlayOpen(false)
    })
    const stopOverlayAction = onComputerLiveEvent(
      desktop,
      "overlay-action",
      ({ action, approvalId }) => {
        switch (action) {
          case "toggle-mute":
            live.toggleMute()
            break
          case "stop":
            live.stopLiveMode()
            break
          case "restart":
            void live.restartLiveMode()
            break
          case "toggle-computer-use":
            void live.toggleDesktopComputer()
            break
          case "toggle-camera":
            live.toggleCamera()
            break
          case "focus-app":
            void desktop.focusMainWindow?.()
            returnToCall()
            break
          case "approve": {
            const current = live.pendingApproval()
            if (!approvalId || current?.id !== approvalId) break
            live.respondToApproval(true)
            break
          }
          case "decline": {
            const current = live.pendingApproval()
            if (!approvalId || current?.id !== approvalId) break
            live.respondToApproval(false)
            break
          }
        }
      }
    )

    return () => {
      stopFollowingLive()
      stopFollowingComputer()
      stopToggle()
      stopRequest()
      stopOverlayGone()
      stopOverlayAction()
      setComputerLiveAvailable(false)
      setDesktopComputerEnabled(false)
      setDesktopOverlayOpen(false)
      void desktop.overlayClose?.()
    }
  })

  return null
}

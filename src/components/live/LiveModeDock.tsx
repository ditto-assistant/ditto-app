import { AudioLines, Mic, MicOff, PhoneOff, RotateCcw } from "lucide-solid"
import { createHotkey } from "@/lib/hotkeys"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import { LiveCameraPreview, LiveCameraToggle } from "@/components/VideoPreview"
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { chatHeaderTitle } from "@/components/shell/chatHeaderTitle"
import {
  type LiveModeState,
  useLiveMode,
  useOptionalLiveMode,
} from "@/contexts/LiveModeContext"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { computerLiveBridge } from "@/desktop/desktopComputerLive"
import {
  desktopLiveActive,
  desktopLiveRouted,
  toggleDesktopLive,
} from "@/desktop/liveLauncherState"
import { useAuth } from "@/hooks/useAuth"
import {
  mainSurface,
  requestThread,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import {
  keyboardShortcut,
  registerableKeyboardShortcut,
  shortcutAriaKeyShortcuts,
  shortcutDisplayParts,
} from "@/lib/keyboardShortcuts"
import {
  hasComposerLiveEntry,
  liveDockLift,
  liveDockObstacles,
  registerComposerLiveEntry,
} from "@/lib/liveDockObstacles"
import { pixelLiveHostMounted } from "@/lib/pixelLiveHost"
import { cn } from "@/lib/utils"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import "./liveDock.css"
import type { JSX } from "@solidjs/web"

/** Distance from the viewport edge, before safe-area insets. */
const DOCK_INSET = 16

export type LiveOrbState = LiveModeState

export interface LiveOrbViewProps {
  state: LiveOrbState
  /** 0..1 audio level driving the aura. */
  level: number
  muted: boolean
  /** Short status ("Listening…"), announced politely. */
  status: string
  /** Live caption or last action, shown under the status. Not announced. */
  caption: string | null
  /** The agent or chat live mode is talking to. */
  agent: string | null
  /** Elapsed call time ("1:05"), or null before the call has a start. */
  elapsed?: string | null
  onToggleMute: () => void
  onReturnToCall?: () => void
  cameraToggle?: JSX.Element
  onEnd: () => void
  onRestart: () => void
}

/** The floating live session: an aura orb with its caption and controls. */
export function LiveOrbView(props: LiveOrbViewProps): JSX.Element {
  const t = useT()
  const lost = () => props.state === "resume_unavailable"
  return (
    <div class="live-dock-orb" data-testid="live-orb" data-state={props.state}>
      <div class="live-dock-caption" data-testid="live-orb-caption">
        {/* Status, agent and caption are separate elements; the visually
          hidden separators keep them from running together when read. */}
        <p class="live-dock-status">
          <span
            class="live-dock-state"
            data-testid="live-orb-status"
            role="status"
            aria-live="polite"
          >
            {props.status}
          </span>
          <Show when={props.agent}>
            {(agent) => (
              <>
                <span class="sr-only"> </span>
                <Show
                  when={props.onReturnToCall}
                  fallback={
                    <span class="live-dock-agent" data-testid="live-orb-agent">
                      {t(msg("with {{agent}}"), { agent: agent() })}
                    </span>
                  }
                >
                  <button
                    type="button"
                    class="live-dock-agent underline underline-offset-2"
                    data-testid="live-orb-agent"
                    aria-label={t(msg("Back to chat with {{agent}}"), {
                      agent: agent(),
                    })}
                    onClick={() => props.onReturnToCall?.()}
                  >
                    {t(msg("with {{agent}}"), { agent: agent() })}
                  </button>
                </Show>
              </>
            )}
          </Show>
          <Show when={props.elapsed}>
            {(elapsed) => (
              <>
                <span class="sr-only"> </span>
                {/* Readable, but outside the live status region, so the
                  once-a-second tick is never announced. */}
                <span class="live-dock-timer" data-testid="live-orb-timer">
                  {elapsed()}
                </span>
              </>
            )}
          </Show>
        </p>
        <Show when={props.caption}>
          {(caption) => (
            <p class="live-dock-caption-text">
              <span class="sr-only">{": "}</span>
              <span data-testid="live-orb-caption-text">{caption()}</span>
            </p>
          )}
        </Show>
      </div>
      <div
        class="live-dock-capsule"
        role="group"
        aria-label={t(msg("Live mode"))}
      >
        <div
          class="live-orb"
          aria-hidden="true"
          data-state={props.state}
          data-muted={props.muted ? "" : undefined}
          style={{ "--live-level": String(clampLevel(props.level)) }}
        >
          <span class="live-orb-halo" aria-hidden="true" />
          <span class="live-orb-core" aria-hidden="true">
            <span class="live-orb-swirl" />
            <span class="live-orb-shimmer" />
            <span class="live-orb-sheen" />
          </span>
          <span class="live-orb-ring" aria-hidden="true" />
        </div>
        {props.cameraToggle}
        <Show
          when={!lost()}
          fallback={
            <button
              type="button"
              class="live-dock-control"
              onClick={props.onRestart}
              aria-label={t(msg("Start new call"))}
            >
              <RotateCcw class="h-5 w-5" aria-hidden="true" />
            </button>
          }
        >
          <button
            type="button"
            class="live-dock-control"
            data-active={props.muted ? "" : undefined}
            onClick={props.onToggleMute}
            aria-pressed={props.muted ? "true" : "false"}
            aria-label={
              props.muted
                ? t(msg("Unmute microphone"))
                : t(msg("Mute microphone"))
            }
          >
            <Show
              when={props.muted}
              fallback={<Mic class="h-5 w-5" aria-hidden="true" />}
            >
              <MicOff class="h-5 w-5" aria-hidden="true" />
            </Show>
          </button>
        </Show>
        <button
          type="button"
          class="live-dock-control live-dock-end"
          onClick={props.onEnd}
          aria-label={t(msg("End live mode"))}
        >
          <PhoneOff class="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

/** Main surfaces whose chat composer carries the live button. */
const COMPOSER_SURFACES: ReadonlySet<string> = new Set([
  "chat",
  "new-chat",
  "temporary",
])

/**
 * The live-mode entry point: a waveform button. It sits in the composer just
 * left of Send (the ChatGPT convention), or in the header on surfaces with no
 * composer. If shown during a web call, it returns to the call’s chat.
 */
export function LiveModeButton(props: {
  placement: "composer" | "header"
  class?: string
  /** Why live mode cannot start right now; shown in place of the tooltip. */
  disabledReason?: string
}): JSX.Element {
  const t = useT()
  const live = useLiveMode()
  const returnToCall = useReturnToLiveCall()
  const { gate, isSimulator } = useSimulatorGate()
  // Live is one of setup's tools (DITTO-2775): it waits for that stage, so
  // nothing it can open takes the person out of the setup chat (DITTO-2778).
  const chrome = useShellChrome()
  if (props.placement === "composer") {
    registerComposerLiveEntry(() => COMPOSER_SURFACES.has(mainSurface()))
  }
  const binding = () => keyboardShortcut("toggle-live-mode")
  // Any session counts, meeting included: the launcher cannot start a second
  // one, so it must not offer to.
  // On Ditto Desktop with `desktop_live_mode` the button drives the native
  // aura (src/desktop/liveLauncherState.ts) and pressing it again ends Live.
  const running = () =>
    desktopLiveRouted() ? desktopLiveActive() : live.isActive()
  // aria-disabled rather than disabled, so the tooltip can still say why.
  const blocked = () => !running() && !!props.disabledReason
  const activate = () => {
    if (desktopLiveRouted()) {
      if (!blocked()) void toggleDesktopLive(computerLiveBridge())
      return
    }
    if (running()) {
      if (live.mode() !== "live") return
      // Pressed from another agent's composer, it still means "the call".
      returnToCall()
      return
    }
    if (blocked() || live.isActive()) return
    if (isSimulator) return gate()
    void live.startLiveMode()
  }
  return (
    <Show
      when={
        (chrome.shows("tools") || running()) &&
        (desktopLiveRouted() || !live.isActive() || live.mode() === "live")
      }
    >
      <Tooltip placement={props.placement === "header" ? "bottom" : "top"}>
        <TooltipTrigger
          type="button"
          class={cn("live-mode-button", props.class)}
          data-testid="live-mode-launcher"
          data-placement={props.placement}
          data-active={running() ? "true" : undefined}
          aria-pressed={running() ? "true" : "false"}
          aria-disabled={blocked() ? "true" : undefined}
          onClick={activate}
          aria-label={
            running()
              ? desktopLiveRouted()
                ? t(msg("Stop live mode"))
                : t(msg("Back to chat"))
              : t(msg("Start live mode"))
          }
          aria-keyshortcuts={shortcutAriaKeyShortcuts(binding())}
        >
          <AudioLines class="brand-icon" aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent>
          <span class="inline-flex items-center gap-2">
            {blocked()
              ? props.disabledReason
              : t(msg("Talk to Ditto by voice"))}
            <kbd class="live-dock-kbd" data-testid="live-mode-shortcut-hint">
              {shortcutDisplayParts(binding()).join(" ")}
            </kbd>
          </span>
        </TooltipContent>
      </Tooltip>
    </Show>
  )
}

/** The header's live button, shown only where no composer carries one. */
export function LiveModeHeaderButton(props: { class?: string }): JSX.Element {
  const auth = useAuth()
  const live = useOptionalLiveMode()
  return (
    <Show
      when={live && auth.user() && !hasComposerLiveEntry() && !live.isActive()}
    >
      <LiveModeButton placement="header" class={props.class} />
    </Show>
  )
}

/**
 * The agent or chat live mode is talking to. During a call this is the agent
 * the call was started with, not the thread on screen: like a phone call, the
 * user can open and text other agents while it continues (DITTO-1898). Read
 * from the sidebar cache, which never suspends. The last resolved name is kept
 * for the call, so a thread that drops out of the cached page (another graph,
 * a refetch) still reads "with <agent>" rather than a generic title.
 */
export function useLiveAgentLabel(): () => string | null {
  const live = useOptionalLiveMode()
  const { activeThreadId, sessions, sidebarAgents } = useThreads()
  const kgID = useActiveGraphKgID()
  let retained: { thread: string | null; label: string } | null = null
  return createMemo(() => {
    const callThread = live?.callThreadId?.()
    const inCall = !!live?.isActive() && callThread !== undefined
    if (!inCall) retained = null
    const thread = inCall ? callThread : activeThreadId()
    const graph = kgID()
    if (graph === undefined) {
      return inCall && retained?.thread === thread ? retained.label : null
    }
    const label = chatHeaderTitle(thread, sessions(), sidebarAgents(), graph)
    if (!inCall) return label
    const isMain = thread === null || thread === "main"
    const session = isMain
      ? undefined
      : sessions().find((entry) => entry.id === thread)
    // "Chat" is chatHeaderTitle's fallback for a missing session or an empty
    // title; a session really titled "Chat" is a resolved name.
    const unresolved =
      !isMain && (!session || (label === "Chat" && !session.title?.trim()))
    // Keep the name already resolved for this call when the thread drops out
    // of the cached page or only resolves to the generic fallback for now.
    if (unresolved && retained?.thread === thread) {
      return retained.label
    }
    retained = { thread, label }
    return label
  })
}

/** Elapsed call time as m:ss (or h:mm:ss), ticking once a second. */
export function useLiveCallElapsed(): () => string | null {
  const live = useOptionalLiveMode()
  const [now, setNow] = createSignal(Date.now())
  createEffect(
    () => live?.callStartedAt?.() ?? null,
    (startedAt) => {
      if (startedAt === null) return
      setNow(Date.now())
      const timer = setInterval(() => setNow(Date.now()), 1000)
      return () => clearInterval(timer)
    }
  )
  return () => {
    const startedAt = live?.callStartedAt?.() ?? null
    if (startedAt === null) return null
    return formatCallElapsed(now() - startedAt)
  }
}

export function formatCallElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, "0")
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`
}

/**
 * Return to the called agent’s chat after switching threads or graphs
 * mid-call (DITTO-1898).
 */
export function useReturnToLiveCall(): () => void {
  const live = useLiveMode()
  const { activeThreadId, setActiveThreadId } = useThreads()
  const kgID = useActiveGraphKgID()
  return () => {
    const callThread = live.callThreadId?.()
    if (!live.isActive() || callThread === undefined) return
    const graph = live.callGraph?.()
    const startedAt = live.callStartedAt?.()
    // The same call is still on the line: not ended, and not replaced by a
    // new call to another agent while a leave guard was asking.
    const sameCall = () =>
      live.isActive() &&
      live.callThreadId?.() === callThread &&
      live.callStartedAt?.() === startedAt
    // One navigation: a dirty editor's leave guard defers it as a whole, so
    // the graph switch and the thread request (each of which would otherwise
    // defer separately, the second replacing the first) land together.
    runAfterSurfaceLeave(() => {
      if (!sameCall()) return
      if (graph?.kgID !== undefined && graph.kgID !== kgID()) {
        // The call's thread id only means something in its own graph: switch
        // back to that graph, and let the graph-scoped request open the thread
        // once that scope is active (ChatFeed consumes it).
        setActiveGraphAlias(graph.alias)
        requestThread({ graphId: graph.kgID, sessionId: callThread ?? "main" })
      } else {
        setMainSurface("chat")
        if (activeThreadId() !== callThread) setActiveThreadId(callThread)
      }
    })
  }
}

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 0
  return Math.round(Math.max(0, Math.min(1, level)) * 100) / 100
}

/** The orb's visible status line for each session state. */
export function useLiveOrbStatus(state: () => LiveOrbState): () => string {
  const t = useT()
  return () => {
    switch (state()) {
      case "connecting":
        return t(msg("Connecting..."))
      case "reconnecting":
        return t(msg("Reconnecting..."))
      case "listening":
        return t(msg("Listening..."))
      case "speaking":
        return t(msg("Speaking..."))
      case "tool_calling":
        return t(msg("Thinking..."))
      case "resume_unavailable":
        return t(msg("Connection lost"))
      default:
        return t(msg("Live mode"))
    }
  }
}

/** Vite env values are strings, so "false" must not read as on. */
export function simulatorDevtoolsEnabled(): boolean {
  return import.meta.env.VITE_SIMULATOR_DEVTOOLS === "true"
}

/** A dock preview the simulator devtools can mount without a voice socket,
 * so layout probes can measure the orb. Never reachable in production. */
export interface LiveDockPreview {
  state: LiveOrbState
  level?: number
  muted?: boolean
  caption?: string | null
  agent?: string | null
}

const [dockPreview, setDockPreview] = createSignal<LiveDockPreview | null>(null)

declare global {
  interface Window {
    __dittoLiveDockPreview?: (preview: LiveDockPreview | null) => void
  }
}

/**
 * Where a running live session’s controls are shown:
 *
 * - `"pixel"`: beside Pixel above the chat composer (PixelLiveControls). This
 *   is the primary home: the call's controls are part of the animated
 *   companion instead of a separate overlay floating on top of it.
 * - `"orb"`: the floating orb dock, kept only as a fallback for surfaces with
 *   no Pixel on screen (agents home, settings, code chrome), so a call is
 *   never left without mute and end controls.
 * - `"none"`: idle or meeting mode.
 *
 * Shared with the compact composer, which drops its own voice controls only
 * while one of those call control sets is visible
 * (DITTO-3042).
 */
export type LiveDockView = "none" | "orb" | "pixel"

export function useLiveDockView(): () => LiveDockView {
  const auth = useAuth()
  const live = useLiveMode()
  return createMemo<LiveDockView>(() => {
    // The simulator preview measures the orb itself, so it always floats.
    if (simulatorDevtoolsEnabled() && dockPreview()) return "orb"
    if (!auth.user() || !live.isActive()) return "none"
    if (live.mode() !== "live") return "none"
    return pixelLiveHostMounted() ? "pixel" : "orb"
  })
}

/** Call recovery and transcript warnings that are relevant on either surface. */
export function useLiveSessionNotice(): () => string | null {
  const t = useT()
  const live = useLiveMode()
  return createMemo(() => {
    if (live.recoveryNeedsUnmute()) {
      return t(msg("Connection recovered. Unmute to continue."))
    }
    if (live.recoveryNeedsInput()) {
      return t(
        msg("Connection recovered. Please tell me what you’d like to do next.")
      )
    }
    if (live.transcriptMayBeIncomplete()) {
      return t(
        msg(
          "Your call can continue, but some speech may be missing from the transcript."
        )
      )
    }
    if (live.callControlNotice()) {
      return t(
        msg("Call is still active. You can ask a new question or end the call.")
      )
    }
    return null
  })
}

function useLiveSessionCaption(): () => string | null {
  const t = useT()
  const live = useLiveMode()
  const notice = useLiveSessionNotice()
  return createMemo(() => {
    const message = live.actionCaption() || notice()
    if (message) return message
    const tool = live.activeToolCall()
    if (tool && !live.pendingApproval()) {
      return t(msg("Using {{name}}…"), { name: tool.name })
    }
    const lines = live.transcripts()
    const last = lines[lines.length - 1]
    return last?.text.trim() || null
  })
}

/**
 * Owns the global live shortcut and floats the call controls where the
 * composer’s Pixel controls are unavailable. The dock lifts above registered
 * composers to keep Send reachable.
 */
export function LiveModeDock(): JSX.Element {
  const auth = useAuth()
  const live = useLiveMode()
  const chrome = useShellChrome()
  const { gate, isSimulator } = useSimulatorGate()

  if (simulatorDevtoolsEnabled() && typeof window !== "undefined") {
    window.__dittoLiveDockPreview = setDockPreview
    onCleanup(() => {
      if (window.__dittoLiveDockPreview === setDockPreview) {
        delete window.__dittoLiveDockPreview
      }
      setDockPreview(null)
    })
  }

  const preview = () => (simulatorDevtoolsEnabled() ? dockPreview() : null)

  const state = createMemo<LiveOrbState>(() => preview()?.state ?? live.state())
  const muted = () => preview()?.muted ?? live.isMuted()
  const level = () => {
    const p = preview()
    if (p) return p.level ?? 0
    if (muted() && state() !== "speaking") return 0
    return state() === "speaking" ? live.speechAmplitude() : live.amplitude()
  }
  const status = useLiveOrbStatus(state)

  const sessionCaption = useLiveSessionCaption()
  const caption = createMemo<string | null>(() => {
    const p = preview()
    if (p) return p.caption ?? null
    return sessionCaption()
  })

  // Idle, the entry point lives in the composer or header (LiveModeButton).
  // A running session's controls live beside Pixel; the dock only
  // floats the orb on surfaces with no Pixel on screen (useLiveDockView).
  const view = useLiveDockView()

  const agent = useLiveAgentLabel()
  const elapsed = useLiveCallElapsed()
  const returnToCall = useReturnToLiveCall()

  const start = () => {
    if (isSimulator) return gate()
    void live.startLiveMode()
  }

  // Start or end live mode from anywhere, including while typing.
  createHotkey(
    () => registerableKeyboardShortcut("toggle-live-mode"),
    () => {
      // A dock preview stands in for the session; like the orb's controls,
      // the hotkey must not start or end the real one underneath it.
      if (!auth.user() || preview()) return
      if (live.isActive()) {
        live.stopLiveMode()
        return
      }
      // Not until setup reveals its tools (see LiveModeButton). A running
      // Ditto Desktop session can still be ended, as the button ends it.
      if (!chrome.shows("tools")) {
        if (desktopLiveRouted() && desktopLiveActive())
          void toggleDesktopLive(computerLiveBridge())
        return
      }
      start()
    },
    { ignoreInputs: false }
  )

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let dockRef: HTMLDivElement | undefined
  const [lift, setLift] = createSignal(0)

  const measure = () => {
    if (!dockRef || typeof window === "undefined") return
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    const dock = dockRef.getBoundingClientRect()
    if (dock.width === 0) {
      setLift(0)
      return
    }
    const rects = Array.from(liveDockObstacles(), (el) =>
      el.isConnected ? el.getBoundingClientRect() : null
    ).filter((rect): rect is DOMRect => rect !== null)
    setLift(
      liveDockLift(
        rects,
        viewport,
        dock.left - 8,
        dock.height + DOCK_INSET * 2,
        dock.height
      )
    )
  }

  let frame = 0
  const scheduleMeasure = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      measure()
    })
  }

  createEffect(
    () => ({ els: liveDockObstacles(), view: view() }),
    ({ els }) => {
      if (!dockRef || typeof ResizeObserver === "undefined") return
      const observer = new ResizeObserver(scheduleMeasure)
      observer.observe(dockRef)
      for (const el of els) observer.observe(el)
      scheduleMeasure()
      return () => observer.disconnect()
    }
  )

  if (typeof window !== "undefined") {
    window.addEventListener("resize", scheduleMeasure)
    window.visualViewport?.addEventListener("resize", scheduleMeasure)
    onCleanup(() => {
      window.removeEventListener("resize", scheduleMeasure)
      window.visualViewport?.removeEventListener("resize", scheduleMeasure)
      if (frame) cancelAnimationFrame(frame)
    })
  }

  return (
    <div
      ref={dockRef}
      class={cn("live-dock", view() !== "orb" && "live-dock-hidden")}
      data-testid="live-dock"
      data-view={view()}
      style={{ "--live-dock-lift": `${lift()}px` }}
    >
      <Show when={view() === "orb"}>
        <Show when={!preview()}>
          <LiveCameraPreview />
        </Show>
        <LiveOrbView
          state={state()}
          level={level()}
          muted={muted()}
          status={status()}
          caption={caption()}
          agent={preview() ? (preview()?.agent ?? null) : agent()}
          elapsed={preview() ? null : elapsed()}
          onToggleMute={() => {
            if (!preview()) live.toggleMute()
          }}
          onReturnToCall={preview() ? undefined : returnToCall}
          cameraToggle={
            <Show when={!preview()}>
              <LiveCameraToggle class="live-dock-control" />
            </Show>
          }
          onEnd={() => {
            if (preview()) return setDockPreview(null)
            live.stopLiveMode()
          }}
          onRestart={() => {
            if (!preview()) void live.restartLiveMode()
          }}
        />
      </Show>
    </div>
  )
}

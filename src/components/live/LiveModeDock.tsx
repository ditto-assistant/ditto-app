import {
  AudioLines,
  Maximize2,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
} from "lucide-solid"
import { createHotkey } from "@/lib/hotkeys"
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import type { LiveModeFaceState } from "@/components/LiveModeFace"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { chatHeaderTitle } from "@/components/shell/chatHeaderTitle"
import { useLiveMode, useOptionalLiveMode } from "@/contexts/LiveModeContext"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { computerLiveBridge } from "@/desktop/desktopComputerLive"
import {
  desktopLiveActive,
  desktopLiveRouted,
  toggleDesktopLive,
} from "@/desktop/liveLauncherState"
import { useAuth } from "@/hooks/useAuth"
import { mainSurface } from "@/hooks/useHomeScreen"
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
import { cn } from "@/lib/utils"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import "./liveDock.css"
import type { JSX } from "@solidjs/web"

/** Distance from the viewport edge, before safe-area insets. */
const DOCK_INSET = 16

export type LiveOrbState = LiveModeFaceState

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
  onToggleMute: () => void
  onExpand: () => void
  onEnd: () => void
  onRestart: () => void
}

/** The minimized live session: an aura orb with its caption and controls. */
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
                <span class="live-dock-agent" data-testid="live-orb-agent">
                  {t(msg("with {{agent}}"), { agent: agent() })}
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
        <button
          type="button"
          class="live-orb"
          data-state={props.state}
          data-muted={props.muted ? "" : undefined}
          style={{ "--live-level": String(clampLevel(props.level)) }}
          onClick={props.onExpand}
          aria-label={t(msg("Expand live mode"))}
        >
          <span class="live-orb-halo" aria-hidden="true" />
          <span class="live-orb-core" aria-hidden="true">
            <span class="live-orb-swirl" />
            <span class="live-orb-shimmer" />
            <span class="live-orb-sheen" />
          </span>
          <span class="live-orb-ring" aria-hidden="true" />
          <Maximize2 class="live-orb-expand-glyph" aria-hidden="true" />
        </button>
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
 * composer. While a live session runs it reads as pressed and opens the
 * expanded view.
 */
export function LiveModeButton(props: {
  placement: "composer" | "header"
  class?: string
  /** Why live mode cannot start right now; shown in place of the tooltip. */
  disabledReason?: string
}): JSX.Element {
  const t = useT()
  const live = useLiveMode()
  const { gate, isSimulator } = useSimulatorGate()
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
      live.setLiveView("expanded")
      return
    }
    if (blocked() || live.isActive()) return
    if (isSimulator) return gate()
    void live.startLiveMode()
  }
  return (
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
              : t(msg("Show live mode"))
            : t(msg("Start live mode"))
        }
        aria-keyshortcuts={shortcutAriaKeyShortcuts(binding())}
      >
        <AudioLines class="brand-icon" aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent>
        <span class="inline-flex items-center gap-2">
          {blocked() ? props.disabledReason : t(msg("Talk to Ditto by voice"))}
          <kbd class="live-dock-kbd" data-testid="live-mode-shortcut-hint">
            {shortcutDisplayParts(binding()).join(" ")}
          </kbd>
        </span>
      </TooltipContent>
    </Tooltip>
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

/** The agent or chat live mode is bound to: the active thread's title. Read
 * from the sidebar cache, which never suspends. */
export function useLiveAgentLabel(): () => string | null {
  const { activeThreadId, sessions, sidebarAgents } = useThreads()
  const kgID = useActiveGraphKgID()
  return createMemo(() => {
    if (kgID() === undefined) return null
    return chatHeaderTitle(
      activeThreadId(),
      sessions(),
      sidebarAgents(),
      kgID()
    )
  })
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
 * The always-present live-mode affordance, anchored bottom-right: a waveform
 * button while idle, the floating orb while a live session is minimized, and
 * nothing while the session is expanded to full screen or in meeting mode.
 * It lifts itself above any registered composer so the send button stays
 * reachable at every width.
 */
export function LiveModeDock(): JSX.Element {
  const t = useT()
  const auth = useAuth()
  const live = useLiveMode()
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

  const caption = createMemo<string | null>(() => {
    const p = preview()
    if (p) return p.caption ?? null
    const action = live.actionCaption()
    if (action) return action
    if (live.recoveryNeedsUnmute()) {
      return t(msg("Connection recovered. Unmute to continue."))
    }
    // The last transcript line is a reply the provider never finished; the
    // orb must not present it as the answer (DITTO-296).
    if (live.recoveryNeedsInput()) {
      return t(
        msg("Connection recovered. Please tell me what you’d like to do next.")
      )
    }
    const tool = live.activeToolCall()
    if (tool && !live.pendingApproval()) {
      return t(msg("Using {{name}}…"), { name: tool.name })
    }
    const lines = live.transcripts()
    const last = lines[lines.length - 1]
    return last?.text.trim() || null
  })

  // Idle, the entry point lives in the composer or header (LiveModeButton);
  // the dock only floats the orb of a running, minimized session.
  const view = createMemo<"none" | "orb">(() => {
    if (preview()) return "orb"
    if (!auth.user() || !live.isActive()) return "none"
    if (live.mode() !== "live") return "none"
    return live.liveView() === "orb" ? "orb" : "none"
  })

  const agent = useLiveAgentLabel()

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
      class={cn("live-dock", view() === "none" && "live-dock-hidden")}
      data-testid="live-dock"
      data-view={view()}
      style={{ "--live-dock-lift": `${lift()}px` }}
    >
      <Show when={view() === "orb"}>
        <LiveOrbView
          state={state()}
          level={level()}
          muted={muted()}
          status={status()}
          caption={caption()}
          agent={preview() ? (preview()?.agent ?? null) : agent()}
          onToggleMute={() => {
            if (!preview()) live.toggleMute()
          }}
          onExpand={() => {
            if (!preview()) live.setLiveView("expanded")
          }}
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

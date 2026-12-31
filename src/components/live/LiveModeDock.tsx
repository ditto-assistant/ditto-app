import {
  AudioLines,
  Mic,
  MicOff,
  Monitor,
  PhoneOff,
  RotateCcw,
} from "lucide-solid"
import { createHotkey } from "@/lib/hotkeys"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import { LiveCameraPreview, LiveCameraToggle } from "@/components/VideoPreview"
import { useShellChrome } from "@/components/onboarding/conversationalOnboardingState"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { chatHeaderTitle } from "@/components/shell/chatHeaderTitle"
import { PIXEL_PALETTES, type PixelShape } from "@/components/shell/PixelAvatar"
import {
  COMPANION_HEAD_SHAPES,
  computePixelRenderVals,
  liveMoodForState,
} from "@/components/chat/pixelEngine"
import "@/components/chat/PixelCompanion.css"
import {
  type LiveModeState,
  useLiveMode,
  useOptionalLiveMode,
} from "@/contexts/LiveModeContext"
import { desktopOverlayOpen } from "@/desktop/liveLauncherState"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { useAuth } from "@/hooks/useAuth"
import {
  mainSurface,
  requestThread,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import {
  activeChatEmote,
  type ChatEmoteMood,
  type ChatEmoteMotion,
  defaultMotionForMood,
} from "@/lib/chatEmote"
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
import { returnFocusAfterLiveEnd } from "@/lib/liveEndFocus"
import { pixelIsFlat } from "@/components/pixel3d/pixelState"
import PixelFigure from "@/components/pixel3d/PixelFigure"
import type { PixelSeat } from "@/components/pixel3d/studio"
import { pixelLiveHostMounted } from "@/lib/pixelLiveHost"
import { cn } from "@/lib/utils"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import { resolvePixelLookForThread } from "./livePixelLook"
import "./liveDock.css"
import type { JSX } from "@solidjs/web"

/** Distance from the viewport edge, before safe-area insets. */
const DOCK_INSET = 16

export type LiveOrbState = LiveModeState

export interface LiveOrbViewProps {
  state: LiveOrbState
  /** 0..1 audio level driving Pixel's voice halo. */
  level: number
  muted: boolean
  /** True while desktop Computer Use is executing an action. */
  acting?: boolean
  /** True while desktop Computer Use is actively sharing the screen. */
  computerUseActive?: boolean
  /** Optional explicit Pixel emotion override (e.g. from `chat.emote`). */
  mood?: ChatEmoteMood
  /** Optional physical micro-animation override for the current mood. */
  motion?: ChatEmoteMotion
  /** Monotonic emote sequence to trigger expression transitions. */
  emoteSeq?: number
  /** Agent's Pixel head shape and holographic colour palette. */
  shape?: PixelShape
  /** The agent's own colour, as in the agent list. */
  headColor?: string
  tint?: string
  rimColor?: string
  coreColor?: string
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
  computerUseToggle?: JSX.Element
  cameraToggle?: JSX.Element
  onEnd: () => void
  onRestart: () => void
}

/** Matches .live-orb-pixel-svg. */
const LIVE_PIXEL_WIDTH = 52

/** The floating live session: a floating Ditto Pixel avatar with its caption and controls. */
export function LiveOrbView(props: LiveOrbViewProps): JSX.Element {
  const t = useT()
  const uid = `live-px-${createUniqueId()}`
  const lost = () => props.state === "resume_unavailable"
  const effectiveState = () => (props.acting ? "acting" : props.state)
  const effectiveMood = createMemo<ChatEmoteMood>(
    () => props.mood ?? liveMoodForState(effectiveState())
  )
  const displayShape = (): PixelShape => props.shape ?? "round"
  const displayTint = () => props.tint ?? "#5CE1E6"
  const displayRim = () => props.rimColor ?? "#B9F6F8"
  const displayCore = () => props.coreColor ?? "#0B2236"

  let fxRef: HTMLDivElement | undefined
  let hostRef: HTMLDivElement | undefined
  let lieAnim: Animation | null = null
  let seat: PixelSeat | undefined
  let lastAnimatedKey = ""

  const reducedMotion = () =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

  createEffect(
    () => [effectiveMood(), props.emoteSeq ?? 0, props.motion ?? ""] as const,
    ([mood, seq, explicitMotion]) => {
      const key = `${mood}:${seq}`
      if (key === lastAnimatedKey) return
      lastAnimatedKey = key
      if (reducedMotion()) return
      if (typeof hostRef?.animate !== "function") return

      if (mood !== "flat" && mood !== "sleepy") {
        if (seat) seat.play("squash")
        else
          hostRef.animate(
            [
              { transform: "scale(0.9, 1.09)" },
              { transform: "scale(1.06, 0.95)", offset: 0.55 },
              { transform: "scale(1)" },
            ],
            { duration: 280, easing: "ease-out" }
          )
      }

      const motion: ChatEmoteMotion =
        explicitMotion || defaultMotionForMood(mood)

      // The 3D Pixel dozes on its feet instead of falling over.
      if (motion === "lie" && !seat) {
        if (!lieAnim && fxRef) {
          lieAnim = fxRef.animate(
            [
              { transform: "rotate(0deg)" },
              { transform: "rotate(-96deg)", offset: 0.7 },
              { transform: "rotate(-86deg)" },
            ],
            {
              duration: 620,
              easing: "cubic-bezier(0.5, 0, 0.75, 0.6)",
              fill: "forwards",
            }
          )
        }
        return
      }

      if (lieAnim && fxRef) {
        lieAnim.cancel()
        lieAnim = null
        fxRef.animate(
          [
            { transform: "rotate(-86deg)" },
            { transform: "rotate(6deg)", offset: 0.7 },
            { transform: "rotate(0deg)" },
          ],
          { duration: 380, easing: "ease-out" }
        )
      }

      if (seat) {
        seat.play(motion)
      } else if (motion === "hop" && fxRef) {
        fxRef.animate(
          [
            { transform: "translateY(0)" },
            { transform: "translateY(-8px)", offset: 0.4, easing: "ease-in" },
            { transform: "translateY(0)" },
          ],
          { duration: 420, easing: "ease-out" }
        )
      } else if (motion === "nod" && fxRef) {
        fxRef.animate(
          [
            { transform: "rotate(0deg)" },
            { transform: "rotate(5deg)" },
            { transform: "rotate(-3deg)" },
            { transform: "rotate(0deg)" },
          ],
          { duration: 520, easing: "ease-in-out" }
        )
      } else if (motion === "shake" && fxRef) {
        fxRef.animate(
          [0, -3, 3, -3, 3, -2, 2, 0].map((x) => ({
            transform: `translateX(${x}px)`,
          })),
          { duration: 520 }
        )
      }
    }
  )

  const vals = createMemo(() =>
    computePixelRenderVals({
      mood: effectiveMood(),
      yaw: 0,
      pitch: 0,
      size: 56,
      uid,
      tint: displayTint(),
      animPhaseSeconds:
        typeof performance !== "undefined" ? performance.now() / 1000 : 0,
    })
  )
  const headShape = () => COMPANION_HEAD_SHAPES[displayShape()]

  return (
    <div
      class="live-dock-orb"
      data-testid="live-orb"
      data-state={effectiveState()}
      data-pixel-mood={effectiveMood()}
      data-pixel-shape={displayShape()}
      style={{ "--live-pixel-tint": displayTint() }}
    >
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
          <Show when={props.computerUseActive}>
            <span
              class="live-dock-screen-badge"
              data-testid="live-orb-screen-badge"
            >
              {t(msg("Seeing screen"))}
            </span>
          </Show>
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
          class="live-orb live-orb-pixel"
          aria-hidden="true"
          data-state={effectiveState()}
          data-muted={props.muted ? "" : undefined}
          style={{
            "--live-level": String(clampLevel(props.level)),
            "--live-pixel-tint": displayTint(),
          }}
        >
          <span class="live-orb-halo" aria-hidden="true" />
          <span class="live-orb-ring" aria-hidden="true" />
          <div ref={fxRef} class="live-orb-pixel-fx">
            <div ref={hostRef} class="live-orb-pixel-host">
              <PixelFigure
                shape={displayShape()}
                color={props.headColor ?? PIXEL_PALETTES.tide.compactTop}
                mood={effectiveMood()}
                width={LIVE_PIXEL_WIDTH}
                visible
                onSeat={(next) => (seat = next)}
              />
              <svg
                id={vals().uid}
                class="pixel-companion-svg live-orb-pixel-svg"
                viewBox="0 0 124 132"
                width={vals().w}
                height={vals().h}
                role="img"
                aria-label={vals().label}
                style={{ display: "block", overflow: "visible" }}
              >
                <defs>
                  <filter
                    id={`${vals().uid}-glow`}
                    x="-50%"
                    y="-50%"
                    width="200%"
                    height="200%"
                  >
                    <feGaussianBlur stdDeviation="2" result="b" />
                    <feMerge>
                      <feMergeNode in="b" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                  <radialGradient id={vals().fillId} cx="50%" cy="50%" r="72%">
                    <stop
                      offset="0"
                      stop-color={vals().tint}
                      stop-opacity="0.6"
                    />
                    <stop
                      offset="0.45"
                      stop-color={vals().tint}
                      stop-opacity="0.5"
                    />
                    <stop
                      offset="0.78"
                      stop-color={displayCore()}
                      stop-opacity="0.73"
                    />
                    <stop
                      offset="1"
                      stop-color={displayCore()}
                      stop-opacity="0.82"
                    />
                  </radialGradient>
                  <radialGradient id={vals().rimId} cx="50%" cy="50%" r="50%">
                    <stop
                      offset="0"
                      stop-color={vals().tint}
                      stop-opacity="0"
                    />
                    <stop
                      offset="0.7"
                      stop-color={vals().tint}
                      stop-opacity="0"
                    />
                    <stop
                      offset="0.9"
                      stop-color={vals().tint}
                      stop-opacity="0.3"
                    />
                    <stop offset="1" stop-color="#E8FEFF" stop-opacity="0.6" />
                  </radialGradient>
                  <linearGradient
                    id={`${vals().uid}-cloud-fade`}
                    x1="0"
                    y1="1"
                    x2="0"
                    y2="0"
                  >
                    <stop offset="0" stop-color="#EEF2FF" stop-opacity="0.95" />
                    <stop
                      offset="0.45"
                      stop-color="#EEF2FF"
                      stop-opacity="0.45"
                    />
                    <stop offset="0.8" stop-color="#EEF2FF" stop-opacity="0" />
                  </linearGradient>
                  <linearGradient
                    id={`${vals().uid}-cloud-fill`}
                    x1="0"
                    y1="1"
                    x2="0"
                    y2="0"
                  >
                    <stop offset="0" stop-color="#EEF2FF" stop-opacity="0.28" />
                    <stop offset="0.6" stop-color="#EEF2FF" stop-opacity="0" />
                  </linearGradient>
                  <clipPath id={`${vals().uid}-clip`}>
                    <path d={headShape().outer} />
                  </clipPath>
                </defs>
                <g
                  class="pxbob"
                  style={{ "animation-delay": vals().animDelay }}
                >
                  <g class="pxflick">
                    <Show when={pixelIsFlat()}>
                      <path
                        d={headShape().extras}
                        fill={`url(#${vals().fillId})`}
                      />
                      <path
                        d={headShape().outer}
                        fill={`url(#${vals().fillId})`}
                      />
                      <path
                        clip-path={`url(#${vals().uid}-clip)`}
                        d={vals().gridBack}
                        stroke="#FFFFFF"
                        stroke-opacity="0.035"
                        stroke-width="0.7"
                        fill="none"
                      />
                      <path
                        clip-path={`url(#${vals().uid}-clip)`}
                        d={vals().gridFront}
                        stroke="#FFFFFF"
                        stroke-opacity="0.1"
                        stroke-width="0.8"
                        fill="none"
                      />
                      <path
                        d={headShape().outer}
                        fill={`url(#${vals().rimId})`}
                      />
                      <path
                        d={headShape().outer}
                        stroke={vals().tint}
                        stroke-width="2.4"
                        stroke-linejoin="round"
                        fill="none"
                        filter={`url(#${vals().uid}-glow)`}
                      />
                      <path
                        d={headShape().inner}
                        stroke="#E8FEFF"
                        stroke-width="0.8"
                        stroke-opacity="0.7"
                        stroke-linejoin="round"
                        fill="none"
                      />
                      <path
                        d={vals().f.cheeks}
                        fill={vals().mouth}
                        opacity="0.35"
                      />
                      <g
                        filter={`url(#${vals().uid}-glow)`}
                        fill="none"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <g class={vals().f.browAnim}>
                          <path
                            d={vals().f.brows}
                            stroke={displayRim()}
                            stroke-width={vals().browWidth}
                            stroke-opacity={vals().browOpacity}
                          />
                        </g>
                        <g class={vals().f.eyeAnim}>
                          <g
                            class={vals().eyeCls}
                            style={{ "animation-delay": vals().animDelay }}
                          >
                            <path
                              d={vals().f.eyesFill}
                              stroke="#FFFFFF"
                              stroke-width="2.4"
                            />
                          </g>
                          <path
                            class={vals().shutCls}
                            style={{ "animation-delay": vals().animDelay }}
                            d={vals().f.eyesShut}
                            stroke="#FFFFFF"
                            stroke-width="2.4"
                          />
                          <path
                            d={vals().f.eyesStroke}
                            stroke="#FFFFFF"
                            stroke-width="2.6"
                          />
                        </g>
                        <path
                          d={vals().f.bags}
                          stroke="#B9F6F8"
                          stroke-width="1.6"
                          stroke-opacity="0.5"
                        />
                        <path
                          d={vals().f.mouthStroke}
                          stroke={vals().mouth}
                          stroke-width="2.6"
                          transform="translate(0 5)"
                        />
                        <path
                          d={vals().f.mouthFill}
                          stroke={vals().mouth}
                          stroke-width="2.4"
                          transform="translate(0 5)"
                        />
                      </g>
                    </Show>
                    <Show when={vals().bookOn && pixelIsFlat()}>
                      <image
                        href={vals().f.bookImg}
                        x="13.2"
                        y="33.1"
                        width="92"
                        height="92"
                      />
                      <g class="pxhand">
                        <path
                          d={vals().bookHands}
                          fill={`url(#${vals().fillId})`}
                          stroke={vals().tint}
                          stroke-width="2"
                          filter={`url(#${vals().uid}-glow)`}
                        />
                        <path
                          d={vals().bookShine}
                          fill="#FFFFFF"
                          opacity="0.45"
                        />
                      </g>
                    </Show>
                    <g
                      class="pxpop"
                      style={{ "animation-delay": "0.7s" }}
                      display={vals().cloudDisp}
                    >
                      <g class="pxcloud">
                        <path
                          transform="translate(4 -6)"
                          d="M104 8q-5 0-5-5t5-5q0-7 7-7q2-6 9-5q7 1 8 7q5 1 5 6t-5 5q-2 4-7 3q-3 3-8 1q-4 3-9 0z"
                          fill={`url(#${vals().uid}-cloud-fill)`}
                          stroke={`url(#${vals().uid}-cloud-fade)`}
                          stroke-width="1.8"
                          filter={`url(#${vals().uid}-glow)`}
                        />
                      </g>
                    </g>
                    <For each={vals().fxFace}>
                      {(p) => (
                        <g class={p.cls} style={{ "animation-delay": p.delay }}>
                          <path
                            d={p.d}
                            transform={p.tf}
                            fill={p.fill}
                            stroke={p.edge}
                            stroke-width={p.sw}
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            filter={`url(#${vals().uid}-glow)`}
                          />
                        </g>
                      )}
                    </For>
                    <For each={vals().bits}>
                      {(b) => (
                        <g transform={b.tf}>
                          <g
                            class={b.cls}
                            style={{
                              "animation-duration": b.dur,
                              "animation-delay": b.delay,
                            }}
                          >
                            <rect
                              transform={b.un}
                              x={b.o}
                              y={b.o}
                              width={b.s}
                              height={b.s}
                              fill={b.fill}
                            />
                          </g>
                        </g>
                      )}
                    </For>
                  </g>
                </g>
                <For each={vals().mathBits}>
                  {(m) => (
                    <g
                      class="pxmath"
                      style={{
                        "--dx": `${m.dx}px`,
                        "--dy": `${m.dy}px`,
                        "--o": m.o,
                        "animation-duration": `${m.dur}s`,
                        "animation-delay": `${m.delay}s`,
                      }}
                    >
                      <image
                        href={m.src}
                        x={m.ix}
                        y={m.iy}
                        width={m.iw}
                        height={m.ih}
                        transform={`rotate(${m.rot} ${m.x} ${m.y})`}
                        filter={`url(#${vals().uid}-glow)`}
                      />
                    </g>
                  )}
                </For>
                <For each={vals().mathLines}>
                  {(m) => (
                    <g
                      class="pxmath"
                      style={{
                        "--dx": `${m.dx}px`,
                        "--dy": `${m.dy}px`,
                        "--o": m.o,
                        "animation-duration": `${m.dur}s`,
                        "animation-delay": `${m.delay}s`,
                      }}
                    >
                      <path
                        d={m.d}
                        stroke={m.fill}
                        stroke-width="0.9"
                        fill="none"
                        stroke-linecap="round"
                        stroke-dasharray={m.dash}
                        filter={`url(#${vals().uid}-glow)`}
                      />
                    </g>
                  )}
                </For>
                <g
                  class="pxbobfx"
                  style={{ "animation-delay": vals().fxDelay }}
                >
                  <For each={vals().fxFloat}>
                    {(p) => (
                      <g class={p.cls} style={{ "animation-delay": p.delay }}>
                        <path
                          d={p.d}
                          transform={p.tf}
                          fill={p.fill}
                          stroke={p.edge}
                          stroke-width={p.sw}
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          filter={`url(#${vals().uid}-glow)`}
                        />
                      </g>
                    )}
                  </For>
                </g>
              </svg>
            </div>
          </div>
        </div>
        {props.computerUseToggle}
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
          onClick={(event) => {
            returnFocusAfterLiveEnd(event)
            props.onEnd()
          }}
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
  // Live is the in-app session on every platform; Ditto Desktop's Computer
  // Use Live has its own entry in the account menu.
  const running = () => live.isActive()
  // aria-disabled rather than disabled, so the tooltip can still say why.
  const blocked = () => !running() && !!props.disabledReason
  const activate = () => {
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
        (!live.isActive() || live.mode() === "live")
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
            running() ? t(msg("Back to chat")) : t(msg("Start live mode"))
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

/** The floating Pixel's visible status line for each session state. */
export function useLiveOrbStatus(
  state: () => LiveOrbState,
  acting?: () => boolean
): () => string {
  const t = useT()
  return () => {
    if (acting?.()) return t(msg("Working on your computer"))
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
    // The simulator preview measures the floating dock itself, so it always floats.
    if (simulatorDevtoolsEnabled() && dockPreview()) return "orb"
    if (!auth.user() || !live.isActive()) return "none"
    if (live.mode() !== "live") return "none"
    // On Ditto Desktop, the always-on-top floating Pixel window is the call's
    // only avatar and controls on every surface. It wins over the composer's
    // Pixel: otherwise two Pixels run the same call side by side, and the
    // composer hides its Pixel while the window is open (SendMessage).
    if (desktopOverlayOpen()) return "none"
    if (pixelLiveHostMounted()) return "pixel"
    return "orb"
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

export function useLiveSessionCaption(): () => string | null {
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
  const t = useT()
  const auth = useAuth()
  const live = useLiveMode()
  const chrome = useShellChrome()
  const { gate, isSimulator } = useSimulatorGate()
  const { sessions, sidebarAgents } = useThreads()
  const activeKgID = useActiveGraphKgID()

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
  const acting = () => !preview() && !!live.desktopActing?.()
  const muted = () => preview()?.muted ?? live.isMuted()
  const level = () => {
    const p = preview()
    if (p) return p.level ?? 0
    if (muted() && state() !== "speaking") return 0
    return state() === "speaking" ? live.speechAmplitude() : live.amplitude()
  }
  const status = useLiveOrbStatus(state, acting)

  const callPixelLook = createMemo(() =>
    resolvePixelLookForThread(
      live.callThreadId?.() ?? null,
      sessions(),
      sidebarAgents(),
      live.callGraph?.()?.kgID ?? activeKgID()
    )
  )
  const callEmote = createMemo(() =>
    activeChatEmote(
      live.callGraph?.()?.kgID ?? "",
      live.callThreadId?.() ?? "main"
    )
  )
  const [emoteHoldExpired, setEmoteHoldExpired] = createSignal(false)
  createEffect(
    () => [callEmote()?.seq ?? 0, callEmote()?.phase] as const,
    ([seq, phase]) => {
      if (!seq || phase === "draft") {
        setEmoteHoldExpired(false)
        return
      }
      setEmoteHoldExpired(false)
      const timer = setTimeout(() => setEmoteHoldExpired(true), 7_500)
      return () => clearTimeout(timer)
    }
  )
  const effectiveMood = createMemo<ChatEmoteMood>(() => {
    if (acting()) return "determined"
    const emote = callEmote()
    const startedAt = live.callStartedAt?.() ?? 0
    if (
      !preview() &&
      emote &&
      emote.phase !== "draft" &&
      emote.at >= startedAt &&
      !emoteHoldExpired()
    ) {
      return emote.mood
    }
    return liveMoodForState(state())
  })
  const desktopAvailable = () => !preview() && !!live.desktopAvailable?.()
  const computerActive = () => !preview() && !!live.desktopComputerActive?.()
  const computerEnabled = () =>
    !!live.desktopComputerActive?.() || !!live.desktopComputerEnabled?.()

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
    (event) => {
      // A dock preview stands in for the session; like the orb's controls,
      // the hotkey must not start or end the real one underneath it.
      if (!auth.user() || preview()) return
      if (live.isActive()) {
        returnFocusAfterLiveEnd(event)
        live.stopLiveMode()
        return
      }
      // Not until setup reveals its tools (see LiveModeButton).
      if (!chrome.shows("tools")) return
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
  const cancelScheduledMeasure = () => {
    if (!frame) return
    cancelAnimationFrame(frame)
    frame = 0
  }
  const scheduleMeasure = () => {
    if (untrack(view) !== "orb" || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (untrack(view) !== "orb") return
      measure()
    })
  }

  createEffect(
    () => ({ els: liveDockObstacles(), view: view() }),
    ({ els, view: currentView }) => {
      if (currentView !== "orb") {
        cancelScheduledMeasure()
        setLift(0)
        return
      }
      if (!dockRef) return
      const observer =
        typeof ResizeObserver !== "undefined"
          ? new ResizeObserver(scheduleMeasure)
          : null
      if (observer) {
        observer.observe(dockRef)
        for (const el of els) observer.observe(el)
      }
      if (typeof window !== "undefined") {
        window.addEventListener("resize", scheduleMeasure)
        window.visualViewport?.addEventListener("resize", scheduleMeasure)
      }
      scheduleMeasure()
      return () => {
        observer?.disconnect()
        if (typeof window !== "undefined") {
          window.removeEventListener("resize", scheduleMeasure)
          window.visualViewport?.removeEventListener("resize", scheduleMeasure)
        }
        cancelScheduledMeasure()
      }
    }
  )

  onCleanup(cancelScheduledMeasure)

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
          acting={acting()}
          computerUseActive={computerActive()}
          mood={effectiveMood()}
          motion={
            callEmote()?.mood === effectiveMood()
              ? callEmote()?.motion
              : undefined
          }
          emoteSeq={callEmote()?.seq}
          shape={callPixelLook().shape}
          headColor={PIXEL_PALETTES[callPixelLook().color].compactTop}
          tint={callPixelLook().tint}
          rimColor={callPixelLook().rimColor}
          coreColor={callPixelLook().coreColor}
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
          computerUseToggle={
            <Show when={desktopAvailable()}>
              <button
                type="button"
                class="live-dock-control"
                data-testid="live-dock-computer-use"
                data-active={computerEnabled() ? "" : undefined}
                onClick={() => void live.toggleDesktopComputer?.()}
                aria-pressed={computerEnabled() ? "true" : "false"}
                aria-label={
                  computerEnabled()
                    ? t(msg("Turn off Computer Use"))
                    : t(msg("Turn on Computer Use"))
                }
              >
                <Monitor class="h-5 w-5" aria-hidden="true" />
              </button>
            </Show>
          }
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

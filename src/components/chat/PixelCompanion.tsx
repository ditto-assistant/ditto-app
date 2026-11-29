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
import {
  activeChatEmote,
  type ChatEmoteMood,
  type ChatEmoteMotion,
  defaultMotionForMood,
} from "@/lib/chatEmote"
import {
  claimPixelStage,
  latestSidebarBurrow,
  releasePixelStage,
} from "@/lib/pixelStage"
import type { PixelShape } from "@/components/shell/PixelAvatar"
import type { LiveModeFaceState } from "@/components/LiveModeFace"
import { pixelLiveHostRef } from "@/lib/pixelLiveHost"
import { computePixelRenderVals } from "./pixelEngine"
import "./PixelCompanion.css"

const COMPANION_HEAD_SHAPES: Record<
  PixelShape,
  { outer: string; inner: string }
> = {
  round: {
    outer:
      "M60 8c26 0 44 20 44 48 0 26-18 42-44 42S16 82 16 56c0-28 18-48 44-48z",
    inner:
      "M60 9.2c25.3 0 42.8 19.6 42.8 46.8 0 25.4-17.5 40.8-42.8 40.8S17.2 81.4 17.2 56c0-27.2 17.5-46.8 42.8-46.8z",
  },
  squircle: {
    outer:
      "M60 9C90 9 103 20 103 53C103 86 90 97 60 97C30 97 17 86 17 53C17 20 30 9 60 9Z",
    inner:
      "M60 10.4C89 10.4 101.6 21 101.6 53C101.6 85 89 95.6 60 95.6C31 95.6 18.4 85 18.4 53C18.4 21 31 10.4 60 10.4Z",
  },
  tall: {
    outer:
      "M60 3C84 3 96 23 96 54C96 83 83 100 60 100C37 100 24 83 24 54C24 23 36 3 60 3Z",
    inner:
      "M60 4.4C83 4.4 94.6 24 94.6 54C94.6 82 82 98.6 60 98.6C38 98.6 25.4 82 25.4 54C25.4 24 37 4.4 60 4.4Z",
  },
  wide: {
    outer:
      "M60 16C92 16 110 30 110 56C110 81 92 95 60 95C28 95 10 81 10 56C10 30 28 16 60 16Z",
    inner:
      "M60 17.4C91 17.4 108.6 31 108.6 56C108.6 80 91 93.6 60 93.6C29 93.6 11.4 80 11.4 56C11.4 31 29 17.4 60 17.4Z",
  },
  drop: {
    outer:
      "M60 2C67 16 102 33 102 60C102 85 84 98 60 98C36 98 18 85 18 60C18 33 53 16 60 2Z",
    inner:
      "M60 4C67 17.5 100.6 34 100.6 60C100.6 83.8 83 96.6 60 96.6C37 96.6 19.4 83.8 19.4 60C19.4 34 53 17.5 60 4Z",
  },
  ears: {
    outer:
      "M31 24L23 5L47 15C53 13 67 13 73 15L97 5L89 24C99 34 104 45 104 58C104 83 86 98 60 98C34 98 16 83 16 58C16 45 21 34 31 24Z",
    inner:
      "M32.4 25L25.4 8L47.5 16.5C53.2 14.6 66.8 14.6 72.5 16.5L94.6 8L87.6 25C97.4 34.8 102.6 45.6 102.6 58C102.6 82 85 96.6 60 96.6C35 96.6 17.4 82 17.4 58C17.4 45.6 22.6 34.8 32.4 25Z",
  },
  bean: {
    outer:
      "M68 8C93 8 105 27 103 55C101 84 84 98 56 97C30 96 15 81 17 59C19 40 29 32 35 22C40 13 51 8 68 8Z",
    inner:
      "M68 9.4C92 9.4 103.6 28 101.6 55C99.6 82.8 83 96.6 56 95.6C31 94.6 16.4 80 18.4 59C20.4 40.8 30 33 36.2 23C41.2 14.4 51.8 9.4 68 9.4Z",
  },
}

export interface PixelCompanionProps {
  graphId?: string | null
  sessionId?: string | null
  /** Stable sidebar/stage identity (`"main"` for Main Ditto or custom agent id). */
  agentKey?: string
  /** Optional head shape matching the active agent's sidebar Pixel silhouette. */
  shape?: PixelShape
  /** Optional holographic accent tint matching the active agent's Pixel colour. */
  tint?: string
  /** Optional light rim/brow tint matching the active agent's Pixel palette. */
  rimColor?: string
  /** Optional deep core fill colour matching the active agent's Pixel palette. */
  coreColor?: string
  /** True while the composer textarea has focus. */
  composerFocused: boolean
  /** Current text in the composer (drives typing gaze & curious mood). */
  draftText: string
  /** True while an assistant reply is actively streaming. */
  isStreaming: boolean
  /** True when the current chat has messages (vs empty hero state). */
  hasMessages: boolean
  /**
   * The state of a minimized live call whose controls sit beside Pixel, or
   * null with no call there. Pixel stands fully up and acts out the call.
   */
  liveState?: LiveModeFaceState | null
}

/** Pixel's mood for each live call state. */
function liveMood(state: LiveModeFaceState): ChatEmoteMood {
  switch (state) {
    case "speaking":
      return "chatty"
    case "tool_calling":
    case "connecting":
    case "reconnecting":
      return "thinking"
    case "resume_unavailable":
      return "sad"
    case "listening":
      return "curious"
    default:
      return "warm"
  }
}

const RISE = {
  eyes: 65,
  peek: 77,
  out: 105,
} as const

/**
 * Pixel — Ditto's realtime emotive companion anchored to the top-right edge of
 * the chat composer. Combines live Jev-classified `chat.emote` frames streamed
 * over WebSocket/SSE with local gaze and composer reactivity.
 */
export function PixelCompanion(props: PixelCompanionProps) {
  const uid = `px-${createUniqueId()}`
  // While Pixel is on screen, a minimized live call's controls grow out of
  // its side instead of floating as an orb on top of it.
  const liveHostRef = pixelLiveHostRef()
  let clipRef: HTMLDivElement | undefined
  let fxRef: HTMLDivElement | undefined
  let hostRef: HTMLDivElement | undefined
  let lieAnim: Animation | null = null

  const [size, setSize] = createSignal(112)
  const [yaw, setYaw] = createSignal(0)
  const [pitch, setPitch] = createSignal(0)
  const [serverHoldExpired, setServerHoldExpired] = createSignal(false)

  // Two-phase "zup → zoot" stage choreography:
  // When an agent is selected from the sidebar, Phase 1 ("zup!") ducks the
  // sidebar avatar into its burrow (~170ms), then Phase 2 ("zoot!") springs
  // Pixel up above the composer rim in the newly selected agent's hue.
  const stageKey = () => props.agentKey ?? "main"
  const [stagePhase, setStagePhase] = createSignal<
    "ready" | "burrowed" | "zooting"
  >("ready")
  const [displayShape, setDisplayShape] = createSignal<PixelShape>("round")
  const [displayTint, setDisplayTint] = createSignal("#5CE1E6")
  const [displayRim, setDisplayRim] = createSignal("#B9F6F8")
  const [displayCore, setDisplayCore] = createSignal("#0B2236")

  const reducedMotion = () =>
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

  let zootDelayTimer: ReturnType<typeof setTimeout> | undefined
  let zootSettleTimer: ReturnType<typeof setTimeout> | undefined
  let prevStageKey: string | undefined
  let claimedKey: string | null = null

  const clearZootTimers = () => {
    if (zootDelayTimer !== undefined) clearTimeout(zootDelayTimer)
    if (zootSettleTimer !== undefined) clearTimeout(zootSettleTimer)
    zootDelayTimer = undefined
    zootSettleTimer = undefined
  }

  createEffect(
    () =>
      [
        stageKey(),
        props.shape ?? "round",
        props.tint ?? "#5CE1E6",
        props.rimColor ?? "#B9F6F8",
        props.coreColor ?? "#0B2236",
      ] as const,
    ([key, nextShape, nextTint, nextRim, nextCore]) => {
      claimedKey = key
      claimPixelStage(key)

      const now =
        typeof performance !== "undefined" ? performance.now() : Date.now()
      const burrow = latestSidebarBurrow()
      const recentSidebarBurrow =
        burrow !== null && burrow.agentId === key && now - burrow.at < 320
      const switchedAgent = prevStageKey !== undefined && prevStageKey !== key
      prevStageKey = key

      const applyLook = () => {
        setDisplayShape(nextShape)
        setDisplayTint(nextTint)
        setDisplayRim(nextRim)
        setDisplayCore(nextCore)
      }

      if (reducedMotion() || (!switchedAgent && !recentSidebarBurrow)) {
        clearZootTimers()
        applyLook()
        setStagePhase("ready")
        return
      }

      const alreadyBurrowed = untrack(stagePhase) === "burrowed"
      clearZootTimers()
      // If mounting fresh after a sidebar click, or switching rapidly while
      // already tucked beneath the rim, swap straight to the new look instead
      // of holding the stale agent through another full burrow delay.
      if (!switchedAgent || alreadyBurrowed) {
        applyLook()
      }
      setStagePhase("burrowed")

      const elapsed = recentSidebarBurrow ? Math.max(0, now - burrow.at) : 0
      let remaining: number
      if (alreadyBurrowed) {
        remaining = 45
      } else if (recentSidebarBurrow) {
        remaining = Math.max(60, Math.round(130 - elapsed))
      } else {
        remaining = 130
      }

      zootDelayTimer = setTimeout(() => {
        applyLook()
        setStagePhase("zooting")
        zootSettleTimer = setTimeout(() => {
          setStagePhase("ready")
        }, 400)
      }, remaining)
    }
  )

  onCleanup(() => {
    clearZootTimers()
    if (claimedKey !== null) {
      releasePixelStage(claimedKey)
      claimedKey = null
    }
  })

  // Track responsive size from CSS --px-w / viewport width
  createEffect(
    () => true,
    () => {
      if (typeof window === "undefined") return
      const sync = () => setSize(window.innerWidth < 768 ? 84 : 112)
      sync()
      window.addEventListener("resize", sync, { passive: true })
      return () => window.removeEventListener("resize", sync)
    }
  )

  const serverEmote = createMemo(() =>
    activeChatEmote(props.graphId, props.sessionId)
  )

  const hasDraftText = createMemo(() => props.draftText.trim().length > 0)

  // Hold the last turn emote for 7.5s after streaming finishes, then settle.
  // Live draft emotes (`phase === "draft"`) stay active for as long as the
  // unsent draft text remains in the composer, and must not restart an
  // already-expired turn-emote hold when the draft is cleared.
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  let lastTurnHoldKey: string | undefined
  createEffect(
    () =>
      [
        serverEmote()?.seq ?? 0,
        serverEmote()?.phase,
        props.isStreaming,
      ] as const,
    ([seq, phase, streaming]) => {
      if (phase === "draft") return
      if (streaming) {
        lastTurnHoldKey = undefined
      } else {
        const turnHoldKey = `${seq}:${streaming}`
        if (turnHoldKey === lastTurnHoldKey) return
        lastTurnHoldKey = turnHoldKey
      }
      if (holdTimer !== undefined) clearTimeout(holdTimer)
      setServerHoldExpired(false)
      if (!seq || streaming) return
      holdTimer = setTimeout(() => setServerHoldExpired(true), 7500)
    }
  )
  onCleanup(() => {
    if (holdTimer !== undefined) clearTimeout(holdTimer)
  })

  const isTyping = createMemo(() => props.composerFocused && hasDraftText())

  // Effective mood:
  // - While streaming, live turn emotes win (falling back to "thinking").
  // - While composing with draft text, a Jev-classified `phase: "draft"` emote
  //   reacts live to the draft's sentiment; before one lands, Pixel leans in
  //   curiously.
  // - After a turn finishes (before the user starts typing), the final turn
  //   emote holds for 7.5s, then settles to warm / happy / bashful.
  const effectiveMood = createMemo<ChatEmoteMood>(() => {
    const live = props.liveState
    if (live) return liveMood(live)
    const emote = serverEmote()
    if (emote) {
      if (emote.phase === "draft") {
        if (!props.isStreaming && hasDraftText()) {
          return emote.mood
        }
      } else if (props.isStreaming || (!serverHoldExpired() && !isTyping())) {
        return emote.mood
      }
    }
    if (props.isStreaming) return "thinking"
    if (isTyping()) return "curious"
    if (props.composerFocused) return "warm"
    return props.hasMessages ? "happy" : "bashful"
  })

  // Height above the composer top edge (viewBox units: head top 8, chin 98).
  const riseAmount = createMemo<number>(() => {
    if (props.liveState) return RISE.out
    const emote = serverEmote()
    const mood = effectiveMood()
    const emoteActive =
      emote !== undefined &&
      (emote.phase === "draft"
        ? !props.isStreaming && hasDraftText()
        : !serverHoldExpired())
    if (props.isStreaming || emoteActive) {
      return mood === "flat" || mood === "sleepy" ? RISE.out - 6 : RISE.out
    }
    if (isTyping() || props.hasMessages) return RISE.out
    if (props.composerFocused) return RISE.peek
    return RISE.eyes
  })

  const isLedgeLit = createMemo(
    () =>
      stagePhase() === "zooting" ||
      (stagePhase() !== "burrowed" && riseAmount() >= RISE.out - 8)
  )

  const rigTranslateY = createMemo(() => {
    const w = size()
    const clipH = w * 1.4
    if (stagePhase() === "burrowed") {
      return `${(clipH + 14).toFixed(2)}px`
    }
    const k = w / 124
    return `${(clipH - riseAmount() * k).toFixed(2)}px`
  })

  // Subtle head gaze: look down-left toward text while typing, up-left toward
  // the conversation while replying, and gently follow pointer when idle.
  createEffect(
    () =>
      [
        isTyping(),
        props.draftText.length,
        props.isStreaming,
        effectiveMood(),
      ] as const,
    ([typing, len, streaming, mood]) => {
      if (reducedMotion()) {
        setYaw(0)
        setPitch(0)
        return
      }
      if (typing) {
        // Sweep gaze subtly along the composer line as the user types.
        const progress = Math.min(1, (len % 60) / 60)
        setYaw(-24 + progress * 16)
        setPitch(-9)
        return
      }
      if (streaming) {
        if (mood === "focused" || mood === "shocked" || mood === "alarm") {
          setYaw(0)
          setPitch(0)
        } else {
          setYaw(-12)
          setPitch(7)
        }
        return
      }
      setYaw(0)
      setPitch(0)
    }
  )

  // Physical micro-animations (squash pop, hop, nod, shake, lie-down) on mood changes
  let lastAnimatedKey = ""
  createEffect(
    () => [effectiveMood(), serverEmote()?.seq ?? 0, serverEmote()] as const,
    ([mood, seq, emote]) => {
      const key = `${mood}:${seq}`
      if (key === lastAnimatedKey) return
      lastAnimatedKey = key

      if (reducedMotion()) return
      const animateSupported = typeof hostRef?.animate === "function"
      if (!animateSupported) return

      // Squash-and-stretch pop on expression transition
      if (mood !== "flat" && mood !== "sleepy") {
        hostRef?.animate(
          [
            { transform: "scale(0.9, 1.09)" },
            { transform: "scale(1.06, 0.95)", offset: 0.55 },
            { transform: "scale(1)" },
          ],
          { duration: 280, easing: "ease-out" }
        )
      }

      const motion: ChatEmoteMotion =
        emote && emote.mood === mood
          ? (emote.motion ?? defaultMotionForMood(mood))
          : defaultMotionForMood(mood)

      if (motion === "lie") {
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

      if (motion === "hop" && fxRef) {
        fxRef.animate(
          [
            { transform: "translateY(0)" },
            { transform: "translateY(-13px)", offset: 0.4, easing: "ease-in" },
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
      yaw: yaw(),
      pitch: pitch(),
      size: size(),
      uid,
      tint: displayTint(),
      animPhaseSeconds:
        typeof performance !== "undefined" ? performance.now() / 1000 : 0,
    })
  )

  const headShape = () => COMPANION_HEAD_SHAPES[displayShape()]

  return (
    <>
      <div
        class={`pixel-companion-ledge ${isLedgeLit() ? "is-on" : ""} ${stagePhase() === "zooting" ? "is-zoot-flash" : ""}`}
        style={{ "--px-ledge-color": displayTint() }}
        aria-hidden="true"
      />
      <div
        ref={(el) => {
          clipRef = el
          liveHostRef(el)
        }}
        class="pixel-companion-clip"
        data-testid="pixel-companion"
        data-pixel-mood={effectiveMood()}
        data-pixel-stage={stagePhase()}
        data-pixel-agent={stageKey()}
        data-pixel-shape={displayShape()}
        aria-hidden="true"
      >
        <div
          class={`pixel-companion-rig ${stagePhase() === "burrowed" ? "is-burrowing" : ""} ${stagePhase() === "zooting" ? "is-zooting" : ""}`}
          style={{ transform: `translateY(${rigTranslateY()})` }}
        >
          <div ref={fxRef} class="pixel-companion-fx">
            <div ref={hostRef} class="pixel-companion-host">
              <svg
                id={vals().uid}
                class="pixel-companion-svg"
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
                      <g
                        class={vals().eyeCls}
                        style={{ "animation-delay": vals().animDelay }}
                      >
                        <path
                          d={vals().f.eyesFill}
                          stroke="#FFFFFF"
                          stroke-width="2.4"
                        />
                        <g class={vals().f.pupilAnim}>
                          <path
                            d={vals().f.pupils}
                            fill="#FFFFFF"
                            stroke="none"
                          />
                        </g>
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

                    <Show when={vals().bookOn}>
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
      </div>
    </>
  )
}

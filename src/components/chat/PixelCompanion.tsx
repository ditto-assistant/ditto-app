import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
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
import { computePixelRenderVals } from "./pixelEngine"
import "./PixelCompanion.css"

export interface PixelCompanionProps {
  graphId?: string | null
  sessionId?: string | null
  /** Stable sidebar/stage identity (`"main"` for Main Ditto or custom agent id). */
  agentKey?: string
  /** Optional holographic accent tint matching the active agent's Pixel colour. */
  tint?: string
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
  const [displayTint, setDisplayTint] = createSignal("#5CE1E6")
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
    () => [stageKey(), props.tint ?? "#5CE1E6", props.coreColor ?? "#0B2236"] as const,
    ([key, nextTint, nextCore]) => {
      claimedKey = key
      claimPixelStage(key)

      const now =
        typeof performance !== "undefined" ? performance.now() : Date.now()
      const burrow = latestSidebarBurrow()
      const recentSidebarBurrow =
        burrow !== null && burrow.agentId === key && now - burrow.at < 320
      const switchedAgent = prevStageKey !== undefined && prevStageKey !== key
      prevStageKey = key

      if (reducedMotion() || (!switchedAgent && !recentSidebarBurrow)) {
        clearZootTimers()
        setDisplayTint(nextTint)
        setDisplayCore(nextCore)
        setStagePhase("ready")
        return
      }

      clearZootTimers()
      // If mounting fresh after a sidebar click, jump straight to the new hue
      // below the rim; if switching from another visible agent, let the old
      // agent duck down first before swapping colours and popping up.
      if (!switchedAgent) {
        setDisplayTint(nextTint)
        setDisplayCore(nextCore)
      }
      setStagePhase("burrowed")

      const remaining = recentSidebarBurrow
        ? Math.max(80, Math.round(170 - (now - burrow.at)))
        : 160

      zootDelayTimer = setTimeout(() => {
        setDisplayTint(nextTint)
        setDisplayCore(nextCore)
        setStagePhase("zooting")
        zootSettleTimer = setTimeout(() => {
          setStagePhase("ready")
        }, 440)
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

  // Hold the last server emote for 7.5s after streaming finishes, then settle.
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  createEffect(
    () => [serverEmote()?.seq ?? 0, props.isStreaming] as const,
    ([seq, streaming]) => {
      if (holdTimer !== undefined) clearTimeout(holdTimer)
      setServerHoldExpired(false)
      if (!seq || streaming) return
      holdTimer = setTimeout(() => setServerHoldExpired(true), 7500)
    }
  )
  onCleanup(() => {
    if (holdTimer !== undefined) clearTimeout(holdTimer)
  })

  const isTyping = createMemo(
    () => props.composerFocused && props.draftText.trim().length > 0
  )

  // Effective mood: server Jev emote wins while streaming or within hold window;
  // otherwise local presence responds naturally to focus/typing/idle.
  const effectiveMood = createMemo<ChatEmoteMood>(() => {
    const emote = serverEmote()
    if (emote && (props.isStreaming || (!serverHoldExpired() && !isTyping()))) {
      return emote.mood
    }
    if (props.isStreaming) return "thinking"
    if (isTyping()) return "curious"
    if (props.composerFocused) return "warm"
    return props.hasMessages ? "happy" : "bashful"
  })

  // Height above the composer top edge (viewBox units: head top 8, chin 98).
  const riseAmount = createMemo<number>(() => {
    const emote = serverEmote()
    const mood = effectiveMood()
    if (props.isStreaming || (emote && !serverHoldExpired())) {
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
      [isTyping(), props.draftText.length, props.isStreaming, effectiveMood()] as const,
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

  return (
    <>
      <div
        class={`pixel-companion-ledge ${isLedgeLit() ? "is-on" : ""} ${stagePhase() === "zooting" ? "is-zoot-flash" : ""}`}
        style={{ "--px-ledge-color": displayTint() }}
        aria-hidden="true"
      />
      <div
        ref={clipRef}
        class="pixel-companion-clip"
        data-testid="pixel-companion"
        data-pixel-mood={effectiveMood()}
        data-pixel-stage={stagePhase()}
        data-pixel-agent={stageKey()}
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
                  <radialGradient
                    id={vals().fillId}
                    cx="50%"
                    cy="50%"
                    r="72%"
                  >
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
                    <stop offset="0" stop-color={vals().tint} stop-opacity="0" />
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
                    <path d="M60 8c26 0 44 20 44 48 0 26-18 42-44 42S16 82 16 56c0-28 18-48 44-48z" />
                  </clipPath>
                </defs>

                <g class="pxbob" style={{ "animation-delay": vals().animDelay }}>
                  <g class="pxflick">
                    <path
                      d="M60 8c26 0 44 20 44 48 0 26-18 42-44 42S16 82 16 56c0-28 18-48 44-48z"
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
                      d="M60 8c26 0 44 20 44 48 0 26-18 42-44 42S16 82 16 56c0-28 18-48 44-48z"
                      fill={`url(#${vals().rimId})`}
                    />
                    <path
                      d="M60 8c26 0 44 20 44 48 0 26-18 42-44 42S16 82 16 56c0-28 18-48 44-48z"
                      stroke={vals().tint}
                      stroke-width="2.4"
                      fill="none"
                      filter={`url(#${vals().uid}-glow)`}
                    />
                    <path
                      d="M60 9.2c25.3 0 42.8 19.6 42.8 46.8 0 25.4-17.5 40.8-42.8 40.8S17.2 81.4 17.2 56c0-27.2 17.5-46.8 42.8-46.8z"
                      stroke="#E8FEFF"
                      stroke-width="0.8"
                      stroke-opacity="0.7"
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
                          stroke="#B9F6F8"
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
                        <g
                          class={p.cls}
                          style={{ "animation-delay": p.delay }}
                        >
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

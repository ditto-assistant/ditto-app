import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js"

import { msg, useT } from "@/i18n"
import {
  AUTO_EFFORT_LEVELS,
  AUTO_LEVELS,
  AUTO_TIER_LEVELS,
  type AutoDecision,
  autoEffortLabel,
  autoEffortLevel,
  autoLevelStep,
  autoTierLevel,
  autoTierName,
  modelNameReader,
  useOptionalQueryClient,
} from "@/lib/autoDecision"

interface AutoDecisionStatusProps {
  decision: AutoDecision
  /**
   * The agent has started on the reply (its first text, reasoning or tool
   * step). The indicator has done its job then and gets out of the way.
   */
  started: boolean
}

// The knobs' slide: three 240ms moves, 60ms apart.
const TUNE_MS = 360
// The least time the indicator stays, so the tune always finishes and reads.
const MIN_VISIBLE_MS = 1400
// The collapse, matching the CSS transition.
const LEAVE_MS = 240

/** The reasoning meter: equal segments, filled up to the effort's level. */
function ReasoningMeter(props: { level: number }) {
  return (
    <span
      class="chat-auto-decision-effort"
      data-testid="auto-decision-effort"
      data-level={props.level}
      aria-hidden="true"
    >
      <For each={Array.from({ length: AUTO_EFFORT_LEVELS })}>
        {(_, index) => (
          <span
            class="chat-auto-decision-bar"
            data-filled={index() < props.level ? "" : undefined}
            style={{ "--bar-index": index() }}
          />
        )}
      </For>
    </span>
  )
}

// Knob travel inside the 14px glyph, as the left edge of a 3px square knob.
const knobX = (level: number, levels: number) =>
  `${1.5 + (8 * Math.min(level, levels)) / levels}px`

/**
 * The Settings three-slider glyph, with square-dot knobs: Auto's level, the
 * model's rung and the reasoning. The knobs slide from rest to where Auto set
 * them, one after another: Ditto dialing in the request.
 */
function TuneGlyph(props: { level: number; tier: number; effort: number }) {
  const knobs = () => [
    { y: 1.5, x: knobX(props.level, AUTO_LEVELS) },
    { y: 5.5, x: knobX(props.tier, AUTO_TIER_LEVELS) },
    { y: 9.5, x: knobX(props.effort, AUTO_EFFORT_LEVELS) },
  ]
  return (
    <svg
      class="chat-auto-decision-glyph"
      viewBox="0 0 14 14"
      width="14"
      height="14"
      aria-hidden="true"
    >
      <For each={knobs()}>
        {(knob, index) => (
          <>
            <line
              class="chat-auto-decision-track"
              x1="1.5"
              y1={knob.y + 1.5}
              x2="12.5"
              y2={knob.y + 1.5}
            />
            <rect
              class="chat-auto-decision-knob"
              y={knob.y}
              width="3"
              height="3"
              rx="0.6"
              style={{ "--knob-x": knob.x, "--knob-index": index() }}
            />
          </>
        )}
      </For>
    </svg>
  )
}

/**
 * Ditto tuning the request: a brief indicator at the head of a reply that
 * Auto set up, shown as the reply starts. The Settings sliders dial in to
 * Auto's level, rung and reasoning, then it names the rung (a chip that
 * charges up harder the more capable the model), the model and the
 * reasoning meter. Once the agent starts it collapses away: the chat
 * stays clean, and the ⋯ menu keeps the details. The decision is real (the
 * backend's `model.routing` notice, sent before the first token).
 */
export default function AutoDecisionStatus(props: AutoDecisionStatusProps) {
  const t = useT()
  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  // Read once: the name must not change because a catalog page landed.
  const model = modelNameReader(useOptionalQueryClient())(props.decision.model)
  const effort = () => autoEffortLabel(props.decision.effort, t)
  const level = () => autoEffortLevel(props.decision.effort)
  const tier = () => autoTierLevel(props.decision.tier)
  const tierName = () => autoTierName(props.decision.tier, t)
  const summary = () =>
    [tierName(), model, effort()].filter(Boolean).join(" · ")

  const [tuned, setTuned] = createSignal(reducedMotion)
  const [phase, setPhase] = createSignal<"shown" | "leaving" | "gone">("shown")
  const mountedAt = performance.now()
  const timers: ReturnType<typeof setTimeout>[] = []
  const later = (fn: () => void, ms: number) => {
    timers.push(setTimeout(fn, Math.max(0, ms)))
  }
  onCleanup(() => timers.forEach(clearTimeout))

  onMount(() => {
    if (!reducedMotion) later(() => setTuned(true), TUNE_MS)
  })

  // Leave once the agent has started and the tune has had its moment.
  let leaveScheduled = false
  const scheduleLeave = () => {
    if (leaveScheduled) return
    leaveScheduled = true
    const wait = reducedMotion
      ? 0
      : MIN_VISIBLE_MS - (performance.now() - mountedAt)
    later(() => {
      if (reducedMotion) return setPhase("gone")
      setPhase("leaving")
      later(() => setPhase("gone"), LEAVE_MS)
    }, wait)
  }
  createEffect(() => {
    if (props.started) scheduleLeave()
  })

  return (
    <Show when={phase() !== "gone"}>
      <div
        class="chat-auto-decision"
        data-testid="auto-decision-status"
        data-animate={reducedMotion ? undefined : ""}
        data-tuned={tuned() ? "" : undefined}
        data-leaving={phase() === "leaving" ? "" : undefined}
      >
        <div class="chat-auto-decision-row">
          {/* The sliders show where Auto set each one, so they appear only
              when all three are known; a guessed knob would invent a choice. */}
          <Show
            when={
              autoLevelStep(props.decision.level) !== undefined &&
              tier() !== undefined &&
              level() !== undefined
            }
          >
            <TuneGlyph
              level={autoLevelStep(props.decision.level)!}
              tier={tier()!}
              effort={level()!}
            />
          </Show>
          <span class="chat-auto-decision-label" aria-hidden="true">
            <Show when={tuned()} fallback={t(msg("Tuning"))}>
              <span class="chat-auto-decision-label-tuned">
                {t(msg("Tuned"))}
              </span>
            </Show>
          </span>
          <Show when={tuned()}>
            <Show when={tierName()}>
              <span
                class="chat-auto-decision-tier"
                data-testid="auto-decision-tier"
                data-tier={tier()}
                data-label={tierName()}
                style={{ "--tier-index": tier() ?? 0 }}
                aria-hidden="true"
              >
                {tierName()}
              </span>
            </Show>
            <span class="chat-auto-decision-model" aria-hidden="true">
              {model}
            </span>
            <Show when={level() !== undefined}>
              <ReasoningMeter level={level()!} />
            </Show>
          </Show>
        </div>
        <span class="sr-only" role="status">
          {t(msg("Tuned by Auto: {{summary}}"), { summary: summary() })}
        </span>
      </div>
    </Show>
  )
}

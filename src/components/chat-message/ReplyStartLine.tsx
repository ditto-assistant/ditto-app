import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js"

import PixelTyping from "@/components/pixel3d/PixelTyping"
import { msg, useT } from "@/i18n"
import {
  AUTO_EFFORT_LEVELS,
  type AutoDecision,
  autoEffortLabel,
  autoEffortLevel,
  autoTierLevel,
  autoTierName,
  modelNameReader,
  useOptionalQueryClient,
} from "@/lib/autoDecision"
import { useThinkingAgentName } from "./thinkingAgentContext"

interface ReplyStartLineProps {
  /**
   * What Auto chose, once its notice lands; undefined before that and for a
   * model the user picked by hand.
   */
  decision?: AutoDecision
  /**
   * The agent has started on the reply (its first text, reasoning or tool
   * step). The line has done its job then and gets out of the way.
   */
  started: boolean
}

// How long "Tuning…" reads before Auto's choice replaces it.
const TUNE_MS = 600
// The least time Auto's choice stays once shown, so the chip finishes
// charging and the choice can be read.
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

/** Three square dots pulsing in turn, where Pixel can't be drawn in 3D. */
function TypingDots() {
  return (
    <span
      class="chat-reply-start-dots"
      data-testid="reply-start-dots"
      aria-hidden="true"
    >
      <For each={[0, 1, 2]}>
        {(index) => (
          <span class="chat-reply-start-dot" style={{ "--dot-index": index }} />
        )}
      </For>
    </span>
  )
}

/**
 * Auto's choice: "Tuning…" for a moment, then the rung it picked (a chip
 * that charges up harder the more capable the model), the model and the
 * reasoning meter. The decision is real (the backend's `model.routing`
 * notice, sent before the first token).
 */
function AutoChoice(props: { decision: AutoDecision; reducedMotion: boolean }) {
  const t = useT()
  // Read once: the name must not change because a catalog page landed.
  const model = modelNameReader(useOptionalQueryClient())(props.decision.model)
  const effort = () => autoEffortLabel(props.decision.effort, t)
  const level = () => autoEffortLevel(props.decision.effort)
  const tier = () => autoTierLevel(props.decision.tier)
  const tierName = () => autoTierName(props.decision.tier, t)
  const summary = () =>
    [tierName(), model, effort()].filter(Boolean).join(" · ")

  const [tuned, setTuned] = createSignal(props.reducedMotion)
  if (!props.reducedMotion) {
    const timer = setTimeout(() => setTuned(true), TUNE_MS)
    onCleanup(() => clearTimeout(timer))
  }

  return (
    <>
      <Show
        when={tuned()}
        fallback={
          <span class="chat-auto-decision-label" aria-hidden="true">
            {t(msg("Tuning…"))}
          </span>
        }
      >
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
      <span class="sr-only" role="status">
        {t(msg("Tuned by Auto: {{summary}}"), { summary: summary() })}
      </span>
    </>
  )
}

/**
 * How a reply starts: a thinking Pixel at once, then Auto's choice when it
 * lands, all on one quiet line at the head of the reply. Once the agent
 * starts, the line collapses away: the chat stays clean, and the ⋯ menu keeps
 * the details. A model picked by hand shows only Pixel.
 */
export default function ReplyStartLine(props: ReplyStartLineProps) {
  const t = useT()
  const thinkingAgentName = useThinkingAgentName()
  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

  const [phase, setPhase] = createSignal<"shown" | "leaving" | "gone">("shown")
  const timers: ReturnType<typeof setTimeout>[] = []
  const later = (fn: () => void, ms: number) => {
    timers.push(setTimeout(fn, Math.max(0, ms)))
  }
  onCleanup(() => timers.forEach(clearTimeout))

  let leaveScheduled = false
  // Bumped on every schedule, so a rescheduled leave voids the earlier one.
  let leaveGeneration = 0
  // When Auto's choice first showed, so it gets its moment before leaving.
  let choiceShownAt: number | undefined
  const scheduleLeave = () => {
    leaveScheduled = true
    const generation = ++leaveGeneration
    const current = () => generation === leaveGeneration
    const wait =
      reducedMotion || choiceShownAt === undefined
        ? 0
        : MIN_VISIBLE_MS - (performance.now() - choiceShownAt)
    later(() => {
      if (!current()) return
      if (reducedMotion) return setPhase("gone")
      setPhase("leaving")
      later(() => current() && setPhase("gone"), LEAVE_MS)
    }, wait)
  }
  createEffect(
    () => !!props.decision,
    (hasDecision) => {
      if (!hasDecision || choiceShownAt !== undefined) return
      choiceShownAt = performance.now()
      // A choice that lands after the agent started still gets its moment,
      // unless the line has already gone: bringing it back would push the
      // reply down under the reader.
      if (leaveScheduled && untrack(phase) !== "gone") {
        setPhase("shown")
        scheduleLeave()
      }
    }
  )
  createEffect(
    () => !!props.started,
    (started) => {
      if (started && !leaveScheduled) scheduleLeave()
    }
  )

  return (
    <Show when={phase() !== "gone"}>
      <div
        class="chat-reply-start"
        data-testid="reply-start-line"
        data-animate={reducedMotion ? undefined : ""}
        data-leaving={phase() === "leaving" ? "" : undefined}
      >
        <div class="chat-reply-start-row">
          <PixelTyping>
            <TypingDots />
          </PixelTyping>
          <Show when={!props.decision}>
            <span class="chat-reply-start-label" role="status">
              {t(msg("{{name}} is thinking…"), { name: thinkingAgentName() })}
            </span>
          </Show>
          <Show when={props.decision} keyed>
            {(decision) => (
              <AutoChoice decision={decision} reducedMotion={reducedMotion} />
            )}
          </Show>
        </div>
      </div>
    </Show>
  )
}

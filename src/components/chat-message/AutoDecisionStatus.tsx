import { Sparkles } from "lucide-solid"
import { createSignal, onCleanup, onMount, Show } from "solid-js"

import { msg, useT } from "@/i18n"
import {
  type AutoDecision,
  autoEffortLabel,
  modelNameReader,
  useOptionalQueryClient,
} from "@/lib/autoDecision"

interface AutoDecisionStatusProps {
  decision: AutoDecision
  /**
   * Roll through the candidates before settling: only while the reply that
   * the choice was announced for is being written. A finished reply shows the
   * result.
   */
  animate?: boolean
}

// One roll step. Short enough that the whole roll stays under half a second,
// long enough for each name to register as a different model.
const STEP_MS = 85
// A roll shorter than this reads as a flicker rather than a choice.
const MIN_STEPS = 5

/**
 * The names a roll shows, ending on the chosen model: the candidates in their
 * ladder order, repeated until the roll is long enough to read as a choice.
 * Exported for tests.
 */
export function rollSequence(decision: AutoDecision): string[] {
  const candidates = decision.candidates
  if (candidates.length < 2 || !candidates.includes(decision.model)) {
    return [decision.model]
  }
  const steps: string[] = []
  for (let index = 0; ; index++) {
    const name = candidates[index % candidates.length]!
    steps.push(name)
    if (steps.length >= MIN_STEPS && name === decision.model) return steps
  }
}

/**
 * Auto's choice, at the head of the reply: it is made before any of the
 * reply's work, so it reads above Details the way "New conversation" reads
 * above the turn it starts. While the reply is being written the models Auto
 * could pick roll past and settle on the one it picked, then the reasoning it
 * was given. The decision is real (the backend's `model.routing` notice, sent
 * before the first token); only the roll is staged, so the choice is seen
 * happening rather than reported afterwards.
 */
export default function AutoDecisionStatus(props: AutoDecisionStatusProps) {
  const t = useT()
  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  // Names are read once: the roll must not change words because a catalog
  // page landed halfway through it.
  const readName = modelNameReader(useOptionalQueryClient())
  const names = new Map<string, string>()
  const nameOf = (model: string) => {
    if (!names.has(model)) names.set(model, readName(model))
    return names.get(model)!
  }
  const steps = rollSequence(props.decision).map(nameOf)
  // Decided once, at mount: a header that mounts settled (a finished reply,
  // or one remounted mid-session) draws no motion at all, so a remount reads
  // as nothing rather than a flash.
  const animated = !reducedMotion && !!props.animate
  const [step, setStep] = createSignal(animated ? 0 : steps.length - 1)
  const settled = () => step() >= steps.length - 1
  const effort = () => autoEffortLabel(props.decision.effort, t)

  let timer: ReturnType<typeof setInterval> | undefined
  onMount(() => {
    if (settled()) return
    timer = setInterval(() => {
      setStep((current) => {
        const next = current + 1
        if (next >= steps.length - 1 && timer) clearInterval(timer)
        return Math.min(next, steps.length - 1)
      })
    }, STEP_MS)
  })
  onCleanup(() => timer && clearInterval(timer))

  return (
    <div
      class="chat-auto-decision"
      data-testid="auto-decision-status"
      data-settled={settled() ? "" : undefined}
      data-animate={animated ? "" : undefined}
    >
      <Sparkles class="chat-auto-decision-mark" aria-hidden="true" />
      <span class="chat-auto-decision-label" aria-hidden="true">
        {t(msg("Auto"))}
      </span>
      <span class="chat-auto-decision-slot" aria-hidden="true">
        <Show when={steps[step()]} keyed>
          {(name) => <span class="chat-auto-decision-model">{name}</span>}
        </Show>
      </span>
      <Show when={settled() && effort()}>
        {(label) => (
          <span class="chat-auto-decision-effort" aria-hidden="true">
            · {label()}
          </span>
        )}
      </Show>
      <span class="sr-only" role="status">
        <Show when={settled()}>
          <Show
            when={effort()}
            fallback={t(msg("Auto chose {{model}}"), {
              model: nameOf(props.decision.model),
            })}
          >
            {(label) =>
              t(msg("Auto chose {{model}} · {{effort}}"), {
                model: nameOf(props.decision.model),
                effort: label(),
              })
            }
          </Show>
        </Show>
      </span>
    </div>
  )
}

import { For, Show } from "solid-js"

import { msg, useT } from "@/i18n"
import {
  AUTO_EFFORT_LEVELS,
  type AutoDecision,
  autoEffortLabel,
  autoEffortLevel,
  modelNameReader,
  useOptionalQueryClient,
} from "@/lib/autoDecision"

interface AutoDecisionStatusProps {
  decision: AutoDecision
  /**
   * Bring the choice in: the model slides in, then the reasoning meter fills.
   * Only while the reply the choice was announced for is being written; a
   * finished reply shows it at rest.
   */
  animate?: boolean
}

/**
 * Auto's choice, at the head of the reply: it is made before any of the
 * reply's work, so it reads above Details the way "New conversation" reads
 * above the turn it starts. Two values, nothing else: the model, then how
 * much reasoning it was given as a short meter. The decision is real (the
 * backend's `model.routing` notice, sent before the first token).
 */
export default function AutoDecisionStatus(props: AutoDecisionStatusProps) {
  const t = useT()
  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  // Decided once, at mount: a header that mounts at rest (a finished reply,
  // or one remounted mid-session) draws no motion, so a remount reads as
  // nothing rather than a flash.
  const animated = !reducedMotion && !!props.animate
  // Read once: the name must not change because a catalog page landed.
  const model = modelNameReader(useOptionalQueryClient())(props.decision.model)
  const effort = () => autoEffortLabel(props.decision.effort, t)
  const level = () => autoEffortLevel(props.decision.effort)

  return (
    <div
      class="chat-auto-decision"
      data-testid="auto-decision-status"
      data-animate={animated ? "" : undefined}
    >
      <span class="chat-auto-decision-model" aria-hidden="true">
        {model}
      </span>
      <Show when={level() !== undefined && effort()}>
        {(label) => (
          <span
            class="chat-auto-decision-effort"
            data-testid="auto-decision-effort"
            data-level={level()}
            title={label()}
            aria-hidden="true"
          >
            <For each={Array.from({ length: AUTO_EFFORT_LEVELS })}>
              {(_, index) => (
                <span
                  class="chat-auto-decision-bar"
                  data-filled={index() < level()! ? "" : undefined}
                  style={{ "--bar-index": index() }}
                />
              )}
            </For>
          </span>
        )}
      </Show>
      <span class="sr-only" role="status">
        <Show
          when={effort()}
          fallback={t(msg("Auto chose {{model}}"), { model })}
        >
          {(label) =>
            t(msg("Auto chose {{model}} · {{effort}}"), {
              model,
              effort: label(),
            })
          }
        </Show>
      </span>
    </div>
  )
}

import { For, Show } from "solid-js"

import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { msg, useT } from "@/i18n"
import {
  AUTO_EFFORT_LEVELS,
  type AutoDecision,
  autoEffortLabel,
  autoEffortLevel,
  autoEffortName,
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

/** The reasoning meter: equal segments, filled up to the effort's level. */
function ReasoningMeter(props: { level: number; testId?: string }) {
  return (
    <span
      class="chat-auto-decision-effort"
      data-testid={props.testId}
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

/**
 * Auto's choice, at the head of the reply: it is made before any of the
 * reply's work, so it reads above Details the way "New conversation" reads
 * above the turn it starts. Two values, nothing else: the model, then how
 * much reasoning it was given as a short meter. Tapping either opens the
 * same two values spelled out, since a meter alone does not say "low" to
 * everyone. The decision is real (the backend's `model.routing` notice, sent
 * before the first token).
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
  const effortName = () => autoEffortName(props.decision.effort, t)
  const level = () => autoEffortLevel(props.decision.effort)
  const choice = () => {
    const label = effort()
    return label
      ? t(msg("Auto chose {{model}} · {{effort}}"), { model, effort: label })
      : t(msg("Auto chose {{model}}"), { model })
  }

  return (
    <div
      class="chat-auto-decision"
      data-testid="auto-decision-status"
      data-animate={animated ? "" : undefined}
    >
      <Popover placement="bottom-start" gutter={6} fitViewport>
        <PopoverTrigger
          class="chat-auto-decision-trigger"
          data-testid="auto-decision-trigger"
          aria-label={choice()}
        >
          <span class="chat-auto-decision-model" aria-hidden="true">
            {model}
          </span>
          <Show when={level() !== undefined}>
            <ReasoningMeter level={level()!} testId="auto-decision-effort" />
          </Show>
        </PopoverTrigger>
        <PopoverPortal>
          <PopoverContent
            class="chat-auto-decision-details v2-portal-scope"
            data-testid="auto-decision-details"
          >
            <p class="chat-auto-decision-details-title">
              {t(msg("Chosen by Auto"))}
            </p>
            <dl class="chat-auto-decision-details-list">
              <div>
                <dt>{t(msg("Model"))}</dt>
                <dd>{model}</dd>
              </div>
              <Show when={effortName()}>
                {(name) => (
                  <div>
                    <dt>{t(msg("Reasoning"))}</dt>
                    <dd>
                      <ReasoningMeter level={level() ?? 0} />
                      {name()}
                    </dd>
                  </div>
                )}
              </Show>
            </dl>
            <p class="chat-auto-decision-details-note">
              {t(
                msg(
                  "Auto picks the model and how much it reasons for each message."
                )
              )}
            </p>
          </PopoverContent>
        </PopoverPortal>
      </Popover>
      <span class="sr-only" role="status">
        {choice()}
      </span>
    </div>
  )
}

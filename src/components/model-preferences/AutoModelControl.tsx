import { type Component, createUniqueId, For, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import {
  AUTO_LEVELS,
  type AutoLevel,
  DEFAULT_AUTO_LEVEL,
} from "@/lib/autoModel"
import { SiDittoRouter } from "@/lib/brand-icons"
import { triggerHaptic, VibrationPatterns } from "@/lib/haptics"
import { cn } from "@/lib/utils"

interface AutoModelControlProps {
  /** The level Auto is set to, or undefined when a model is picked instead. */
  level: AutoLevel | undefined
  /** Called with a level to turn Auto on or change it, undefined to turn it off. */
  onChange: (level: AutoLevel | undefined) => void
  /**
   * What Auto picks a model for, when it is not a chat message: a workflow
   * step, for example. Replaces the line under the switch.
   */
  description?: string
  /**
   * Set where Auto is what runs when no model is picked (a workflow step, an
   * automation), so there is no "off" to switch to: the person leaves Auto by
   * picking a model. While Auto is on the switch then shows on and does
   * nothing, and the levels can still be changed. Chat leaves this unset: its
   * switch turns Auto off and back on.
   */
  offByPickingModel?: boolean
  /** The plan requires Auto; no manual model list is available. */
  lockedToAuto?: boolean
  /** TEE-only mode restricts Auto strictly to confidential TEE endpoints. */
  teeOnly?: boolean
  /** Access is being checked; do not allow preference writes yet. */
  disabled?: boolean
  class?: string
}

const LEVEL_LABELS = {
  quick: msg("Quick"),
  balanced: msg("Balanced"),
  thorough: msg("Thorough"),
} as const

const LEVEL_DESCRIPTIONS = {
  quick: msg(
    "Fastest replies at the lowest cost. Steps up only for hard questions."
  ),
  balanced: msg("A stronger model for everyday work. Costs more."),
  thorough: msg(
    "The strongest model for hard questions. Slowest, and costs the most."
  ),
} as const

/**
 * The Auto choice at the top of the model picker: a switch, and when it is on,
 * the one setting Auto has. Which model answered, what it cost and how long it
 * took stay on each reply's usage details; nothing here needs a model name.
 */
export const AutoModelControl: Component<AutoModelControlProps> = (props) => {
  const t = useT()
  const enabled = () => props.level !== undefined
  // On, with nothing for the switch to turn it off to.
  const heldOn = () =>
    enabled() && !!(props.offByPickingModel || props.lockedToAuto)
  // The switch is named by its visible label, so a voice-control user who
  // says "Auto" reaches it (WCAG 2.5.3); the line under it describes it.
  const labelId = createUniqueId()
  const descriptionId = createUniqueId()
  const heldOnHintId = createUniqueId()
  const choose = (level: AutoLevel | undefined) => {
    if (props.disabled) return
    triggerHaptic(VibrationPatterns.Success)
    props.onChange(level)
  }
  // The levels are one radio group: Tab reaches only the selected level, and
  // the arrow keys move to the previous or next one, wrapping, and select it
  // (WAI-ARIA radio group pattern).
  const radios: HTMLButtonElement[] = []
  const stepFor = (key: string): number => {
    if (key === "ArrowRight" || key === "ArrowDown") return 1
    if (key === "ArrowLeft" || key === "ArrowUp") return -1
    return 0
  }
  const onRadioKeyDown = (event: KeyboardEvent, index: number) => {
    const step = stepFor(event.key)
    if (step === 0) return
    event.preventDefault()
    if (props.disabled) return
    const count = AUTO_LEVELS.length
    const next = (index + step + count) % count
    radios[next]?.focus()
    choose(AUTO_LEVELS[next]!)
  }
  return (
    <div
      class={cn(
        "rounded-lg border transition-colors",
        enabled() ? "border-primary/40 bg-primary/5" : "border-border",
        props.class
      )}
      data-testid="auto-model-control"
    >
      <button
        type="button"
        role="switch"
        aria-checked={enabled() ? "true" : "false"}
        aria-labelledby={labelId}
        aria-describedby={
          heldOn() ? `${descriptionId} ${heldOnHintId}` : descriptionId
        }
        // Not `disabled`: the switch stays focusable, so focus is not lost
        // when Auto comes on, and a screen reader still reads it as on.
        aria-disabled={heldOn() || props.disabled ? "true" : undefined}
        onClick={(event) => {
          if (heldOn() || props.disabled) return
          // Turning Auto off removes the level buttons. Where a click does not
          // focus a button (Safari), focus would be left on one of them and
          // then lost; put it on the switch first.
          event.currentTarget.focus()
          choose(enabled() ? undefined : DEFAULT_AUTO_LEVEL)
        }}
        class={cn(
          "flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          heldOn() && "cursor-default"
        )}
      >
        <span class="flex min-w-0 items-center gap-2.5">
          <span
            class={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-md transition-colors",
              enabled()
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground"
            )}
          >
            <SiDittoRouter class="h-4 w-4" aria-hidden="true" />
          </span>
          <span class="min-w-0">
            <span
              id={labelId}
              class="flex items-center gap-2 text-sm font-medium"
            >
              <span>
                <T>Auto</T>
              </span>
              <Show when={props.teeOnly}>
                <span class="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  <T>TEE only</T>
                </span>
              </Show>
            </span>
            <span
              id={descriptionId}
              class="block truncate text-[11px] text-muted-foreground"
            >
              <Show
                when={props.description}
                fallback={
                  <Show
                    when={props.teeOnly}
                    fallback={<T>Ditto picks the model for each message</T>}
                  >
                    <T>Ditto picks a confidential TEE model for each message</T>
                  </Show>
                }
              >
                {props.description}
              </Show>
            </span>
          </span>
        </span>
        <span
          aria-hidden="true"
          class={cn(
            "inline-flex h-5 w-9 shrink-0 items-center rounded-full border-2 border-transparent transition-colors",
            enabled() ? "bg-primary" : "bg-muted-foreground/40",
            heldOn() && "opacity-50"
          )}
        >
          <span
            class={cn(
              "block h-4 w-4 rounded-full bg-background shadow-lg transition-transform",
              enabled() ? "translate-x-4" : "translate-x-0"
            )}
          />
        </span>
      </button>
      <Show when={props.level}>
        {(level) => (
          <div class="px-3 pb-3">
            <div
              role="radiogroup"
              aria-label={t(msg("How Auto chooses"))}
              class="grid grid-cols-3 gap-1 rounded-md bg-muted/50 p-1"
            >
              <For each={AUTO_LEVELS}>
                {(option, index) => (
                  <button
                    ref={(el) => {
                      radios[index()] = el
                    }}
                    type="button"
                    role="radio"
                    aria-disabled={props.disabled ? "true" : undefined}
                    aria-checked={level() === option ? "true" : "false"}
                    tabindex={level() === option ? 0 : -1}
                    onClick={() => {
                      if (level() !== option) choose(option)
                    }}
                    onKeyDown={(event) => onRadioKeyDown(event, index())}
                    class={cn(
                      "min-h-9 rounded px-2 text-xs font-medium transition-colors",
                      "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      level() === option
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {t(LEVEL_LABELS[option])}
                  </button>
                )}
              </For>
            </div>
            <p class="mt-2 text-[11px] leading-snug text-muted-foreground">
              {t(LEVEL_DESCRIPTIONS[level()])}
            </p>
            <Show when={props.offByPickingModel || props.lockedToAuto}>
              <p
                id={heldOnHintId}
                class="mt-2 text-[11px] leading-snug text-muted-foreground"
              >
                <Show
                  when={props.lockedToAuto}
                  fallback={
                    <T>To use one model every time, pick it from the list.</T>
                  }
                >
                  <T>Auto stays enabled on your plan.</T>
                </Show>
              </p>
            </Show>
            <details class="mt-2 text-[11px] leading-snug text-muted-foreground">
              <summary class="cursor-pointer rounded font-medium hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <T>How Auto works</T>
              </summary>
              <ul class="mt-1.5 list-disc space-y-1 pl-4">
                <li>
                  <T>
                    Ditto reads each message, judges how demanding it is, and
                    answers with the fastest model that can handle it.
                  </T>
                </li>
                <li>
                  <T>
                    Quick keeps to fast models and steps up only for hard
                    questions. Balanced uses a stronger model for everyday work.
                    Thorough adds the strongest model for hard questions.
                  </T>
                </li>
                <li>
                  <T>
                    A conversation stays on a stronger model for a few minutes
                    once it has moved up, so replies do not switch models
                    mid-thought.
                  </T>
                </li>
                <li>
                  <T>
                    You pay for the model that answered. Each reply shows which
                    model Auto picked; open its cost line for the reason, the
                    cost and the time.
                  </T>
                </li>
                <Show when={props.teeOnly}>
                  <li>
                    <T>
                      TEE-only mode is active. Your chat answers come only from
                      TEE models. Other features, such as building memories,
                      safety checks, search, web search, Live voice, typing
                      suggestions, and turning a chat into a workflow, may use
                      other providers.
                    </T>
                  </li>
                </Show>
                <Show when={!props.lockedToAuto}>
                  <li>
                    <T>
                      Auto only uses models your plan and region allow. Pick a
                      model from the list to turn Auto off.
                    </T>
                  </li>
                </Show>
              </ul>
            </details>
          </div>
        )}
      </Show>
    </div>
  )
}

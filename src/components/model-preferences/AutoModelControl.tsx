import { Check } from "lucide-solid"
import { type Component, createUniqueId, For, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import {
  AUTO_LEVEL_NAMES,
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
  /**
   * The level Auto goes back to when something else answers for now (Fusion)
   * but Auto is still what is saved.
   */
  savedLevel?: AutoLevel
  /**
   * Called with the level to run Auto at. There is no "off": the person leaves
   * Auto by picking a model.
   */
  onChange: (level: AutoLevel) => void
  /**
   * Called after a click on Auto or on a level, also one already chosen, so a
   * picker can close on one tap. Moving between levels with the arrow keys is
   * not a final choice and does not call it.
   */
  onPick?: () => void
  /**
   * What Auto picks a model for, when it is not a chat message: a workflow
   * step, for example. Replaces the line under the name.
   */
  description?: string
  /** The plan requires Auto; no manual model list is available. */
  lockedToAuto?: boolean
  /** TEE-only mode restricts Auto strictly to confidential TEE endpoints. */
  teeOnly?: boolean
  /** Access is being checked; do not allow preference writes yet. */
  disabled?: boolean
  /** Leave out the explanations, where the model list should stay in view. */
  compact?: boolean
  class?: string
}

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
 * The Auto choice at the top of the model picker: one tap on Auto, or straight
 * on the level it should run at. Which model answered, what it cost and how
 * long it took stay on each reply's usage details; nothing here needs a model
 * name.
 */
export const AutoModelControl: Component<AutoModelControlProps> = (props) => {
  const t = useT()
  const enabled = () => props.level !== undefined
  // The button is named by its visible label, so a voice-control user who
  // says "Auto" reaches it (WCAG 2.5.3); the line under it describes it.
  const labelId = createUniqueId()
  const descriptionId = createUniqueId()
  const startLevel = () => props.level ?? props.savedLevel ?? DEFAULT_AUTO_LEVEL
  const choose = (level: AutoLevel) => {
    if (props.disabled || props.level === level) return
    triggerHaptic(VibrationPatterns.Success)
    props.onChange(level)
  }
  const pick = (level: AutoLevel) => {
    if (props.disabled) return
    choose(level)
    props.onPick?.()
  }
  // The levels are one radio group: Tab reaches only the selected level (the
  // default one while Auto is not in use), and the arrow keys move to the
  // previous or next one, wrapping, and select it (WAI-ARIA radio group
  // pattern).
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
        data-auto-option
        aria-pressed={enabled() ? "true" : "false"}
        aria-labelledby={labelId}
        aria-describedby={descriptionId}
        // Not `disabled`: it stays focusable, so focus is not lost when access
        // is checked again.
        aria-disabled={props.disabled ? "true" : undefined}
        onClick={() => pick(startLevel())}
        class={cn(
          "flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          props.disabled ? "cursor-default" : "hover:bg-primary/5"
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
              class="block text-[11px] leading-snug wrap-anywhere text-muted-foreground"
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
        <Show when={enabled()}>
          <Check class="size-4 shrink-0" aria-hidden="true" />
        </Show>
      </button>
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
                aria-checked={props.level === option ? "true" : "false"}
                title={t(LEVEL_DESCRIPTIONS[option])}
                tabindex={startLevel() === option ? 0 : -1}
                onClick={() => pick(option)}
                onKeyDown={(event) => onRadioKeyDown(event, index())}
                class={cn(
                  "min-h-9 rounded px-2 text-xs font-medium transition-colors",
                  "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  props.level === option
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {t(AUTO_LEVEL_NAMES[option])}
              </button>
            )}
          </For>
        </div>
        <Show when={props.level}>
          {(level) => (
            <>
              <p class="mt-2 text-[11px] leading-snug text-muted-foreground">
                {t(LEVEL_DESCRIPTIONS[level()])}
              </p>
              <Show when={!props.compact}>
                <p class="mt-2 text-[11px] leading-snug text-muted-foreground">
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
              {/* TEE-only mode keeps its explanation everywhere: it says which
                  features may still use other providers. */}
              <Show when={!props.compact || props.teeOnly}>
                <details class="mt-2 text-[11px] leading-snug text-muted-foreground">
                  <summary class="cursor-pointer rounded font-medium hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                    <T>How Auto works</T>
                  </summary>
                  <ul class="mt-1.5 list-disc space-y-1 pl-4">
                    <li>
                      <T>
                        Ditto reads each message, judges how demanding it is,
                        and answers with the fastest model that can handle it.
                      </T>
                    </li>
                    <li>
                      <T>
                        Quick keeps to fast models and steps up only for hard
                        questions. Balanced uses a stronger model for everyday
                        work. Thorough adds the strongest model for hard
                        questions.
                      </T>
                    </li>
                    <li>
                      <T>
                        A conversation stays on a stronger model for a few
                        minutes once it has moved up, so replies do not switch
                        models mid-thought.
                      </T>
                    </li>
                    <li>
                      <T>
                        You pay for the model that answered. Each reply shows
                        which model Auto picked; open its cost line for the
                        reason, the cost and the time.
                      </T>
                    </li>
                    <Show when={props.teeOnly}>
                      <li>
                        <T>
                          TEE-only mode is active. Your chat answers come only
                          from TEE models. Other features, such as building
                          memories, safety checks, search, web search, Live
                          voice, and turning a chat into a workflow, may use
                          other providers.
                        </T>
                      </li>
                    </Show>
                    <Show when={!props.lockedToAuto}>
                      <li>
                        <T>
                          Auto only uses models your plan and region allow. Pick
                          a model from the list to turn Auto off.
                        </T>
                      </li>
                    </Show>
                  </ul>
                </details>
              </Show>
            </>
          )}
        </Show>
      </div>
    </div>
  )
}

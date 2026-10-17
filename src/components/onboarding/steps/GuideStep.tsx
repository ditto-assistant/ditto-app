import {
  Bot,
  Brain,
  Check,
  Layers,
  MessageSquare,
  MessagesSquare,
  Workflow,
} from "lucide-solid"
import { createSignal, For, type JSX, Show } from "solid-js"
import StepFrame from "@/components/onboarding/StepFrame"
import {
  type ConceptID,
  CONCEPTS,
  GOALS,
  type GoalID,
} from "@/components/onboarding/conceptGuide"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

const CONCEPT_ICONS: Record<
  ConceptID,
  (props: { class?: string }) => JSX.Element
> = {
  space: Layers,
  agent: Bot,
  chat: MessageSquare,
  memory: Brain,
  workflow: Workflow,
  "connected-chat": MessagesSquare,
}

/**
 * "How Ditto fits together" — one screen that names every building block,
 * shows what lives inside a Space, and answers "what should I create?" before
 * the person creates anything. Nothing here is saved beyond having seen it:
 * the goal picker only points at a starting structure.
 */
export default function GuideStep(props: {
  eyebrow: JSX.Element
  onDone: () => void
  onSkip: () => void
}) {
  const t = useT()
  const [goal, setGoal] = createSignal<GoalID | null>(null)
  const picked = () => GOALS.find((option) => option.id === goal())

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={<T>How Ditto fits together</T>}
      lede={
        <T>
          A quick map of the pieces you'll see, so you know where things go
          before you make anything. You can start with none of them — just chat.
        </T>
      }
      primary={{
        label: <T>Got it</T>,
        onClick: props.onDone,
        testId: "onboarding-guide-continue",
      }}
      tertiary={{ label: <T>Skip for now</T>, onClick: props.onSkip }}
    >
      <ul
        class="space-y-2"
        aria-label={t(msg("Ditto's building blocks"))}
        data-testid="onboarding-guide-concepts"
      >
        <For each={CONCEPTS}>
          {(concept) => {
            const Icon = CONCEPT_ICONS[concept.id]
            const highlighted = () => picked()?.concept === concept.id
            return (
              <li
                data-concept={concept.id}
                data-highlighted={highlighted() ? "true" : undefined}
                class={cn(
                  "flex gap-3 rounded-xl border border-border p-4 transition-colors",
                  concept.insideSpace && "ml-6 sm:ml-10",
                  highlighted() && "border-foreground bg-muted/40"
                )}
              >
                <span
                  class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted"
                  aria-hidden="true"
                >
                  <Icon class="h-4 w-4" />
                </span>
                <span class="min-w-0">
                  <span class="block text-sm font-semibold">
                    {t(concept.name)}
                    <Show when={concept.insideSpace}>
                      <span class="ml-2 text-xs font-normal text-muted-foreground">
                        <T>inside a Space</T>
                      </span>
                    </Show>
                  </span>
                  <span class="mt-1 block text-sm leading-6 text-muted-foreground">
                    {t(concept.summary)}
                  </span>
                  <span class="mt-1 block text-xs italic text-muted-foreground">
                    {t(concept.example)}
                  </span>
                </span>
              </li>
            )
          }}
        </For>
      </ul>

      <section class="mt-10" aria-labelledby="onboarding-guide-goal-heading">
        <h2
          id="onboarding-guide-goal-heading"
          class="text-lg font-semibold tracking-tight"
        >
          <T>What should I create?</T>
        </h2>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>Pick what you want to do first.</T>
        </p>
        <div
          role="radiogroup"
          aria-labelledby="onboarding-guide-goal-heading"
          class="mt-4 grid gap-2 sm:grid-cols-2"
        >
          <For each={GOALS}>
            {(option) => {
              const checked = () => goal() === option.id
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={checked()}
                  data-goal={option.id}
                  class={cn(
                    "flex min-h-11 items-center gap-3 rounded-xl border border-border px-4 py-3 text-left text-sm transition-colors",
                    "hover:border-foreground/30 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    checked() && "border-foreground bg-muted/40"
                  )}
                  onClick={() => setGoal(option.id)}
                >
                  <span
                    class={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border",
                      checked() &&
                        "border-foreground bg-foreground text-background"
                    )}
                    aria-hidden="true"
                  >
                    <Show when={checked()}>
                      <Check class="h-3 w-3" />
                    </Show>
                  </span>
                  {t(option.label)}
                </button>
              )
            }}
          </For>
        </div>
        <p
          class="mt-4 min-h-12 rounded-xl bg-muted/40 px-4 py-3 text-sm leading-6"
          aria-live="polite"
          data-testid="onboarding-guide-recommendation"
        >
          <Show
            when={picked()}
            fallback={
              <T>
                Not sure yet? Start by chatting with Main. You can add Spaces,
                agents and workflows whenever you need them.
              </T>
            }
          >
            {(option) => t(option().recommendation)}
          </Show>
        </p>
      </section>
    </StepFrame>
  )
}

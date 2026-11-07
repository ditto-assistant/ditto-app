import { Loader2 } from "lucide-solid"
import { Show } from "solid-js"
import GateUpdateNotice from "@/components/onboarding/GateUpdateNotice"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

export type StepAction = {
  label: JSX.Element
  onClick: () => void
  disabled?: boolean
  busy?: boolean
  variant?: "default" | "ghost" | "outline" | "destructive"
  testId?: string
}

/**
 * The frame every onboarding step shares: an eyebrow, one heading, one lede,
 * the step's own content, and an action row that stays reachable at the bottom
 * of the viewport on small screens. Keeping every step in one frame is what
 * makes the flow read as one product instead of a stack of dialogs.
 */
export default function StepFrame(props: {
  eyebrow?: JSX.Element
  title: JSX.Element
  lede?: JSX.Element
  children?: JSX.Element
  primary?: StepAction
  secondary?: StepAction
  /** A quiet link-style action on the far side, e.g. "Skip for now". */
  tertiary?: StepAction
  footnote?: JSX.Element
  class?: string
}) {
  return (
    <section
      class={cn("onboarding-step flex min-h-full flex-col", props.class)}
      aria-labelledby="onboarding-step-title"
    >
      {/* /onboarding renders without the shell, so its notification bell and
          the Update button in it are not on screen here (DITTO-2140). */}
      <GateUpdateNotice class="mb-6" />
      <header class="mb-8">
        <Show when={props.eyebrow}>
          <p class="mb-3 text-sm font-medium text-muted-foreground">
            {props.eyebrow}
          </p>
        </Show>
        <h1
          id="onboarding-step-title"
          tabindex={-1}
          class="text-balance text-3xl font-semibold tracking-tight outline-none sm:text-4xl"
        >
          {props.title}
        </h1>
        <Show when={props.lede}>
          <p class="mt-3 max-w-[60ch] text-pretty text-base leading-7 text-muted-foreground">
            {props.lede}
          </p>
        </Show>
      </header>

      <div class="flex-1">{props.children}</div>

      <Show when={props.primary || props.secondary || props.tertiary}>
        {/* Sticky at every width: long steps (the terms, the app list) must
            never hide the one button that moves setup forward. */}
        <div class="onboarding-actions sticky bottom-0 -mx-4 mt-10 border-t border-border bg-background/95 px-4 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/85 sm:-mx-10 sm:px-10">
          <div class="flex flex-col-reverse gap-3 sm:flex-row sm:items-center">
            <Show when={props.tertiary}>
              {(action) => (
                <button
                  type="button"
                  class="min-h-11 rounded-md px-2 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground underline hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:mr-auto"
                  onClick={() => action().onClick()}
                  disabled={action().disabled}
                  data-testid={action().testId}
                >
                  {action().label}
                </button>
              )}
            </Show>
            <div class="flex flex-col-reverse gap-3 sm:ml-auto sm:flex-row">
              <Show when={props.secondary}>
                {(action) => (
                  <Button
                    type="button"
                    size="lg"
                    variant={action().variant ?? "outline"}
                    class="min-h-11 w-full sm:w-auto"
                    onClick={() => action().onClick()}
                    disabled={action().disabled || action().busy}
                    data-testid={action().testId}
                  >
                    {action().label}
                  </Button>
                )}
              </Show>
              <Show when={props.primary}>
                {(action) => (
                  <Button
                    type="button"
                    size="lg"
                    variant={action().variant ?? "default"}
                    class="min-h-11 w-full sm:w-auto sm:min-w-40"
                    onClick={() => action().onClick()}
                    disabled={action().disabled || action().busy}
                    aria-busy={action().busy ? "true" : "false"}
                    data-testid={action().testId}
                  >
                    <Show when={action().busy}>
                      <Loader2
                        class="mr-2 h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                    </Show>
                    {action().label}
                  </Button>
                )}
              </Show>
            </div>
          </div>
          <Show when={props.footnote}>
            <p class="mt-3 text-xs leading-5 text-muted-foreground">
              {props.footnote}
            </p>
          </Show>
        </div>
      </Show>
    </section>
  )
}

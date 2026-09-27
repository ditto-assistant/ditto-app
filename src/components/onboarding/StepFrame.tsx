import { ChevronDown, Loader2 } from "lucide-solid"
import { createSignal, type JSX, onCleanup, onMount, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { T } from "@/i18n"
import { cn } from "@/lib/utils"

export type StepAction = {
  label: JSX.Element
  onClick: () => void
  disabled?: boolean
  busy?: boolean
  variant?: "default" | "ghost" | "outline" | "destructive"
  testId?: string
  /** Shown beside the action while it is disabled: what unlocks it. */
  hint?: JSX.Element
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
  /** Pinned in the action bar above the buttons, e.g. the Terms agreement. */
  actionsLead?: JSX.Element
  class?: string
}) {
  let section: HTMLElement | undefined
  let scroller: HTMLElement | null = null
  // Whether the step continues below the fold. On a phone the action bar
  // covers the bottom of the page, so without a cue nothing says it scrolls.
  const [moreBelow, setMoreBelow] = createSignal(false)
  const measure = () => {
    if (!scroller) return
    const rest =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    setMoreBelow(rest > 24)
  }
  onMount(() => {
    scroller = section?.closest<HTMLElement>("[data-onboarding-scroll]") ?? null
    if (!scroller) return
    const target = scroller
    target.addEventListener("scroll", measure, { passive: true })
    const resize =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure)
    resize?.observe(target)
    if (section) resize?.observe(section)
    measure()
    onCleanup(() => {
      target.removeEventListener("scroll", measure)
      resize?.disconnect()
    })
  })
  const scrollDown = () =>
    scroller?.scrollBy({
      top: Math.round(scroller.clientHeight * 0.7),
      behavior: "smooth",
    })

  return (
    <section
      ref={section}
      class={cn("onboarding-step flex flex-1 flex-col", props.class)}
      aria-labelledby="onboarding-step-title"
    >
      <header class="mb-8">
        <Show when={props.eyebrow}>
          <p class="mb-3 text-sm font-medium text-muted-foreground">
            {props.eyebrow}
          </p>
        </Show>
        <h1
          id="onboarding-step-title"
          tabIndex={-1}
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
        <div
          class={cn(
            "onboarding-actions sticky bottom-0 z-10 -mx-4 mt-8 border-t border-border bg-background px-4 pb-4 sm:-mx-10 sm:px-10",
            // Room for the lower half of the "More below" pill.
            moreBelow() ? "pt-6" : "pt-4"
          )}
        >
          <Show when={moreBelow()}>
            <div
              class="pointer-events-none absolute inset-x-0 bottom-full h-16 bg-linear-to-t from-background from-35% via-background/80 to-transparent"
              data-onboarding-more
            >
              {/* Straddles the bar's top edge so it covers as little of the
                  text above as possible. */}
              <button
                type="button"
                class="onboarding-more pointer-events-auto absolute bottom-0 left-1/2 inline-flex min-h-8 -translate-x-1/2 translate-y-1/2 items-center gap-1.5 rounded-full border border-border bg-background px-3.5 text-xs font-medium text-foreground shadow-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={scrollDown}
              >
                <T>More below</T>
                <ChevronDown class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </Show>
          <Show when={props.actionsLead}>
            <div class="mb-3">{props.actionsLead}</div>
          </Show>
          <Show when={props.primary?.disabled && props.primary.hint}>
            <p
              class="mb-3 text-sm text-muted-foreground sm:text-right"
              data-onboarding-hint
            >
              {props.primary?.hint}
            </p>
          </Show>
          <div class="flex flex-col-reverse gap-3 sm:flex-row sm:items-center">
            <Show when={props.tertiary}>
              {(action) => (
                <button
                  type="button"
                  class="min-h-11 rounded-md px-2 text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:mr-auto"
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
                    // A disabled primary is drawn outlined, not as a dimmer
                    // shade of the filled button: the two read alike on the
                    // dark theme.
                    variant={
                      action().variant ??
                      (action().disabled && !action().busy
                        ? "outline"
                        : "default")
                    }
                    class={cn(
                      "min-h-11 w-full sm:w-auto sm:min-w-40",
                      action().disabled &&
                        !action().busy &&
                        "disabled:opacity-60",
                      (action().variant === "outline" ||
                        (!action().variant &&
                          action().disabled &&
                          !action().busy)) &&
                        "border-2 border-foreground/40 dark:border-foreground/40"
                    )}
                    onClick={() => action().onClick()}
                    disabled={action().disabled || action().busy}
                    aria-busy={action().busy}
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

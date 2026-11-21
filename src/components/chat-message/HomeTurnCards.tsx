import { For, Show } from "solid-js"
import { LayoutDashboard } from "lucide-solid"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import type { HomeTurnRecord } from "@/lib/homeSession"

/**
 * A question asked on Home, as Main's chat shows it (DITTO-3053): the answer
 * as the cards Home drew, not as a wall of text. Written cards (a brief, a
 * list) carry their own words. A card drawn from live data (a calendar, a
 * chart, photos) keeps only its recipe, never the rows, so here it names
 * itself and opens Home, where it is fetched again.
 */
export default function HomeTurnCards(props: { record: HomeTurnRecord }) {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const plan = () => props.record.plan
  // A message that repeats a card's body is shown once, in the card.
  const showMessage = () =>
    !plan().panels.some((panel) => panel.body === plan().message)
  return (
    <section
      class="flex w-full flex-col gap-3"
      aria-label={t(msg("Answered on Home"))}
      data-home-turn-cards
    >
      <p class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <LayoutDashboard size={14} aria-hidden="true" />
        {t(msg("Answered on Home"))}
      </p>
      <Show when={showMessage()}>
        <MarkdownRenderer>{plan().message}</MarkdownRenderer>
      </Show>
      <div class="grid gap-3 sm:grid-cols-2">
        <For each={plan().panels} keyed={(panel) => panel.id}>
          {(panel) => (
            <article
              class="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card p-4"
              data-home-turn-card={panel().layout}
            >
              <h3 class="text-sm font-semibold leading-snug">
                {panel().title}
              </h3>
              <Show
                when={panel().body}
                fallback={
                  <button
                    type="button"
                    class="inline-flex min-h-11 items-center self-start rounded-full px-3 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    onClick={() => surfaces.openChatDirectory()}
                  >
                    {t(msg("See it on Home"))}
                  </button>
                }
              >
                {(body) => (
                  <div class="text-sm text-muted-foreground">
                    <MarkdownRenderer>{body()}</MarkdownRenderer>
                  </div>
                )}
              </Show>
            </article>
          )}
        </For>
      </div>
    </section>
  )
}

import { For, Show } from "solid-js"
import { LayoutDashboard } from "lucide-solid"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { msg, useT } from "@/i18n"
import type { HomeTurnRecord } from "@/lib/homeTurnCard"

/**
 * Historical Home-turn cards stored in Main's chat (DITTO-3053): renders the
 * saved answer and written card bodies cleanly inside the feed.
 */
export default function HomeTurnCards(props: { record: HomeTurnRecord }) {
  const t = useT()
  const plan = () => props.record.plan
  // A message that repeats a card's body is shown once, in the card.
  const showMessage = () =>
    Boolean(plan().message) &&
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
                  <p class="text-sm text-muted-foreground">
                    {t(msg("This card showed live data on Home"))}
                  </p>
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

import { createMemo, createSignal, For, Show } from "solid-js"
import { ArrowRight } from "lucide-solid"
import {
  TWO_SELVES_FLAG,
  type TwoSelvesSubject,
  TwoSelvesSuggestionsSchema,
  twoSelvesSuggestionsURL,
} from "@/api/twoSelves"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useFeature } from "@/hooks/useFeatures"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { msg, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"
import { TwoSelvesSheet } from "./TwoSelvesSheet"
import { monthYear } from "./twoSelvesModel"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"

/**
 * Home entry for Two Selves: the subject where Ditto saw the person's stance
 * move, as a then-vs-now pair, plus the other candidates and a free topic.
 * Hidden when the flag is off or there is nothing to suggest.
 */
export default function TwoSelvesCard() {
  const t = useT()
  const { viewMemory } = useMemoryViewer()
  const enabled = useFeature(TWO_SELVES_FLAG)
  const graph = useActiveGraphState()
  const kgID = () => (graph().ready ? graph().kgID || undefined : undefined)
  const suggestions = useDittoQuery({
    queryKey: () => ["two-selves", "suggestions", kgID() ?? "main"],
    url: () => twoSelvesSuggestionsURL(kgID()),
    schema: TwoSelvesSuggestionsSchema,
    enabled: () => enabled() && graph().ready,
    staleTime: 6 * 60 * 60_000,
    retry: false,
  })
  const items = createMemo(() => queryData(suggestions)?.suggestions ?? [])
  const [selected, setSelected] = createSignal(0)
  const lead = createMemo(() => items()[selected()] ?? items()[0])
  const [subject, setSubject] = createSignal<TwoSelvesSubject | null>(null)
  const [open, setOpen] = createSignal(false)
  const [topic, setTopic] = createSignal("")

  const openDuel = (next: TwoSelvesSubject) => {
    setSubject(next)
    setOpen(true)
  }

  return (
    <Show when={enabled() && items().length > 0}>
      <section
        class="mt-9"
        aria-labelledby="home-two-selves-title"
        data-testid="home-two-selves"
      >
        <div class="mb-4 flex items-baseline justify-between gap-3">
          <h2
            id="home-two-selves-title"
            class="text-xl font-semibold tracking-tight"
          >
            {t(msg("Two selves"))}
          </h2>
          <span class="text-xs text-muted-foreground">
            {t(msg("Your past self has receipts"))}
          </span>
        </div>
        <div class="overflow-hidden rounded-[22px] border border-border/70 bg-card/50">
          <Show when={lead()}>
            {(s) => (
              <button
                type="button"
                class={cn(
                  "group block w-full p-5 text-left transition-colors hover:bg-muted/40",
                  focus
                )}
                data-testid="home-two-selves-lead"
                onClick={() =>
                  openDuel({ subjectId: s().subjectId, topic: s().topic })
                }
              >
                <p class="text-lg font-bold tracking-tight text-pretty sm:text-xl">
                  {s().headline}
                </p>
                <p class="mt-0.5 text-sm text-muted-foreground">
                  {t(msg("Want to hear both sides?"))}
                </p>
                <div class="mt-4 grid grid-cols-[1fr_auto_1fr] items-stretch gap-2 sm:gap-3">
                  <div class="rounded-2xl rounded-bl-md border border-dashed border-muted-foreground/50 bg-muted/50 px-3.5 py-3">
                    <p class="text-[11px] font-semibold text-muted-foreground tabular-nums">
                      {t(msg("You, {{when}}"), { when: monthYear(s().from) })}
                    </p>
                    <p class="mt-1 text-sm leading-snug text-pretty">
                      {s().pastStance}
                    </p>
                  </div>
                  <span
                    class="self-center text-xs font-semibold text-muted-foreground"
                    aria-hidden="true"
                  >
                    {t(msg("vs"))}
                  </span>
                  <div class="rounded-2xl rounded-br-md bg-foreground px-3.5 py-3 text-background">
                    <p class="text-[11px] font-semibold tabular-nums opacity-70">
                      {t(msg("You, {{when}}"), { when: monthYear(s().to) })}
                    </p>
                    <p class="mt-1 text-sm leading-snug text-pretty">
                      {s().presentStance}
                    </p>
                  </div>
                </div>
                <span class="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-foreground px-4 text-sm font-semibold text-background">
                  {t(msg("Hear both sides"))}
                  <ArrowRight
                    size={15}
                    aria-hidden="true"
                    class="transition-transform duration-150 group-hover:translate-x-0.5"
                  />
                </span>
              </button>
            )}
          </Show>
          <div class="flex flex-wrap items-center gap-2 border-t border-border/70 px-5 py-3.5">
            <Show when={items().length > 1}>
              <span class="mr-1 text-xs text-muted-foreground">
                {t(msg("Also changed:"))}
              </span>
              <For each={items()}>
                {(item) => (
                  <Show when={item.subjectId !== lead()?.subjectId}>
                    <button
                      type="button"
                      class={cn(
                        "min-h-11 rounded-full border border-border bg-background px-3 text-xs font-medium transition-colors hover:bg-muted",
                        focus
                      )}
                      data-testid="home-two-selves-topic"
                      onClick={() =>
                        setSelected(
                          items().findIndex(
                            (s) => s.subjectId === item.subjectId
                          )
                        )
                      }
                    >
                      {item.topic}
                    </button>
                  </Show>
                )}
              </For>
            </Show>
            <form
              class="ml-auto flex min-w-0 basis-full items-center gap-2 sm:basis-auto"
              onSubmit={(e) => {
                e.preventDefault()
                const text = topic().trim()
                if (text) openDuel({ topic: text })
              }}
            >
              <label class="min-w-0 flex-1">
                <span class="sr-only">
                  {t(msg("Pick a topic to hear both sides"))}
                </span>
                <input
                  type="text"
                  maxlength={80}
                  class={cn(
                    "h-11 w-full min-w-0 rounded-full border border-border bg-background px-3 text-xs placeholder:text-muted-foreground sm:w-44",
                    focus
                  )}
                  placeholder={t(msg("Or name a topic"))}
                  onInput={(e) => setTopic(e.currentTarget.value)}
                  data-testid="home-two-selves-input"
                />
              </label>
              <button
                type="submit"
                class={cn(
                  "flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-background transition-colors hover:bg-muted disabled:opacity-50",
                  focus
                )}
                aria-label={t(msg("Hear both sides"))}
                disabled={!topic().trim()}
              >
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
        <TwoSelvesSheet
          open={open()}
          subject={subject()}
          kgID={kgID()}
          onClose={() => setOpen(false)}
          onOpenMemory={(pairID) => {
            setOpen(false)
            void viewMemory(pairID)
          }}
        />
      </section>
    </Show>
  )
}

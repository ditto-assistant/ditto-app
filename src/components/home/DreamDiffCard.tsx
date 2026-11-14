import { useQueryClient } from "@tanstack/solid-query"
import { createMemo, createSignal, For, Show } from "solid-js"
import { ArrowRight, Moon, Sparkles } from "lucide-solid"
import {
  type DreamDiffChangeset,
  type DreamDiffItem,
  DreamDiffResponseSchema,
  dreamDiffURL,
  runDreamDiff,
  withDecidedItem,
} from "@/api/dreamDiff"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"
import { DreamDiffSheet } from "./DreamDiffSheet"
import {
  decidedCount,
  diffSign,
  pendingCounts,
  ranLastNight,
} from "./dreamDiffModel"

export const FLAG_DREAM_DIFF = "dream_diff"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"

/**
 * Home's morning card for Dream Diff: what the night shift proposes for the
 * person's memory, and the way into reviewing it. Nothing changes from here;
 * every change is decided in the sheet.
 */
export default function DreamDiffCard(props: { graphId?: string }) {
  const t = useT()
  const auth = useAuth()
  const client = useQueryClient()
  const enabled = useFeature(FLAG_DREAM_DIFF)
  const [open, setOpen] = createSignal(false)
  const [running, setRunning] = createSignal(false)
  // A run that found nothing says so; otherwise the tap looks ignored.
  const [clean, setClean] = createSignal(false)

  const key = () => ["dream-diff", props.graphId ?? ""]
  const query = useDittoQuery({
    queryKey: key,
    url: () => dreamDiffURL(props.graphId),
    schema: DreamDiffResponseSchema,
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
  })
  const changeset = () => queryData(query)?.changeset ?? null
  const loaded = () => enabled() && query.isSuccess

  const setChangeset = (next: DreamDiffChangeset | null) =>
    client.setQueryData([...key(), auth.user()?.uid], { changeset: next })

  const onDecided = (item: DreamDiffItem) => {
    const current = changeset()
    if (current) setChangeset(withDecidedItem(current, item))
  }

  const run = async () => {
    if (running()) return
    setRunning(true)
    try {
      const res = await runDreamDiff(props.graphId)
      // An empty run keeps the invite: an empty changeset would hide the card.
      if (res.changeset?.items.length) {
        setChangeset(res.changeset)
        setOpen(true)
      } else {
        setClean(true)
      }
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't review your memory")),
      })
    } finally {
      setRunning(false)
    }
  }

  const counts = createMemo(() => {
    const cs = changeset()
    return cs ? pendingCounts(cs) : null
  })

  // "4 merges, 2 contradictions, 3 stale facts and 2 preferences"
  const summary = () => {
    const c = counts()
    if (!c) return ""
    const parts = [
      c.merge === 1
        ? t(msg("1 merge"))
        : c.merge
          ? t(msg("{{count}} merges"), { count: c.merge })
          : "",
      c.contradiction === 1
        ? t(msg("1 contradiction"))
        : c.contradiction
          ? t(msg("{{count}} contradictions"), { count: c.contradiction })
          : "",
      c.stale === 1
        ? t(msg("1 stale fact"))
        : c.stale
          ? t(msg("{{count}} stale facts"), { count: c.stale })
          : "",
      c.promote === 1
        ? t(msg("1 preference"))
        : c.promote
          ? t(msg("{{count}} preferences"), { count: c.promote })
          : "",
    ].filter(Boolean)
    if (parts.length <= 1) return parts[0] ?? ""
    return t(msg("{{list}} and {{last}}"), {
      list: parts.slice(0, -1).join(", "),
      last: parts.at(-1)!,
    })
  }

  const preview = createMemo(() =>
    (changeset()?.items ?? [])
      .filter((item) => item.status === "pending")
      .slice(0, 3)
  )

  const lead = () => {
    const cs = changeset()
    if (!cs) return ""
    return ranLastNight(cs.createdAt)
      ? t(msg("While you slept"))
      : t(msg("Since your last review"))
  }

  return (
    <Show when={loaded()}>
      <Show
        when={changeset()}
        fallback={
          <section
            aria-label={t(msg("Night shift"))}
            class="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-border/70 bg-card/50 px-5 py-4"
            data-testid="dream-diff-invite"
          >
            <div class="flex min-w-0 items-center gap-3">
              <span class="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                <Moon size={17} aria-hidden="true" />
              </span>
              <div class="min-w-0">
                <p class="text-sm font-semibold">{t(msg("Night shift"))}</p>
                <p class="text-sm text-muted-foreground" aria-live="polite">
                  {clean()
                    ? t(
                        msg(
                          "All tidy. Ditto found no duplicates, contradictions or stale facts to suggest this time."
                        )
                      )
                    : t(
                        msg(
                          "Ditto looks for duplicates, contradictions and stale facts. Nothing changes until you approve it."
                        )
                      )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void run()}
              disabled={running() || clean()}
              class={`inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-4 text-sm font-semibold transition-colors hover:bg-muted disabled:opacity-60 ${focus}`}
            >
              <Moon
                size={15}
                aria-hidden="true"
                class={running() ? "animate-pulse" : ""}
              />
              {running()
                ? t(msg("Reading your memories"))
                : clean()
                  ? t(msg("Checked"))
                  : t(msg("Tidy my memory"))}
            </button>
          </section>
        }
      >
        {(cs) => (
          <Show when={cs().pending > 0 || open()}>
            <section
              aria-label={t(msg("Night shift"))}
              data-testid="dream-diff-card"
              class="relative mb-5 overflow-hidden rounded-[24px] border border-border bg-card p-5 sm:p-6"
            >
              <div class="grid gap-5 min-[850px]:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] min-[850px]:items-center">
                <div class="min-w-0">
                  <p class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <Moon size={14} aria-hidden="true" />
                    {t(msg("Night shift"))}
                  </p>
                  <h2 class="mt-2 text-xl font-semibold leading-6 tracking-[-0.025em] text-pretty">
                    {lead()}:{" "}
                    <span class="text-muted-foreground">{summary()}</span>
                  </h2>

                  <Show when={cs().dream}>
                    <figure class="mt-4 flex gap-2.5">
                      <Sparkles
                        size={15}
                        aria-hidden="true"
                        class="mt-0.5 shrink-0 text-muted-foreground"
                      />
                      <div class="min-w-0">
                        <blockquote class="text-[15px] italic leading-[1.4] text-foreground/85">
                          {cs().dream}
                        </blockquote>
                        <figcaption class="mt-1 text-xs text-muted-foreground">
                          {t(
                            msg(
                              "A dream, stitched from three unrelated memories. Not saved."
                            )
                          )}
                        </figcaption>
                      </div>
                    </figure>
                  </Show>
                </div>

                {/* A glance at the diff: the first three waiting changes. */}
                <button
                  type="button"
                  onClick={() => setOpen(true)}
                  class={`group block w-full overflow-hidden rounded-[16px] border border-border text-left text-sm leading-5 transition-colors hover:border-foreground/30 ${focus}`}
                  aria-label={t(msg("Review {{count}} changes"), {
                    count: cs().pending,
                  })}
                >
                  <For each={preview()} keyed={(item) => item.id}>
                    {(item) => {
                      const sign = () =>
                        item().kind === "promote"
                          ? "+"
                          : item().kind === "contradiction"
                            ? "?"
                            : diffSign("retire")
                      return (
                        <span
                          class={cn(
                            "flex gap-2 border-b border-border px-3 py-2 last:border-b-0",
                            item().kind === "promote"
                              ? "bg-[color-mix(in_oklch,var(--app-positive)_11%,transparent)]"
                              : item().kind === "contradiction"
                                ? "bg-muted/60"
                                : "bg-[color-mix(in_oklch,var(--app-danger)_9%,transparent)]"
                          )}
                        >
                          <span
                            aria-hidden="true"
                            class={cn(
                              "w-3 shrink-0 font-mono",
                              item().kind === "promote"
                                ? "text-[var(--app-positive)]"
                                : item().kind === "contradiction"
                                  ? "text-muted-foreground"
                                  : "text-[var(--app-danger)]"
                            )}
                          >
                            {sign()}
                          </span>
                          <span class="min-w-0 flex-1 truncate text-sm">
                            {item().title}
                          </span>
                        </span>
                      )
                    }}
                  </For>
                  <span class="flex items-center justify-between gap-3 bg-muted/40 px-3 py-2.5 text-sm font-semibold">
                    <span>
                      {cs().pending === 1
                        ? t(msg("Review 1 change"))
                        : t(msg("Review {{count}} changes"), {
                            count: cs().pending,
                          })}
                    </span>
                    <span class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      <Show when={decidedCount(cs()) > 0}>
                        <span class="tabular-nums">
                          {t(msg("{{done}} of {{total}} decided"), {
                            done: decidedCount(cs()),
                            total: cs().items.length,
                          })}
                        </span>
                      </Show>
                      <ArrowRight
                        size={15}
                        aria-hidden="true"
                        class="transition-transform duration-150 group-hover:translate-x-0.5"
                      />
                    </span>
                  </span>
                </button>
              </div>

              <DreamDiffSheet
                open={open()}
                onOpenChange={setOpen}
                changeset={cs()}
                graphId={props.graphId}
                onDecided={onDecided}
              />
            </section>
          </Show>
        )}
      </Show>
    </Show>
  )
}

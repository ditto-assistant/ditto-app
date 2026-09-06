import { Check, Layers, Loader2 } from "lucide-solid"
import { type Component, createSignal, Match, Show, Switch } from "solid-js"
import {
  type CompactedState,
  hasCompactedContent,
  type ThreadCompaction,
} from "@/api/threadCompaction"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { LiveCompaction } from "@/hooks/useThreadCompaction"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

/**
 * Compaction UI for a chat thread.
 *
 * - `CompactionGhostChip` sits at the TOP of the message list: a dashed
 *   "ghost" pill marking where the older conversation was folded into a
 *   summary. Clicking it opens `CompactionSummaryDialog`.
 * - `CompactionLiveIndicator` sits at the BOTTOM (next to the summarizing
 *   indicator) while a pass is pending/running, and lingers briefly on the
 *   terminal phase so the user sees that it happened.
 *
 * Neither element carries the `message-pair` class: the scroll machinery and
 * the simulator probe treat that class as an anchor row.
 */

export function formatCompactedAt(
  iso: string | null | undefined,
  now: number = Date.now()
): string {
  if (!iso) return ""
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return ""
  const diffSeconds = Math.round((then - now) / 1000)
  const abs = Math.abs(diffSeconds)
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })
  if (abs < 60) return rtf.format(diffSeconds, "second")
  if (abs < 3600) return rtf.format(Math.round(diffSeconds / 60), "minute")
  if (abs < 86_400) return rtf.format(Math.round(diffSeconds / 3600), "hour")
  return rtf.format(Math.round(diffSeconds / 86_400), "day")
}

interface SummarySectionProps {
  title: string
  body: string
}

const SummarySection: Component<SummarySectionProps> = (props) => (
  <Show when={props.body.trim().length > 0}>
    <section class="space-y-1">
      <h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {props.title}
      </h3>
      <p class="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
        {props.body}
      </p>
    </section>
  </Show>
)

interface CompactionSummaryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  state: CompactedState | null | undefined
  lastCompactedAt?: string | null
}

const CompactionSummaryDialog: Component<CompactionSummaryDialogProps> = (
  props
) => {
  const t = useT()
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-lg" data-testid="compaction-summary-dialog">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <Layers class="h-4 w-4 text-muted-foreground" />
            <T>Conversation summary</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Ditto folded the earlier part of this conversation into this
              working summary so it can keep the recent turns in full.
            </T>
            <Show when={props.lastCompactedAt}>
              {" "}
              <span class="text-muted-foreground">
                {t(msg("Updated {{when}}."), {
                  when: formatCompactedAt(props.lastCompactedAt),
                })}
              </span>
            </Show>
          </DialogDescription>
        </DialogHeader>
        <Show
          when={hasCompactedContent(props.state) ? props.state : null}
          fallback={
            <p class="text-sm text-muted-foreground">
              <T>Nothing has been compacted in this conversation yet.</T>
            </p>
          }
        >
          {(state) => (
            <div class="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
              <SummarySection
                title={t(msg("Current objective"))}
                body={state().currentObjective}
              />
              <SummarySection
                title={t(msg("What we've established"))}
                body={state().knowledgeDiff}
              />
              <SummarySection
                title={t(msg("Constraints to respect"))}
                body={state().activeConstraints}
              />
              <SummarySection
                title={t(msg("Summary"))}
                body={state().summary}
              />
            </div>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}

interface CompactionGhostChipProps {
  compaction: ThreadCompaction | null
  class?: string
}

/**
 * Dashed ghost pill marking the folded-away history; opens the summary dialog.
 * It occupies its natural slot at the top of the message list (where the older
 * turns used to be) and is `sticky`, so it also floats faintly at the top edge
 * of the scroll view while the reader is anywhere else in the thread — a
 * bottom-pinned reader still discovers that a summary exists.
 */
export const CompactionGhostChip: Component<CompactionGhostChipProps> = (
  props
) => {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const state = () => props.compaction?.compactedState ?? null
  return (
    <Show when={hasCompactedContent(state())}>
      <div
        class={cn(
          "pointer-events-none sticky top-1 z-10 flex w-full justify-center py-1",
          props.class
        )}
        data-testid="compaction-ghost"
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={open()}
          title={t(msg("View the summary Ditto produced"))}
          class="pointer-events-auto inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-dashed border-border/70 bg-background/80 px-3 py-1.5 text-xs text-muted-foreground opacity-75 shadow-sm backdrop-blur-sm transition-colors hover:border-primary/50 hover:bg-accent hover:text-foreground hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
        >
          <Layers class="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            <T>Earlier conversation compacted</T>
          </span>
          <Show when={props.compaction?.lastCompactedAt}>
            <span aria-hidden="true">·</span>
            <span>{formatCompactedAt(props.compaction?.lastCompactedAt)}</span>
          </Show>
        </button>
      </div>
      <CompactionSummaryDialog
        open={open()}
        onOpenChange={setOpen}
        state={state()}
        lastCompactedAt={props.compaction?.lastCompactedAt}
      />
    </Show>
  )
}

interface CompactionLiveIndicatorProps {
  live: LiveCompaction | null
  compaction: ThreadCompaction | null
}

/**
 * Bottom-of-feed progress row: spinner while pending/running, a brief
 * "compacted N turns" with a summary shortcut on completion, a muted note on
 * failure. Skipped passes render nothing (nothing changed for the user).
 */
export const CompactionLiveIndicator: Component<
  CompactionLiveIndicatorProps
> = (props) => {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const status = () => props.live?.status ?? null
  const visible = () => status() !== null && status() !== "skipped"
  return (
    <Show when={visible()}>
      <div
        class="flex w-full justify-center py-2"
        role="status"
        aria-live="polite"
        data-testid="compaction-live"
        data-status={status() ?? undefined}
      >
        <div class="inline-flex max-w-[95%] items-center gap-2 rounded-full border border-dashed border-border/70 bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
          <Switch>
            <Match when={status() === "pending" || status() === "running"}>
              <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>
                <Show
                  when={(props.live?.pairs ?? 0) > 0}
                  fallback={<T>Ditto is compacting this conversation…</T>}
                >
                  {t(
                    msg(
                      "Ditto is compacting this conversation — folding {{count}} turns into a summary…"
                    ),
                    { count: props.live?.pairs ?? 0 }
                  )}
                </Show>
              </span>
            </Match>
            <Match when={status() === "completed"}>
              <Check class="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              <span>
                {t(msg("Compacted {{count}} turns into a summary."), {
                  count: props.live?.pairs ?? 0,
                })}
              </span>
              <Button
                variant="link"
                size="sm"
                class="h-auto p-0 text-xs"
                onClick={() => setOpen(true)}
              >
                <T>View summary</T>
              </Button>
            </Match>
            <Match when={status() === "failed"}>
              <span>
                <T>
                  Compaction didn't finish this time. Ditto will try again
                  later.
                </T>
              </span>
            </Match>
          </Switch>
        </div>
      </div>
      <CompactionSummaryDialog
        open={open()}
        onOpenChange={setOpen}
        state={props.compaction?.compactedState ?? null}
        lastCompactedAt={props.compaction?.lastCompactedAt}
      />
    </Show>
  )
}

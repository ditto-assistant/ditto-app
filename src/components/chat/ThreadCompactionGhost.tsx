import { Check, ChevronLeft, ChevronRight, Layers, Loader2 } from "lucide-solid"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { Portal } from "solid-js/web"
import {
  compactionEntryKey,
  hasCompactedContent,
  type ThreadCompactionEntry,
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
 * - `CompactionMarker` is a dashed "ghost" pill that lives IN the timeline at
 *   the point where a pass folded the older conversation (one per pass).
 * - `CompactionScrollPill` floats at the top edge of the feed while the user
 *   scrolls, naming the most recent marker that is above the viewport, and
 *   fades out once scrolling stops — a transient aid, not a fixture.
 * - `CompactionLiveIndicator` sits at the bottom of the feed while a pass is
 *   pending/running, then lingers briefly on completion.
 * - `CompactionSummaryDialog` shows one summary and lets the user step through
 *   the thread's compactions as an index.
 *
 * None of these carry the `message-pair` class: the scroll machinery and the
 * simulator probe treat that class as an anchor row.
 */

export const COMPACTION_SCROLL_PILL_HIDE_MS = 1_800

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

const ghostPillClass =
  "inline-flex max-w-[calc(100%-1.5rem)] min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-full border border-dashed border-border bg-background px-3 py-1.5 text-xs text-muted-foreground shadow-sm transition-colors hover:border-primary/50 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"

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
  /** Newest first, as returned by the history endpoint. */
  entries: ThreadCompactionEntry[]
  /** Key of the entry to show; falls back to the newest. */
  activeKey?: string | null
  onActiveKeyChange?: (key: string) => void
}

/**
 * One compaction summary with an index: "2 of 3" plus older/newer stepping
 * through the thread's passes (entries are newest first).
 */
export const CompactionSummaryDialog: Component<
  CompactionSummaryDialogProps
> = (props) => {
  const t = useT()
  const index = createMemo(() => {
    if (!props.activeKey) return 0
    const i = props.entries.findIndex(
      (entry) => compactionEntryKey(entry) === props.activeKey
    )
    return i >= 0 ? i : 0
  })
  const entry = () => props.entries[index()] ?? null
  const state = () => entry()?.compactedState ?? null
  const step = (delta: number) => {
    const next = props.entries[index() + delta]
    if (next) props.onActiveKeyChange?.(compactionEntryKey(next))
  }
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
            <Show when={entry()}>
              {(current) => (
                <>
                  {" "}
                  <span class="text-muted-foreground">
                    {t(msg("Updated {{when}}."), {
                      when: formatCompactedAt(current().createdAt),
                    })}
                    <Show when={current().foldedPairs > 0}>
                      {" "}
                      {t(msg("{{count}} turns folded."), {
                        count: current().foldedPairs,
                      })}
                    </Show>
                  </span>
                </>
              )}
            </Show>
          </DialogDescription>
        </DialogHeader>
        <Show when={props.entries.length > 1}>
          <div
            class="flex items-center justify-between text-xs text-muted-foreground"
            data-testid="compaction-index"
          >
            <Button
              variant="ghost"
              size="sm"
              class="h-7 px-2"
              disabled={index() >= props.entries.length - 1}
              onClick={() => step(1)}
              aria-label={t(msg("Older compaction"))}
            >
              <ChevronLeft class="h-4 w-4" />
            </Button>
            <span>
              {t(msg("Compaction {{n}} of {{total}}"), {
                n: props.entries.length - index(),
                total: props.entries.length,
              })}
            </span>
            <Button
              variant="ghost"
              size="sm"
              class="h-7 px-2"
              disabled={index() <= 0}
              onClick={() => step(-1)}
              aria-label={t(msg("Newer compaction"))}
            >
              <ChevronRight class="h-4 w-4" />
            </Button>
          </div>
        </Show>
        <Show
          when={hasCompactedContent(state()) ? state() : null}
          fallback={
            <p class="text-sm text-muted-foreground">
              <T>Nothing has been compacted in this conversation yet.</T>
            </p>
          }
        >
          {(current) => (
            <div class="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
              <SummarySection
                title={t(msg("Current objective"))}
                body={current().currentObjective}
              />
              <SummarySection
                title={t(msg("What we've established"))}
                body={current().knowledgeDiff}
              />
              <SummarySection
                title={t(msg("Constraints to respect"))}
                body={current().activeConstraints}
              />
              <SummarySection
                title={t(msg("Summary"))}
                body={current().summary}
              />
            </div>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}

interface CompactionMarkerProps {
  entry: ThreadCompactionEntry
  onOpen: (key: string) => void
  class?: string
}

/**
 * Timeline row marking where a pass folded the conversation. Sits after the
 * newest folded pair, so everything above it is represented by the summary.
 */
export const CompactionMarker: Component<CompactionMarkerProps> = (props) => {
  const t = useT()
  const key = () => compactionEntryKey(props.entry)
  return (
    <div
      class={cn("flex w-full justify-center py-2", props.class)}
      data-testid="compaction-marker"
      data-compaction-key={key()}
    >
      <button
        type="button"
        onClick={() => props.onOpen(key())}
        aria-haspopup="dialog"
        title={t(msg("View the summary Ditto produced"))}
        class={ghostPillClass}
      >
        <Layers class="h-3.5 w-3.5" aria-hidden="true" />
        <span class="truncate">
          <T>Earlier conversation compacted</T>
        </span>
        <Show when={props.entry.foldedPairs > 0}>
          <span aria-hidden="true">·</span>
          <span>
            {t(msg("{{count}} turns"), { count: props.entry.foldedPairs })}
          </span>
        </Show>
        <Show when={props.entry.createdAt}>
          <span aria-hidden="true">·</span>
          <span>{formatCompactedAt(props.entry.createdAt)}</span>
        </Show>
      </button>
    </div>
  )
}

interface CompactionScrollPillProps {
  entries: ThreadCompactionEntry[]
  /** The `.messages-list` element; the scroll view is found from it. */
  list: Accessor<HTMLElement | undefined>
  onOpen: (key: string) => void
}

/**
 * Transient floating pill: while the user scrolls, names the most recent
 * compaction marker that has scrolled above the viewport ("the conversation
 * above here is summarized"), then fades out after a short pause. Hidden when
 * no marker is above the viewport, and never a permanent fixture.
 */
export const CompactionScrollPill: Component<CompactionScrollPillProps> = (
  props
) => {
  const t = useT()
  const [mountNode, setMountNode] = createSignal<HTMLElement | null>(null)
  const [currentKey, setCurrentKey] = createSignal<string | null>(null)
  const [visible, setVisible] = createSignal(false)
  const [hovered, setHovered] = createSignal(false)
  let hideTimer: ReturnType<typeof setTimeout> | undefined

  const entryByKey = createMemo(
    () => new Map(props.entries.map((e) => [compactionEntryKey(e), e]))
  )
  const current = () => {
    const key = currentKey()
    return key ? (entryByKey().get(key) ?? null) : null
  }
  const shown = () => visible() && current() !== null

  const scheduleHide = () => {
    if (hideTimer) clearTimeout(hideTimer)
    hideTimer = setTimeout(() => {
      if (!hovered()) setVisible(false)
    }, COMPACTION_SCROLL_PILL_HIDE_MS)
  }

  onMount(() => {
    const list = props.list()
    const scrollView = list?.closest<HTMLElement>(".messages-scroll-view")
    if (!list || !scrollView) return
    setMountNode(scrollView.parentElement)
    let frame = 0
    const update = () => {
      frame = 0
      const viewTop = scrollView.getBoundingClientRect().top
      let found: string | null = null
      for (const marker of list.querySelectorAll<HTMLElement>(
        "[data-compaction-key]"
      )) {
        // "Scrolled past" means the whole marker is above the viewport; a
        // marker touching the top edge is still the user's own view of it.
        if (marker.getBoundingClientRect().bottom <= viewTop + 1) {
          found = marker.dataset.compactionKey ?? null
        }
      }
      setCurrentKey(found)
      if (found) {
        setVisible(true)
        scheduleHide()
      } else {
        setVisible(false)
      }
    }
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(update)
    }
    scrollView.addEventListener("scroll", onScroll, { passive: true })
    onCleanup(() => {
      scrollView.removeEventListener("scroll", onScroll)
      if (frame) cancelAnimationFrame(frame)
      if (hideTimer) clearTimeout(hideTimer)
    })
  })

  // A marker that disappears (thread switch) must not leave a stale pill.
  createEffect(() => {
    const key = currentKey()
    if (key && !entryByKey().has(key)) {
      setCurrentKey(null)
      setVisible(false)
    }
  })

  return (
    <Show when={mountNode()}>
      {(node) => (
        <Portal mount={node()}>
          <div
            class={cn(
              "pointer-events-none absolute left-1/2 top-2 z-20 -translate-x-1/2 transition-opacity duration-300",
              shown() ? "opacity-100" : "opacity-0"
            )}
            data-testid="compaction-scroll-pill"
            data-visible={shown() ? "true" : "false"}
            aria-hidden={!shown()}
          >
            <Show when={current()}>
              {(entry) => (
                <button
                  type="button"
                  tabIndex={shown() ? 0 : -1}
                  class={cn(
                    ghostPillClass,
                    shown() ? "pointer-events-auto" : "pointer-events-none"
                  )}
                  onMouseEnter={() => setHovered(true)}
                  onMouseLeave={() => {
                    setHovered(false)
                    scheduleHide()
                  }}
                  onClick={() => props.onOpen(compactionEntryKey(entry()))}
                  title={t(msg("View the summary Ditto produced"))}
                >
                  <Layers class="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    <T>Conversation above is summarized</T>
                  </span>
                  <Show when={entry().createdAt}>
                    <span aria-hidden="true">·</span>
                    <span>{formatCompactedAt(entry().createdAt)}</span>
                  </Show>
                </button>
              )}
            </Show>
          </div>
        </Portal>
      )}
    </Show>
  )
}

interface CompactionLiveIndicatorProps {
  live: LiveCompaction | null
  latest: ThreadCompactionEntry | null
  onOpen: (key: string) => void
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
  const status = () => props.live?.status ?? null
  const turnScope = () => props.live?.scope === "turn"
  const visible = () => status() !== null && status() !== "skipped"
  return (
    <Show when={visible()}>
      <div
        class="flex w-full justify-center py-2"
        role="status"
        aria-live="polite"
        data-testid="compaction-live"
        data-status={status() ?? undefined}
        data-scope={props.live?.scope ?? undefined}
      >
        <div class="inline-flex max-w-[95%] items-center gap-2 rounded-full border border-dashed border-border/70 bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
          <Switch>
            <Match
              when={
                turnScope() &&
                (status() === "pending" || status() === "running")
              }
            >
              <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>
                <T>Ditto is compacting its working context to keep going…</T>
              </span>
            </Match>
            <Match when={turnScope() && status() === "completed"}>
              <Check class="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              <span>
                <T>Working context compacted — continuing.</T>
              </span>
            </Match>
            <Match when={turnScope() && status() === "failed"}>
              <span>
                <T>
                  Couldn't fold the working context; continuing with what fits.
                </T>
              </span>
            </Match>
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
              <Show when={props.latest}>
                {(latest) => (
                  <Button
                    variant="link"
                    size="sm"
                    class="h-auto p-0 text-xs"
                    onClick={() => props.onOpen(compactionEntryKey(latest()))}
                  >
                    <T>View summary</T>
                  </Button>
                )}
              </Show>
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
    </Show>
  )
}

import {
  Check,
  ChevronLeft,
  ChevronRight,
  Layers,
  Loader2,
  XIcon,
} from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import {
  compactionEntryKey,
  hasCompactedContent,
  type ThreadCompactionEntry,
} from "@/api/threadCompaction"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { LiveCompaction } from "@/hooks/useThreadCompaction"
import { useReducedMotion } from "@/hooks/useMediaQuery"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

/**
 * Compaction UI for a chat thread.
 *
 * - `CompactionMarker` is a dashed "ghost" pill that lives IN the timeline at
 *   the point where a pass folded the older conversation (one per pass).
 * - `CompactionLiveIndicator` sits at the bottom of the feed while a pass is
 *   pending/running, then lingers briefly on completion.
 * - `CompactionSummaryDialog` shows one summary and lets the user step through
 *   the thread's compactions as an index.
 *
 * None of these carry the `message-pair` class: the scroll machinery and the
 * simulator probe treat that class as an anchor row.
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

const SummaryContent: Component<{
  state: ThreadCompactionEntry["compactedState"]
}> = (props) => {
  const t = useT()
  return (
    <Show
      when={hasCompactedContent(props.state) ? props.state : null}
      fallback={
        <p class="text-sm text-muted-foreground">
          <T>Nothing has been compacted in this conversation yet.</T>
        </p>
      }
    >
      {(current) => (
        <>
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
          <SummarySection title={t(msg("Summary"))} body={current().summary} />
        </>
      )}
    </Show>
  )
}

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
  const reducedMotion = useReducedMotion()
  let summaryBody: HTMLDivElement | undefined
  let viewport: HTMLDivElement | undefined
  let track: HTMLDivElement | undefined
  const [offset, setOffset] = createSignal(0)
  const [neighborDelta, setNeighborDelta] = createSignal(0)
  const [settling, setSettling] = createSignal(false)
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  let finishSettle: (() => void) | undefined
  const neighbor = () =>
    neighborDelta() ? props.entries[index() + neighborDelta()] : undefined
  const resetMotion = () => {
    clearTimeout(settleTimer)
    settleTimer = undefined
    finishSettle = undefined
    setSettling(false)
    setOffset(0)
    setNeighborDelta(0)
  }
  onCleanup(resetMotion)
  let swipe: {
    pointerId: number
    x: number
    y: number
    horizontal: boolean
  } | null = null
  const cancelSwipe = () => {
    swipe = null
    resetMotion()
  }
  const selectedKey = createMemo(() => {
    const current = entry()
    return current ? compactionEntryKey(current) : null
  })
  createEffect(() => {
    // A reopened dialog or externally selected pass cannot finish an old drag.
    void props.open
    void selectedKey()
    void reducedMotion()
    cancelSwipe()
    if (summaryBody) summaryBody.scrollTop = 0
  })
  const step = (delta: number) => {
    cancelSwipe()
    const next = props.entries[index() + delta]
    if (next) props.onActiveKeyChange?.(compactionEntryKey(next))
  }
  const settle = (delta: number) => {
    const next = delta ? props.entries[index() + delta] : undefined
    const width = viewport?.clientWidth ?? 0
    if (reducedMotion() || !width || offset() === 0) {
      resetMotion()
      if (next) props.onActiveKeyChange?.(compactionEntryKey(next))
      return
    }
    // Start from the finger's last painted position, not from a queued style.
    void track?.getBoundingClientRect()
    setSettling(true)
    setOffset(next ? Math.sign(delta) * width : 0)
    finishSettle = () => {
      resetMotion()
      if (next) props.onActiveKeyChange?.(compactionEntryKey(next))
    }
    // transitionend is primary; this also covers interrupted/backgrounded CSS.
    settleTimer = setTimeout(() => finishSettle?.(), 260)
  }
  const startSwipe = (event: PointerEvent) => {
    // A fresh gesture completes the prior release, never rewinds a committed page.
    finishSettle?.()
    cancelSwipe()
    if (
      !props.open ||
      props.entries.length < 2 ||
      event.pointerType !== "touch" ||
      !event.isPrimary ||
      (event.target instanceof Element &&
        event.target.closest(
          "button, a, input, textarea, select, [contenteditable]"
        ))
    )
      return
    swipe = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      horizontal: false,
    }
    // Native vertical scrolling/pinching still wins via touch-action and
    // pointercancel. Capture only keeps a horizontal drag inside this dialog.
    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  }
  const moveSwipe = (event: PointerEvent) => {
    if (!swipe || swipe.pointerId !== event.pointerId) return
    const dx = Math.abs(event.clientX - swipe.x)
    const dy = Math.abs(event.clientY - swipe.y)
    if (!swipe.horizontal && Math.max(dx, dy) >= 12) {
      // Lock direction once: a vertical scroll must never turn into paging.
      if (dx < dy * 1.5) cancelSwipe()
      else swipe.horizontal = true
    }
    if (swipe?.horizontal && !reducedMotion()) {
      const distance = event.clientX - swipe.x
      const delta = distance > 0 ? 1 : -1
      const hasNeighbor = !!props.entries[index() + delta]
      const width = viewport?.clientWidth ?? 0
      setNeighborDelta(hasNeighbor ? delta : 0)
      // At the ends, use bounded rubber-band resistance rather than blank paging.
      setOffset(
        hasNeighbor
          ? Math.sign(distance) * Math.min(Math.abs(distance), width)
          : Math.sign(distance) * 32 * (1 - Math.exp(-Math.abs(distance) / 100))
      )
    }
  }
  const endSwipe = (event: PointerEvent) => {
    if (!swipe || swipe.pointerId !== event.pointerId) return
    const gesture = swipe
    swipe = null
    const dx = event.clientX - gesture.x
    const dy = event.clientY - gesture.y
    if (
      !gesture.horizontal ||
      Math.abs(dx) < 56 ||
      Math.abs(dx) < Math.abs(dy) * 1.5 ||
      window.getSelection()?.isCollapsed === false
    ) {
      settle(0)
      return
    }
    // History is newest-first, opposite to the visual chronological stepper.
    settle(dx > 0 ? 1 : -1)
  }
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        class="max-w-lg"
        hideCloseButton
        data-testid="compaction-summary-dialog"
        style={{ "touch-action": "pan-y pinch-zoom" }}
        onPointerDown={startSwipe}
        onPointerMove={moveSwipe}
        onPointerUp={endSwipe}
        onPointerCancel={() => {
          if (swipe) {
            swipe = null
            settle(0)
          }
        }}
        onLostPointerCapture={(event: PointerEvent) => {
          // Touch starts with implicit capture on the child under the finger.
          // Moving capture to the dialog releases that child; its bubbled loss
          // must not cancel the gesture we just started.
          if (event.target === event.currentTarget && swipe) {
            swipe = null
            settle(0)
          }
        }}
      >
        <DialogClose
          class="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t(msg("Close"))}
        >
          <XIcon class="h-5 w-5" aria-hidden="true" />
        </DialogClose>
        <DialogHeader class="pr-12">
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
            <span aria-live="polite" aria-atomic="true">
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
        <div
          ref={(element) => {
            viewport = element
          }}
          class="min-w-0 overflow-hidden"
          data-testid="compaction-summary-viewport"
        >
          <div
            ref={(element) => {
              track = element
            }}
            class="relative"
            data-testid="compaction-summary-track"
            style={{
              transform: `translate3d(${offset()}px, 0, 0)`,
              transition: settling()
                ? "transform 220ms cubic-bezier(0.16, 1, 0.3, 1)"
                : "none",
              "will-change":
                offset() !== 0 || settling() ? "transform" : "auto",
            }}
            onTransitionEnd={(event) => {
              if (
                event.target === event.currentTarget &&
                event.propertyName === "transform"
              )
                finishSettle?.()
            }}
          >
            <div
              ref={(element) => {
                summaryBody = element
              }}
              data-testid="compaction-summary-body"
              class="max-h-[60vh] space-y-4 overflow-y-auto pr-1"
            >
              <SummaryContent state={state()} />
            </div>
            <Show when={neighbor()}>
              {(next) => (
                <div
                  aria-hidden="true"
                  inert
                  data-testid="compaction-summary-neighbor"
                  class="absolute top-0 h-full w-full space-y-4 overflow-hidden pr-1"
                  style={{ left: neighborDelta() > 0 ? "-100%" : "100%" }}
                >
                  <SummaryContent state={next().compactedState} />
                </div>
              )}
            </Show>
          </div>
        </div>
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
                <T>Working context compacted. Continuing.</T>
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

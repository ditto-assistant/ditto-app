import { type Component, createEffect, createSignal, For, Show } from "solid-js"
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitMerge,
  Loader2,
  Moon,
  Trash2,
} from "lucide-solid"
import { Button } from "@/components/ui/button"
import type { DreamRun, DreamRunProposal } from "@/api/dream"
import { DreamStatusPanel } from "@/components/memories/DreamStatusPanel"
import { MergeCard, PruneCard } from "@/components/memories/DreamProposalCards"
import { useDreamProposals } from "@/hooks/useDreamProposals"
import { useDreamRunProposals, useDreamRuns } from "@/hooks/useDreamRuns"
import { cn } from "@/lib/utils"

function timeAgo(iso: string): string {
  if (!iso) return ""
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ""
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000))
  if (s < 60) return "just now"
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

const LoadingRow: Component = () => (
  <div class="flex items-center gap-2 py-3 text-[11px] text-muted-foreground">
    <Loader2 class="h-3 w-3 animate-spin" aria-hidden="true" />
    Loading…
  </div>
)

/** Newer/older page controls, shared by the suggestions queue and dreams log. */
const Pager: Component<{
  label: string
  page: number
  hasPrev: boolean
  hasNext: boolean
  busy: boolean
  onPrev: () => void
  onNext: () => void
}> = (props) => (
  <Show when={props.hasPrev || props.hasNext}>
    <nav
      class="flex items-center justify-between pt-1"
      aria-label={props.label}
    >
      <Button
        size="sm"
        variant="ghost"
        class="text-muted-foreground"
        onClick={props.onPrev}
        disabled={!props.hasPrev || props.busy}
        aria-label="Newer page"
      >
        <ChevronLeft class="mr-1 h-4 w-4" aria-hidden="true" />
        Newer
      </Button>
      <span class="text-[11px] text-muted-foreground" aria-live="polite">
        Page {props.page + 1}
      </span>
      <Button
        size="sm"
        variant="ghost"
        class="text-muted-foreground"
        onClick={props.onNext}
        disabled={!props.hasNext || props.busy}
        aria-label="Older page"
      >
        Older
        <ChevronRight class="ml-1 h-4 w-4" aria-hidden="true" />
      </Button>
    </nav>
  </Show>
)

/**
 * Dreams tab: the user's current and past dreams. Shows the dream trigger +
 * status, the pending suggestions to confirm/dismiss, and a log of past dreams
 * each expandable into the suggestions it produced and their outcomes. Nothing
 * is merged or pruned without an explicit confirm here.
 */
// One page of the dreams log. The list can grow without bound, so we page it
// rather than rendering every past dream at once.
const DREAMS_PAGE_SIZE = 25
// The actionable queue can exceed a single page on a large backlog, so page it
// too. The backend returns the overall pending count as `total`, so pages here
// are exact (unlike the runs log, which has no total).
const PROPOSALS_PAGE_SIZE = 25

export const DreamsSurface: Component = () => {
  // Pending suggestions (actionable queue), paginated.
  const [proposalsPage, setProposalsPage] = createSignal(0)
  const review = useDreamProposals(() => true, {
    limit: () => PROPOSALS_PAGE_SIZE,
    offset: () => proposalsPage() * PROPOSALS_PAGE_SIZE,
  })
  const proposals = review.proposals
  const proposalsHasPrev = () => proposalsPage() > 0
  const proposalsHasNext = () =>
    (proposalsPage() + 1) * PROPOSALS_PAGE_SIZE < proposals().total
  // Resolving suggestions shrinks the backlog; if that drops us past the last
  // page, clamp back so we don't strand the user on an empty page.
  createEffect(() => {
    const maxPage = Math.max(
      0,
      Math.ceil(proposals().total / PROPOSALS_PAGE_SIZE) - 1
    )
    if (proposalsPage() > maxPage && !review.isFetching()) {
      setProposalsPage(maxPage)
    }
  })

  // Past (and in-progress) dreams log, paginated.
  const [page, setPage] = createSignal(0)
  const runsApi = useDreamRuns(() => true, {
    limit: () => DREAMS_PAGE_SIZE,
    offset: () => page() * DREAMS_PAGE_SIZE,
  })
  const runs = () => runsApi.runs().runs
  // The backend doesn't return a total here, so a full page implies there may
  // be more; a short page is the last one.
  const hasPrev = () => page() > 0
  const hasNext = () => runs().length === DREAMS_PAGE_SIZE

  return (
    <div class="h-full overflow-y-auto">
      <div class="mx-auto max-w-2xl space-y-5 p-3 md:p-5">
        {/* Current dream: trigger + availability + in-progress state. */}
        <DreamStatusPanel />

        {/* Pending suggestions to act on. */}
        <Show when={proposals().total > 0}>
          <section class="space-y-2.5">
            <h2 class="text-sm font-semibold text-foreground">
              Suggestions to review ({proposals().total})
            </h2>
            <For each={proposals().merges}>
              {(m) => (
                <MergeCard
                  proposal={m}
                  busy={review.busyId() === m.id}
                  onConfirm={() => void review.confirm(m.id)}
                  onDismiss={() => void review.dismiss(m.id)}
                />
              )}
            </For>
            <For each={proposals().prunes}>
              {(p) => (
                <PruneCard
                  proposal={p}
                  busy={review.busyId() === p.id}
                  onConfirm={() => void review.confirm(p.id)}
                  onDismiss={() => void review.dismiss(p.id)}
                />
              )}
            </For>
            <Pager
              label="Suggestion pages"
              page={proposalsPage()}
              hasPrev={proposalsHasPrev()}
              hasNext={proposalsHasNext()}
              busy={review.isFetching() || !!review.busyId()}
              onPrev={() => setProposalsPage((p) => Math.max(0, p - 1))}
              onNext={() => setProposalsPage((p) => p + 1)}
            />
          </section>
        </Show>

        {/* Past (and in-progress) dreams. */}
        <section class="space-y-2">
          <h2 class="text-sm font-semibold text-foreground">Your dreams</h2>
          <Show when={!runsApi.isLoading()} fallback={<LoadingRow />}>
            <Show
              when={runs().length > 0}
              fallback={
                <p class="text-sm text-muted-foreground">
                  {page() === 0
                    ? "No dreams yet. Tap “Dream now” above to scan your memory for duplicates and noise."
                    : "No more dreams on this page."}
                </p>
              }
            >
              <ul class="space-y-2">
                <For each={runs()}>{(run) => <RunRow run={run} />}</For>
              </ul>
            </Show>
            <Pager
              label="Dreams pages"
              page={page()}
              hasPrev={hasPrev()}
              hasNext={hasNext()}
              busy={runsApi.isFetching()}
              onPrev={() => setPage((p) => Math.max(0, p - 1))}
              onNext={() => setPage((p) => p + 1)}
            />
          </Show>
        </section>
      </div>
    </div>
  )
}

const RunRow: Component<{ run: DreamRun }> = (props) => {
  const [open, setOpen] = createSignal(false)
  const detail = useDreamRunProposals(() => (open() ? props.run.id : null))
  const total = () => props.run.mergeProposed + props.run.pruneProposed

  return (
    <li class="rounded-xl border border-border bg-card">
      <button
        type="button"
        class="flex w-full items-center gap-2 px-3 py-2 text-left"
        onClick={() => setOpen(!open())}
        aria-expanded={open()}
      >
        <Show
          when={open()}
          fallback={
            <ChevronRight
              class="h-4 w-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          }
        >
          <ChevronDown
            class="h-4 w-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </Show>
        <Moon class="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <div class="text-sm text-foreground">
            {props.run.source === "manual" ? "Manual dream" : "Automatic dream"}
            <Show when={props.run.status === "running"}>
              <span class="ml-2 text-[11px] text-primary">running…</span>
            </Show>
            <Show when={props.run.status === "failed"}>
              <span class="ml-2 text-[11px] text-destructive">failed</span>
            </Show>
          </div>
          <div class="text-[11px] text-muted-foreground">
            {timeAgo(props.run.startedAt)} · {total()} suggestion
            {total() === 1 ? "" : "s"}
          </div>
        </div>
        <Show when={props.run.pending > 0}>
          <span class="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
            {props.run.pending} to review
          </span>
        </Show>
      </button>

      <Show when={open()}>
        <div class="border-t border-border px-3 py-2">
          <Show when={!detail.isLoading()} fallback={<LoadingRow />}>
            <Show
              when={(detail.data()?.proposals.length ?? 0) > 0}
              fallback={
                <p class="text-[11px] text-muted-foreground">
                  This dream produced no suggestions.
                </p>
              }
            >
              <ul class="space-y-1.5">
                <For each={detail.data()?.proposals ?? []}>
                  {(p) => <RunProposalRow p={p} />}
                </For>
              </ul>
            </Show>
          </Show>
        </div>
      </Show>
    </li>
  )
}

const RunProposalRow: Component<{ p: DreamRunProposal }> = (props) => {
  const outcome = () =>
    props.p.status === "confirmed"
      ? "Applied"
      : props.p.status === "dismissed"
        ? "Dismissed"
        : "Awaiting review"
  const outcomeClass = () =>
    props.p.status === "confirmed"
      ? "text-[var(--status-positive)]"
      : props.p.status === "dismissed"
        ? "text-muted-foreground"
        : "text-primary"

  return (
    <li class="flex items-center gap-2 text-[12px]">
      <Show
        when={props.p.kind === "merge"}
        fallback={
          <Trash2
            class="h-3 w-3 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        }
      >
        <GitMerge
          class="h-3 w-3 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </Show>
      <span class="min-w-0 flex-1 truncate text-foreground">
        {props.p.kind === "merge" ? "Merge" : "Remove"} {props.p.targetText}
      </span>
      <span class={cn("shrink-0 text-[10px]", outcomeClass())}>
        {outcome()}
      </span>
    </li>
  )
}

export default DreamsSurface

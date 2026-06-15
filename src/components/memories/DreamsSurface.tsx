import { type Component, createSignal, For, Show } from "solid-js"
import {
  ChevronDown,
  ChevronRight,
  GitMerge,
  Loader2,
  Moon,
  Trash2,
} from "lucide-solid"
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

/**
 * Dreams tab: the user's current and past dreams. Shows the dream trigger +
 * status, the pending suggestions to confirm/dismiss, and a log of past dreams
 * each expandable into the suggestions it produced and their outcomes. Nothing
 * is merged or pruned without an explicit confirm here.
 */
export const DreamsSurface: Component = () => {
  const review = useDreamProposals(() => true)
  const proposals = review.proposals
  const runsApi = useDreamRuns(() => true)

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
          </section>
        </Show>

        {/* Past (and in-progress) dreams. */}
        <section class="space-y-2">
          <h2 class="text-sm font-semibold text-foreground">Your dreams</h2>
          <Show when={!runsApi.isLoading()} fallback={<LoadingRow />}>
            <Show
              when={runsApi.runs().runs.length > 0}
              fallback={
                <p class="text-sm text-muted-foreground">
                  No dreams yet. Tap “Dream now” above to scan your memory for
                  duplicates and noise.
                </p>
              }
            >
              <ul class="space-y-2">
                <For each={runsApi.runs().runs}>
                  {(run) => <RunRow run={run} />}
                </For>
              </ul>
            </Show>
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

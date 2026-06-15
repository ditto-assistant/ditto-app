import { type Component, For, Show } from "solid-js"
import { Check, GitMerge, Loader2, Moon, Trash2, X } from "lucide-solid"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { MergeProposal, PruneProposal } from "@/api/dream"
import { useDreamProposals } from "@/hooks/useDreamProposals"

/**
 * Dream Review: the propose-then-approve surface. Lists the merge/prune
 * suggestions a dream produced and lets the user confirm (apply) or dismiss each
 * one. Subjects are only merged/quarantined here, on an explicit confirm.
 */
export const DreamReviewModal: Component<{
  open: boolean
  onOpenChange: (open: boolean) => void
}> = (props) => {
  const review = useDreamProposals(() => props.open)
  const proposals = review.proposals

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-h-[85vh] gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader class="space-y-1 border-b border-border px-5 py-4">
          <DialogTitle class="flex items-center gap-2 text-base">
            <Moon class="h-4 w-4 text-primary" aria-hidden="true" />
            Dream Review
          </DialogTitle>
          <DialogDescription class="text-xs">
            Approve or dismiss suggested cleanups. Nothing changes until you
            confirm.
          </DialogDescription>
        </DialogHeader>

        <div class="max-h-[65vh] overflow-y-auto px-5 py-4">
          <Show
            when={!review.isLoading()}
            fallback={
              <div class="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
                <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                Loading suggestions…
              </div>
            }
          >
            <Show
              when={proposals().total > 0}
              fallback={
                <div class="py-12 text-center text-sm text-muted-foreground">
                  No suggestions right now. Tap “Dream now” to scan your memory
                  for duplicates and noise.
                </div>
              }
            >
              <div class="space-y-5">
                <Show when={proposals().merges.length > 0}>
                  <section class="space-y-2">
                    <h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Merge duplicates ({proposals().merges.length})
                    </h3>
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
                  </section>
                </Show>

                <Show when={proposals().prunes.length > 0}>
                  <section class="space-y-2">
                    <h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Remove noise ({proposals().prunes.length})
                    </h3>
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
              </div>
            </Show>
          </Show>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const MergeCard: Component<{
  proposal: MergeProposal
  busy: boolean
  onConfirm: () => void
  onDismiss: () => void
}> = (props) => {
  return (
    <div class="rounded-xl border border-border bg-card p-3">
      <div class="mb-2 flex items-center gap-2 text-xs font-medium text-violet-600 dark:text-violet-400">
        <GitMerge class="h-3.5 w-3.5" aria-hidden="true" />
        Merge {props.proposal.sources.length + 1} subjects into one
      </div>
      <div class="space-y-1.5 text-sm">
        <div>
          <span class="text-muted-foreground">Keep: </span>
          <span class="font-medium text-foreground">
            {props.proposal.target.text}
          </span>
        </div>
        <div class="text-muted-foreground">
          Fold in:{" "}
          <span class="text-foreground">
            {props.proposal.sources.map((s) => s.text).join(", ")}
          </span>
        </div>
      </div>
      <Show when={props.proposal.reason}>
        <p class="mt-1.5 text-[11px] text-muted-foreground">
          {props.proposal.reason}
        </p>
      </Show>
      <CardActions
        busy={props.busy}
        confirmLabel="Merge"
        onConfirm={props.onConfirm}
        onDismiss={props.onDismiss}
      />
    </div>
  )
}

const PruneCard: Component<{
  proposal: PruneProposal
  busy: boolean
  onConfirm: () => void
  onDismiss: () => void
}> = (props) => {
  return (
    <div class="rounded-xl border border-border bg-card p-3">
      <div class="mb-2 flex items-center gap-2 text-xs font-medium text-amber-600 dark:text-amber-400">
        <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
        Remove from your memory
      </div>
      <div class="text-sm font-medium text-foreground">
        {props.proposal.subject.text}
      </div>
      <Show when={props.proposal.reason}>
        <p class="mt-1.5 text-[11px] text-muted-foreground">
          {props.proposal.reason}
        </p>
      </Show>
      <CardActions
        busy={props.busy}
        confirmLabel="Remove"
        onConfirm={props.onConfirm}
        onDismiss={props.onDismiss}
      />
    </div>
  )
}

const CardActions: Component<{
  busy: boolean
  confirmLabel: string
  onConfirm: () => void
  onDismiss: () => void
}> = (props) => {
  return (
    <div class="mt-3 flex items-center gap-2">
      <Button
        size="sm"
        class="flex-1"
        onClick={props.onConfirm}
        disabled={props.busy}
      >
        <Show
          when={props.busy}
          fallback={
            <>
              <Check class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {props.confirmLabel}
            </>
          }
        >
          <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Applying…
        </Show>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        class="flex-1 text-muted-foreground"
        onClick={props.onDismiss}
        disabled={props.busy}
      >
        <X class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
        Dismiss
      </Button>
    </div>
  )
}

export default DreamReviewModal

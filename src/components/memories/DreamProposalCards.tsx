import { type Component, Show } from "solid-js"
import { Check, GitMerge, Loader2, Trash2, X } from "lucide-solid"
import { Button } from "@/components/ui/button"
import type { MergeProposal, PruneProposal } from "@/api/dream"

// Actionable cards for pending Dream Review suggestions: confirm applies the
// merge/quarantine, dismiss rejects it. Shared by the Dreams tab.

export const MergeCard: Component<{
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

export const PruneCard: Component<{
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

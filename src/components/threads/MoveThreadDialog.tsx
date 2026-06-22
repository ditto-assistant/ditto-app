import { createMemo, createSignal, For, Show } from "solid-js"
import {
  type AccessibleKnowledgeGraph,
  knowledgeGraphLabel,
} from "@/api/accessibleKnowledgeGraphs"
import type { Session } from "@/api/sessions"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useMoveThread } from "@/hooks/useAgentAccounts"

interface MoveThreadDialogProps {
  /** The agent thread to move; null when the dialog is closed. */
  session: Session | null
  onClose: () => void
}

// MoveThreadDialog moves an agent thread's memories into one of the user's own
// dedicated graphs (re-routing the agent to write there). The move is a
// destructive cross-graph reorg, so it asks for an explicit destination + confirm.
export function MoveThreadDialog(props: MoveThreadDialogProps) {
  const kgQuery = useAccessibleKnowledgeGraphs()
  const move = useMoveThread()
  const [target, setTarget] = createSignal("")

  const ownedGraphs = createMemo<AccessibleKnowledgeGraph[]>(() =>
    kgQuery.isLoading || kgQuery.isPending
      ? []
      : (kgQuery.data?.knowledgeGraphs ?? []).filter(
          (kg) => kg.owned && kg.canWrite && !kg.isMain
        )
  )

  const submit = async () => {
    const session = props.session
    const appID = target()
    if (!session || !appID) return
    await move.mutateAsync({ sessionId: session.id, targetAppID: appID })
    props.onClose()
  }

  return (
    <Dialog
      open={props.session !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent class="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move to dedicated graph</DialogTitle>
          <DialogDescription>
            Move{" "}
            <span class="font-medium text-foreground">
              {props.session?.title || "this agent"}
            </span>
            's memories into a dedicated graph. The agent will write there from
            now on. Memories shared with other threads are copied, not moved.
          </DialogDescription>
        </DialogHeader>
        <Show
          when={ownedGraphs().length > 0}
          fallback={
            <p class="py-2 text-sm text-muted-foreground">
              You don't have any dedicated graphs yet. Create one in Settings →
              Graphs first.
            </p>
          }
        >
          <div class="space-y-2 py-2">
            <label for="move-thread-target" class="text-sm font-medium">
              Destination graph
            </label>
            <select
              id="move-thread-target"
              value={target()}
              onChange={(e) => setTarget(e.currentTarget.value)}
              class="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
              aria-label="Destination dedicated graph"
            >
              <option value="">Select a graph…</option>
              <For each={ownedGraphs()}>
                {(kg) => (
                  <option value={kg.appID}>{knowledgeGraphLabel(kg)}</option>
                )}
              </For>
            </select>
          </div>
        </Show>
        <DialogFooter>
          <Button variant="ghost" onClick={() => props.onClose()}>
            Cancel
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={!target() || move.isPending}
          >
            {move.isPending ? "Moving…" : "Move memories"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

import { createEffect, Show } from "solid-js"
import AgentConnectionsCard from "@/components/agents/AgentConnectionsCard"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { T } from "@/i18n"
import "./V2ExternalSaveDestinationsDialog.css"

export interface V2ExternalSaveDestinationsDialogProps {
  /** Only an authoritative agent ID may narrow the connection list. */
  agentId?: string
  agentName?: string
  onClose: () => void
  onOpenSetup?: () => void
}

export default function V2ExternalSaveDestinationsDialog(
  props: V2ExternalSaveDestinationsDialogProps
) {
  const { user } = useAuth()
  const kg = useActiveGraphKgID()
  const owner = user()?.uid
  const scope = kg()
  const currentScope = () =>
    !!owner && scope !== undefined && user()?.uid === owner && kg() === scope
  createEffect(() => {
    if (!currentScope()) props.onClose()
  })

  return (
    <Dialog
      open={currentScope()}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <DialogContent
        class="v2-save-destinations-dialog v2-portal-scope"
        data-testid="save-destinations-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <T>Save destinations</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Choose where connected clients save next. Existing chats and
              memories stay where they are.
            </T>
          </DialogDescription>
        </DialogHeader>
        <Show when={currentScope()}>
          <Show when={props.agentId && props.agentName}>
            <p class="v2-save-destinations-context">{props.agentName}</p>
          </Show>
          <AgentConnectionsCard
            agentId={props.agentId}
            destinationsOnly
            onOpenSetup={props.onOpenSetup}
          />
        </Show>
      </DialogContent>
    </Dialog>
  )
}

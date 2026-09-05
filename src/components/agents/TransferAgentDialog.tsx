import { Send } from "lucide-solid"
import { type Component, createMemo, createSignal, Show } from "solid-js"
import {
  type AgentTransfer,
  type ChatAgent,
  chatAgentDisplayName,
} from "@/api/chatAgents"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  useAgentTransfer,
  useCancelAgentTransfer,
  useCreateAgentTransfer,
} from "@/hooks/useChatAgents"
import { msg, T, useT, Var } from "@/i18n"

/**
 * "Transfer to another account…": offers an agent to another user (by
 * @username or email). Nothing changes until they accept in their own Ditto;
 * while the offer is pending the dialog shows it with a Cancel button.
 */
export const TransferAgentDialog: Component<{
  agent: ChatAgent
  /** The agent's current graph ("" = personal main). */
  currentKgID: string
  open: boolean
  onOpenChange: (open: boolean) => void
}> = (props) => {
  const t = useT()
  const kg = () => props.currentKgID || undefined
  const pendingQuery = useAgentTransfer(() => props.agent.id, kg)
  const create = useCreateAgentTransfer()
  const cancel = useCancelAgentTransfer()
  const [target, setTarget] = createSignal("")

  const agentName = () =>
    chatAgentDisplayName(
      props.agent,
      t(msg("Main Agent")),
      t(msg("Untitled agent"))
    )
  const pending = createMemo<AgentTransfer | null>(() =>
    pendingQuery.isPending ? null : (pendingQuery.data ?? null)
  )

  const send = () => {
    const value = target().trim()
    if (!value || create.isPending) return
    create.mutate(
      { agentId: props.agent.id, input: { target: value }, kg: kg() },
      { onSuccess: () => setTarget("") }
    )
  }
  const cancelPending = () => {
    if (cancel.isPending) return
    cancel.mutate({ agentId: props.agent.id, kg: kg() })
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>
              Transfer <Var>{agentName()}</Var> to another account
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>
              The recipient approves the transfer in their own Ditto; nothing
              changes until they do. On approval the agent, its threads,
              memories, sessions and connections move into their Main memory and
              you lose access to it.
            </T>
          </DialogDescription>
        </DialogHeader>

        <Show
          when={pending()}
          fallback={
            <div class="space-y-2">
              <Label for={`transfer-agent-${props.agent.id}`}>
                <T>Recipient</T>
              </Label>
              <Input
                id={`transfer-agent-${props.agent.id}`}
                autocomplete="off"
                placeholder={t(msg("@username or email"))}
                value={target()}
                onInput={(e) => setTarget(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    send()
                  }
                }}
              />
            </div>
          }
        >
          {(transfer) => (
            <div class="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
              <p class="font-medium">
                <T>
                  Waiting for @
                  <Var>
                    {transfer().targetUsername || t(msg("the recipient"))}
                  </Var>{" "}
                  to accept
                </T>
              </p>
              <p class="text-xs text-muted-foreground">
                <T>
                  Expires <Var>{transfer().expiresAt.toLocaleDateString()}</Var>
                </T>
              </p>
            </div>
          )}
        </Show>

        <DialogFooter class="gap-2">
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Close</T>
          </Button>
          <Show
            when={pending()}
            fallback={
              <Button
                disabled={!target().trim() || create.isPending}
                onClick={send}
              >
                <Send class="h-4 w-4" />
                <Show when={create.isPending} fallback={<T>Send transfer</T>}>
                  <T>Sending…</T>
                </Show>
              </Button>
            }
          >
            <Button
              variant="outline"
              class="border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={cancel.isPending}
              onClick={cancelPending}
            >
              <Show when={cancel.isPending} fallback={<T>Cancel transfer</T>}>
                <T>Cancelling…</T>
              </Show>
            </Button>
          </Show>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default TransferAgentDialog

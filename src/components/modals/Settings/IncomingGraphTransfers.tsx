import { queryData } from "@/lib/queryData"
import {
  ArrowLeftRight,
  Bot,
  Check,
  Loader2,
  X,
} from "@/components/shell/AppIcons"
import { type Component, createMemo, For, Match, Show, Switch } from "solid-js"
import type { IncomingGraphTransfer } from "@/api/appStore"
import type { AgentTransfer } from "@/api/chatAgents"
import { Button } from "@/components/ui/button"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useAcceptGraphTransfer,
  useDeclineGraphTransfer,
  useIncomingGraphTransfers,
} from "@/hooks/useAppStore"
import {
  useAcceptAgentTransfer,
  useDeclineAgentTransfer,
  useIncomingAgentTransfers,
} from "@/hooks/useChatAgents"
import { msg, T, useT, Var } from "@/i18n"

// IncomingGraphTransfers — the recipient's inbox: graphs and agents another
// account has offered to transfer to you. Accept reparents the graph (or moves
// the agent into your personal Space); decline dismisses it. Hidden when empty.
const IncomingGraphTransfers: Component = () => (
  <>
    <GraphTransfersInbox />
    <AgentTransfersInbox />
  </>
)

const GraphTransfersInbox: Component = () => {
  const t = useT()
  const incoming = useIncomingGraphTransfers()
  const accept = useAcceptGraphTransfer()
  const decline = useDeclineGraphTransfer()
  const { showConfirmationDialog } = useConfirmationDialog()

  const transfers = createMemo<IncomingGraphTransfer[]>(() =>
    incoming.isPending ? [] : (queryData(incoming)?.transfers ?? [])
  )

  const confirmAccept = (transfer: IncomingGraphTransfer) => {
    const isCompany = transfer.targetType === "company"
    showConfirmationDialog({
      title: t(msg("Accept Space transfer")),
      content: isCompany
        ? t(
            msg(
              `Take ownership of "{{name}}" for {{company}}? The company will co-own this Space (no data moves; the sender's keys keep working).`
            ),
            {
              name: transfer.graphName || transfer.appID,
              company: transfer.companyName || t(msg("your company")),
            }
          )
        : t(
            msg(
              `Take ownership of "{{name}}" from @{{sender}}? Its memories move into your account and become yours to manage.`
            ),
            {
              name: transfer.graphName || transfer.appID,
              sender: transfer.fromUsername || t(msg("the sender")),
            }
          ),
      confirmLabel: t(msg("Accept")),
      onConfirm: () => accept.mutate(transfer.transferId),
    })
  }

  return (
    <Show
      when={
        transfers().length > 0 || (incoming.isError && transfers().length === 0)
      }
    >
      <div class="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
        <p class="flex items-center gap-2 text-sm font-semibold">
          <ArrowLeftRight class="h-4 w-4" /> <T>Space transfers for you</T>
        </p>
        <Switch>
          <Match when={incoming.isError && transfers().length === 0}>
            <p class="text-xs text-destructive">
              <T>Couldn't check for incoming Space transfers.</T>{" "}
              <button
                type="button"
                class="underline"
                onClick={() => incoming.refetch()}
              >
                <T>Retry</T>
              </button>
            </p>
          </Match>
          <Match when={transfers().length > 0}>
            <ul class="space-y-2">
              <For each={transfers()}>
                {(transfer) => (
                  <li class="flex items-center justify-between gap-3 rounded-md border border-border bg-background p-2.5">
                    <div class="min-w-0">
                      <p class="truncate text-sm font-medium">
                        {transfer.graphName || transfer.appID}
                      </p>
                      <p class="truncate text-[11px] text-muted-foreground">
                        <T>
                          from @
                          <Var>
                            {transfer.fromUsername ||
                              transfer.fromEmail ||
                              t(msg("another account"))}
                          </Var>
                        </T>
                        <Show
                          when={
                            transfer.targetType === "company" &&
                            transfer.companyName
                          }
                        >
                          {" · "}
                          <T>
                            for <Var>{transfer.companyName}</Var>
                          </T>
                        </Show>
                      </p>
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        disabled={accept.isPending}
                        onClick={() => confirmAccept(transfer)}
                      >
                        <Check class="h-3.5 w-3.5" /> <T>Accept</T>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        class="text-muted-foreground hover:text-destructive"
                        disabled={decline.isPending || accept.isPending}
                        onClick={() => decline.mutate(transfer.transferId)}
                        aria-label={t(msg("Decline transfer"))}
                        title={t(msg("Decline"))}
                      >
                        <X class="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </li>
                )}
              </For>
            </ul>
          </Match>
        </Switch>
      </div>
    </Show>
  )
}

// Agents offered to you. Accepting moves the agent — threads, memories,
// sessions and connections — into your personal Space.
const AgentTransfersInbox: Component = () => {
  const t = useT()
  const incoming = useIncomingAgentTransfers()
  const accept = useAcceptAgentTransfer()
  const decline = useDeclineAgentTransfer()
  const { showConfirmationDialog } = useConfirmationDialog()

  const transfers = createMemo<AgentTransfer[]>(() =>
    incoming.isPending ? [] : (queryData(incoming)?.transfers ?? [])
  )

  const accepting = (transfer: AgentTransfer) =>
    accept.isPending && accept.variables?.transferId === transfer.transferId

  const confirmAccept = (transfer: AgentTransfer) => {
    showConfirmationDialog({
      title: t(msg("Accept agent transfer")),
      content: t(
        msg(
          `Take over "{{name}}" from @{{sender}}? The agent, its threads, memories, sessions and connections move into your personal Space. Its endpoint keys keep working and become yours to manage. MCP keys the sender connected stop working, so connect your own.`
        ),
        {
          name: transfer.agentName || transfer.agentId,
          sender: transfer.fromUsername || t(msg("the sender")),
        }
      ),
      confirmLabel: t(msg("Accept")),
      onConfirm: () => accept.mutate({ transferId: transfer.transferId }),
    })
  }

  return (
    <Show
      when={
        transfers().length > 0 || (incoming.isError && transfers().length === 0)
      }
    >
      <div class="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
        <p class="flex items-center gap-2 text-sm font-semibold">
          <Bot class="h-4 w-4" /> <T>Agent transfers for you</T>
        </p>
        <Switch>
          <Match when={incoming.isError && transfers().length === 0}>
            <p class="text-xs text-destructive">
              <T>Couldn't check for incoming agent transfers.</T>{" "}
              <button
                type="button"
                class="underline"
                onClick={() => incoming.refetch()}
              >
                <T>Retry</T>
              </button>
            </p>
          </Match>
          <Match when={transfers().length > 0}>
            <ul class="space-y-2">
              <For each={transfers()}>
                {(transfer) => (
                  <li class="flex items-center justify-between gap-3 rounded-md border border-border bg-background p-2.5">
                    <div class="min-w-0">
                      <p class="truncate text-sm font-medium">
                        {transfer.agentName || transfer.agentId}
                      </p>
                      <p class="truncate text-[11px] text-muted-foreground">
                        <T>
                          from @
                          <Var>
                            {transfer.fromUsername ||
                              transfer.fromEmail ||
                              t(msg("another account"))}
                          </Var>
                        </T>
                        {" · "}
                        <T>
                          expires{" "}
                          <Var>
                            {new Date(transfer.expiresAt).toLocaleDateString()}
                          </Var>
                        </T>
                      </p>
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                      {/* Accepting re-homes every thread, memory and key of the
                          agent; that can take a while, so the row says so. */}
                      <Button
                        size="sm"
                        disabled={accept.isPending || decline.isPending}
                        aria-busy={accepting(transfer) ? "true" : "false"}
                        onClick={() => confirmAccept(transfer)}
                      >
                        <Show
                          when={accepting(transfer)}
                          fallback={
                            <>
                              <Check class="h-3.5 w-3.5" /> <T>Accept</T>
                            </>
                          }
                        >
                          <Loader2 class="h-3.5 w-3.5 animate-spin" />{" "}
                          <T>Accepting…</T>
                        </Show>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        class="text-muted-foreground hover:text-destructive"
                        disabled={decline.isPending || accept.isPending}
                        onClick={() => decline.mutate(transfer.transferId)}
                        aria-label={t(msg("Decline agent transfer"))}
                        title={t(msg("Decline"))}
                      >
                        <X class="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </li>
                )}
              </For>
            </ul>
          </Match>
        </Switch>
      </div>
    </Show>
  )
}

export default IncomingGraphTransfers

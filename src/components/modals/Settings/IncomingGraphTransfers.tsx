import { ArrowLeftRight, Check, X } from "@/components/v2/V2AppIcons"
import { type Component, createMemo, For, Match, Show, Switch } from "solid-js"
import type { IncomingGraphTransfer } from "@/api/appStore"
import { Button } from "@/components/ui/button"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useAcceptGraphTransfer,
  useDeclineGraphTransfer,
  useIncomingGraphTransfers,
} from "@/hooks/useAppStore"

// IncomingGraphTransfers — the recipient's inbox: graphs another account has
// offered to transfer to you. Accept reparents the graph + ownership to you;
// decline dismisses it. Hidden when empty.
const IncomingGraphTransfers: Component = () => {
  const incoming = useIncomingGraphTransfers()
  const accept = useAcceptGraphTransfer()
  const decline = useDeclineGraphTransfer()
  const { showConfirmationDialog } = useConfirmationDialog()

  const transfers = createMemo<IncomingGraphTransfer[]>(() =>
    incoming.isLoading || incoming.isPending
      ? []
      : (incoming.data?.transfers ?? [])
  )

  const confirmAccept = (t: IncomingGraphTransfer) => {
    const isCompany = t.targetType === "company"
    showConfirmationDialog({
      title: "Accept workspace transfer",
      content: isCompany
        ? `Take ownership of "${t.graphName || t.appID}" for ${t.companyName || "your company"}? The company will co-own this workspace (no data moves; the sender's keys keep working).`
        : `Take ownership of "${t.graphName || t.appID}" from @${t.fromUsername || "the sender"}? Its memories move into your account and become yours to manage.`,
      confirmLabel: "Accept",
      onConfirm: () => accept.mutate(t.transferId),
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
          <ArrowLeftRight class="h-4 w-4" /> Workspace transfers for you
        </p>
        <Switch>
          <Match when={incoming.isError && transfers().length === 0}>
            <p class="text-xs text-destructive">
              Couldn't check for incoming workspace transfers.{" "}
              <button
                type="button"
                class="underline"
                onClick={() => incoming.refetch()}
              >
                Retry
              </button>
            </p>
          </Match>
          <Match when={transfers().length > 0}>
            <ul class="space-y-2">
              <For each={transfers()}>
                {(t) => (
                  <li class="flex items-center justify-between gap-3 rounded-md border border-border bg-background p-2.5">
                    <div class="min-w-0">
                      <p class="truncate text-sm font-medium">
                        {t.graphName || t.appID}
                      </p>
                      <p class="truncate text-[11px] text-muted-foreground">
                        from @
                        {t.fromUsername || t.fromEmail || "another account"}
                        <Show
                          when={t.targetType === "company" && t.companyName}
                        >
                          {" "}
                          · for {t.companyName}
                        </Show>
                      </p>
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        disabled={accept.isPending}
                        onClick={() => confirmAccept(t)}
                      >
                        <Check class="h-3.5 w-3.5" /> Accept
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        class="text-muted-foreground hover:text-destructive"
                        disabled={decline.isPending}
                        onClick={() => decline.mutate(t.transferId)}
                        aria-label="Decline transfer"
                        title="Decline"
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

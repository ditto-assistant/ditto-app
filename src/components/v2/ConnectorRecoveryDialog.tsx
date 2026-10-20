import { ErrorBoundary, lazy, Match, Show, Suspense, Switch } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useChatApps } from "@/components/modals/Settings/useChatApps"
import { T, Var } from "@/i18n"

const ChatAppDialog = lazy(async () => ({
  default: (await import("@/components/modals/Settings/ChatAppDialog"))
    .ChatAppDialog,
}))

interface RecoveryProps {
  provider: string
  providerLabel: string
  onClose: () => void
}

function RecoveryStatus(
  props: RecoveryProps & { pending?: boolean; onRetry?: () => void }
) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <T>
              Manage <Var>{props.providerLabel}</Var> connection
            </T>
          </DialogTitle>
          <DialogDescription>
            <Show
              when={props.pending}
              fallback={
                <T>
                  Connection settings couldn't be loaded. Your chat and draft
                  are still here.
                </T>
              }
            >
              <T>Loading connection settings…</T>
            </Show>
          </DialogDescription>
        </DialogHeader>
        <Show when={props.onRetry}>
          <Button
            class="min-h-11"
            variant="outline"
            onClick={() => props.onRetry?.()}
          >
            <T>Retry</T>
          </Button>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

function RecoveryContent(props: RecoveryProps) {
  const chat = useChatApps()
  const app = () =>
    chat.apps().find((entry) => entry.id === props.provider) ?? null
  return (
    <Switch fallback={<RecoveryStatus {...props} onRetry={chat.retryLists} />}>
      <Match when={chat.loading()}>
        <RecoveryStatus {...props} pending />
      </Match>
      <Match when={app()}>
        <ChatAppDialog
          app={app()}
          paidPlanRequired={chat.requiresPaidPlan?.()}
          billingChecking={
            chat.billingChecking?.() ||
            (chat.billingReady?.() === false && !chat.billingError?.())
          }
          billingError={chat.billingError?.()}
          onRetryBilling={() => void chat.retryBilling?.()}
          onViewPlans={() => {
            props.onClose()
            chat.openPlans()
          }}
          onRefresh={chat.refreshConnections}
          onOpenChange={(open) => {
            if (!open) props.onClose()
          }}
          onConnect={chat.handleConnect}
          onDisconnect={chat.handleDisconnect}
        />
      </Match>
    </Switch>
  )
}

/** Provider management stays over the chat so closing preserves its draft and reader. */
export default function ConnectorRecoveryDialog(props: RecoveryProps) {
  return (
    <ErrorBoundary
      fallback={(_error, reset) => (
        <RecoveryStatus {...props} onRetry={reset} />
      )}
    >
      <Suspense fallback={<RecoveryStatus {...props} pending />}>
        <RecoveryContent {...props} />
      </Suspense>
    </ErrorBoundary>
  )
}

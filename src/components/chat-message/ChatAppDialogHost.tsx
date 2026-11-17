import { createMemo, Match, Show, Switch } from "solid-js"
import { ChatAppDialog } from "@/components/modals/Settings/ChatAppDialog"
import { useChatApps } from "@/components/modals/Settings/useChatApps"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { T } from "@/i18n"
import {
  clearOnboardingReturn,
  setOnboardingReturn,
} from "@/lib/onboardingReturn"

/**
 * A chat app's connect dialog, opened in place over the chat instead of in
 * Settings › Apps (DITTO-2778). Conversational onboarding never leaves the
 * chat: a same-tab OAuth trip (Slack history sync) comes back here too.
 */
export default function ChatAppDialogHost(props: {
  /** The chat app to connect; null when no dialog is open. */
  appId: string | null
  onClose: () => void
}) {
  const chat = useChatApps({ where: "Chat › Connect an app" })
  const app = createMemo(
    () => chat.apps().find((entry) => entry.id === props.appId) ?? null
  )
  // The chat return is only for the trip to an authorize page, which leaves
  // this tab. Anything else that ends the dialog clears it, so it never
  // lingers for a later Settings › Apps trip to pick up.
  let leaving = false
  const close = () => {
    if (!leaving) clearOnboardingReturn()
    props.onClose()
  }
  const onOpenChange = (open: boolean) => {
    if (!open) close()
  }
  return (
    <Show
      when={app()}
      fallback={
        // Still loading, failed, or loaded without this app: say which,
        // never an empty dialog (or nothing at all) after a tap.
        <Dialog open={props.appId !== null} onOpenChange={onOpenChange}>
          <DialogContent class="sm:max-w-sm">
            <DialogTitle>
              <T>Connect an app</T>
            </DialogTitle>
            <Switch>
              <Match when={chat.error()}>
                <DialogDescription>
                  <T>
                    Your apps couldn't load. Check your connection and try
                    again.
                  </T>
                </DialogDescription>
                <Button type="button" onClick={() => void chat.retryLists()}>
                  <T>Try again</T>
                </Button>
              </Match>
              <Match when={chat.loading()}>
                <DialogDescription>
                  <T>Loading your apps…</T>
                </DialogDescription>
              </Match>
              <Match when>
                <DialogDescription>
                  <T>This app can't be connected right now.</T>
                </DialogDescription>
                <Button type="button" variant="outline" onClick={close}>
                  <T>Close</T>
                </Button>
              </Match>
            </Switch>
          </DialogContent>
        </Dialog>
      }
    >
      <ChatAppDialog
        app={app()}
        paidPlanRequired={chat.requiresPaidPlan()}
        billingChecking={!chat.billingReady() && !chat.billingError()}
        billingError={chat.billingError()}
        onRetryBilling={() => void chat.retryBilling()}
        onRefresh={chat.refreshConnections}
        onOpenChange={onOpenChange}
        onConnect={async (provider, creds, signal) => {
          // A same-tab OAuth connector leaves this page; come back to the chat.
          leaving = false
          setOnboardingReturn("/")
          let step: Awaited<ReturnType<typeof chat.handleConnect>>
          try {
            step = await chat.handleConnect(provider, creds, signal)
          } catch (error) {
            clearOnboardingReturn()
            throw error
          }
          // handleConnect has already sent the tab to the authorize page for an
          // oauth challenge, so the marker is (re)set even if the dialog was
          // closed while the connect was pending.
          leaving = step.kind === "challenge" && step.challenge.kind === "oauth"
          if (leaving) setOnboardingReturn("/")
          else clearOnboardingReturn()
          if (step.kind === "done" && !signal?.aborted) props.onClose()
          return step
        }}
        onDisconnect={chat.handleDisconnect}
      />
    </Show>
  )
}

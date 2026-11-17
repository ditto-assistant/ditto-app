import { createMemo, Show } from "solid-js"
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
  return (
    <Show
      when={app()}
      fallback={
        // The catalog is still loading, or failed: say so, never an empty
        // dialog (or nothing at all) after a tap.
        <Dialog
          open={props.appId !== null}
          onOpenChange={(open) => {
            if (!open) props.onClose()
          }}
        >
          <DialogContent class="sm:max-w-sm">
            <DialogTitle>
              <T>Connect an app</T>
            </DialogTitle>
            <Show
              when={chat.error()}
              fallback={
                <DialogDescription>
                  <T>Loading your apps…</T>
                </DialogDescription>
              }
            >
              <DialogDescription>
                <T>
                  Your apps couldn't load. Check your connection and try again.
                </T>
              </DialogDescription>
              <Button type="button" onClick={() => void chat.retryLists()}>
                <T>Try again</T>
              </Button>
            </Show>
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
        onOpenChange={(open) => {
          if (!open) props.onClose()
        }}
        onConnect={async (provider, creds, signal) => {
          // A same-tab OAuth connector leaves this page; come back to the chat.
          setOnboardingReturn("/")
          const step = await chat.handleConnect(provider, creds, signal)
          // Kept only for a trip that leaves this tab; anything else would
          // leave a marker a later Settings › Apps trip could pick up.
          if (step.kind !== "challenge" || step.challenge.kind !== "oauth")
            clearOnboardingReturn()
          if (step.kind === "done" && !signal?.aborted) props.onClose()
          return step
        }}
        onDisconnect={chat.handleDisconnect}
      />
    </Show>
  )
}

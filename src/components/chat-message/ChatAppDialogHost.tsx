import { createMemo } from "solid-js"
import { ChatAppDialog } from "@/components/modals/Settings/ChatAppDialog"
import { useChatApps } from "@/components/modals/Settings/useChatApps"
import { setOnboardingReturn } from "@/lib/onboardingReturn"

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
        if (step.kind === "done" && !signal?.aborted) props.onClose()
        return step
      }}
      onDisconnect={chat.handleDisconnect}
    />
  )
}

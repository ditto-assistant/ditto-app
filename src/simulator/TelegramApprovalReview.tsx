/** Synthetic presentation fixture; provider sends never leave the simulator. */
import { ToolApprovalCard } from "@/components/chat-message/ToolApprovalCard"
import { telegramApprovalReviewReads } from "./telegramApprovalReviewRequests"
export { prepareTelegramApprovalReview } from "./telegramApprovalReviewRequests"

declare global {
  interface Window {
    /** Simulator only: reads of the current sample Telegram row. */
    __dittoTelegramReviewReads?: () => number
  }
}

export function TelegramApprovalReview(props: { id: string }) {
  window.__dittoTelegramReviewReads = telegramApprovalReviewReads
  // portal-scope: the app's typography (brand-kit-fonts.css) applies to this
  // body-mounted fixture the way it does inside the product shell.
  return (
    <section
      aria-label="Telegram approval review"
      class="portal-scope fixed inset-x-4 top-24 z-40 mx-auto max-w-xl rounded-xl border border-border bg-background p-4 shadow-lg"
    >
      <p class="mb-3 text-sm text-muted-foreground">
        Simulator · Sample Telegram draft
      </p>
      <ToolApprovalCard
        proposal={{
          kind: "tool_approval_proposal",
          approvalId: props.id,
          spec: { approvalId: props.id, toolName: "telegram_send_message" },
        }}
      />
    </section>
  )
}

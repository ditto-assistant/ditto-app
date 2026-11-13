/** Synthetic presentation fixture; provider sends never leave the simulator. */
import { ToolApprovalCard } from "@/components/chat-message/ToolApprovalCard"
export { prepareTelegramApprovalReview } from "./telegramApprovalReviewRequests"

export function TelegramApprovalReview(props: { id: string }) {
  return (
    <section
      aria-label="Telegram approval review"
      class="fixed inset-x-4 top-24 z-40 mx-auto max-w-xl rounded-xl border border-border bg-background p-4 shadow-lg"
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

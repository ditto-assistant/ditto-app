/** Synthetic presentation fixture; provider sends never leave the simulator. */
import { ToolApprovalCard } from "@/components/chat-message/ToolApprovalCard"
import { setSimulatorOverride } from "./simulatorOverrides"

export function prepareWhatsAppApprovalReview(uncertain = false) {
  const id = uncertain ? "review-whatsapp-uncertain" : "review-whatsapp-send"
  const row = {
    id,
    status: "pending",
    toolName: "whatsapp_send_message",
    toolTitle: "Send WhatsApp message",
    summary: "Reply to the sample conversation",
    arguments: {
      conversation: "Sample conversation",
      text: "Thanks, that works for me.",
    },
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }
  const applied = {
    ...row,
    status: "applied",
    result: {
      status: uncertain ? "uncertain" : "succeeded",
      is_from_self: !uncertain,
    },
  }
  const path = `/api/v5/tool-approvals/${id}`
  // The follow-up GET is deliberately slow. POST already owns the outcome.
  setSimulatorOverride(new RegExp(`${path}$`), {
    method: "GET",
    status: 200,
    body: applied,
    delayMs: 5000,
  })
  setSimulatorOverride(new RegExp(`${path}(?:\\?|$)`), {
    method: "GET",
    status: 200,
    body: row,
    times: 1,
  })
  setSimulatorOverride(`${path}/approve`, {
    method: "POST",
    status: 200,
    body: applied,
    delayMs: 800,
  })
  setSimulatorOverride(`${path}/reject`, {
    method: "POST",
    status: 200,
    body: { ...row, status: "rejected" },
  })
  return id
}

export function WhatsAppApprovalReview(props: { id: string }) {
  return (
    <section
      aria-label="WhatsApp approval review"
      class="fixed inset-x-4 top-24 z-40 mx-auto max-w-xl rounded-xl border border-border bg-background p-4 shadow-lg"
    >
      <p class="mb-3 text-sm text-muted-foreground">
        Simulator · Sample WhatsApp reply
      </p>
      <ToolApprovalCard
        proposal={{
          kind: "tool_approval_proposal",
          approvalId: props.id,
          spec: { approvalId: props.id, toolName: "whatsapp_send_message" },
        }}
      />
    </section>
  )
}

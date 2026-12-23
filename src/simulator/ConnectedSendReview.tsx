/** Synthetic presentation fixture; provider sends never leave the simulator. */
import { Show } from "solid-js"
import { ComposioActionApprovalCard } from "@/components/chat-message/ComposioActionApprovalCard"
import { ToolApprovalCard } from "@/components/chat-message/ToolApprovalCard"
import {
  connectedSendComposioTool,
  connectedSendContactQueries,
  connectedSendSource,
  connectedSendToolName,
  type ConnectedSendVariant,
} from "./connectedSendReviewRequests"
export { prepareConnectedSendReview } from "./connectedSendReviewRequests"

declare global {
  interface Window {
    /** Simulator only: contact queries the sample answered. */
    __dittoConnectedSendContactQueries?: () => string[]
  }
}

export function ConnectedSendReview(props: {
  id: string
  variant: ConnectedSendVariant
}) {
  window.__dittoConnectedSendContactQueries = connectedSendContactQueries
  const [toolkit, app, tool] = connectedSendComposioTool(props.variant)
  // portal-scope: the app's typography applies to this body-mounted
  // fixture the way it does inside the product shell.
  return (
    <section
      aria-label="Connected send approval review"
      class="portal-scope fixed inset-x-4 top-24 z-40 mx-auto max-h-[calc(100dvh-7rem)] max-w-xl overflow-y-auto rounded-xl border border-border bg-background p-4 shadow-lg"
    >
      <p class="mb-3 text-sm text-muted-foreground">
        Simulator · Sample {props.variant} draft
      </p>
      <Show
        when={connectedSendSource(props.variant) === "composio"}
        fallback={
          <ToolApprovalCard
            proposal={{
              kind: "tool_approval_proposal",
              approvalId: props.id,
              spec: {
                approvalId: props.id,
                toolName: connectedSendToolName(props.variant),
              },
            }}
          />
        }
      >
        <ComposioActionApprovalCard
          proposal={{
            kind: "composio_action_proposal",
            proposalId: props.id,
            status: "awaiting_confirmation",
            message: "",
            spec: {
              proposalId: props.id,
              appName: app,
              toolkitSlug: toolkit,
              actionName: "Send",
              toolSlug: tool,
              account: "ca_sample_pinned",
              arguments: {},
              expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
            },
          }}
        />
      </Show>
    </section>
  )
}

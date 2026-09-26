import { Check, Loader2, ShieldAlert, X } from "lucide-solid"
import {
  Component,
  createMemo,
  createResource,
  createSignal,
  For,
  Show,
} from "solid-js"
import { z } from "zod"
import {
  approveToolApproval,
  getToolApproval,
  rejectToolApproval,
  type ToolApprovalStatus,
} from "@/api/toolApprovals"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"

/**
 * Envelope the backend returns in place of a held tool call (backend
 * pkg/api/v2/chatv2-tool-approval.go). The call has NOT run; it waits in the
 * tool_approvals queue until the user answers this card or it expires.
 */
export const ToolApprovalProposalSchema = z.object({
  kind: z.literal("tool_approval_proposal"),
  approvalId: z.string().optional(),
  status: z.string().default("awaiting_confirmation"),
  message: z.string().default(""),
  spec: z.object({
    approvalId: z.string().min(1),
    toolName: z.string(),
    toolTitle: z.string().optional(),
    summary: z.string().default(""),
    arguments: z.record(z.string(), z.unknown()).default({}),
    expiresAt: z.string().optional(),
  }),
})

export type ToolApprovalProposal = z.infer<typeof ToolApprovalProposalSchema>

export function parseToolApprovalProposal(
  value: unknown
): ToolApprovalProposal | null {
  const result = ToolApprovalProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

type CardState =
  | "pending"
  | "approving"
  | "rejecting"
  | "applied"
  | "rejected"
  | "failed"
  | "expired"
  | "error"

// Fields shown as readable rows, in this order. Everything else stays under
// "Review exact arguments" so an unfamiliar tool still shows the full call.
const HIGHLIGHT_FIELDS = [
  "to",
  "cc",
  "bcc",
  "subject",
  "summary",
  "title",
  "name",
  "start",
  "end",
  "location",
  "attendees",
  "body",
  "content",
  "description",
] as const

const FIELD_LABELS: Record<(typeof HIGHLIGHT_FIELDS)[number], string> = {
  to: msg("To"),
  cc: msg("Cc"),
  bcc: msg("Bcc"),
  subject: msg("Subject"),
  summary: msg("Title"),
  title: msg("Title"),
  name: msg("Name"),
  start: msg("Starts"),
  end: msg("Ends"),
  location: msg("Location"),
  attendees: msg("Attendees"),
  body: msg("Message"),
  content: msg("Content"),
  description: msg("Description"),
}

function displayValue(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value)
  }
  if (Array.isArray(value)) {
    const items = value
      .map((item) => displayValue(item))
      .filter((item): item is string => !!item)
    return items.length ? items.join(", ") : null
  }
  return null
}

function stateFromServer(status: ToolApprovalStatus | undefined): CardState {
  switch (status) {
    case "applying":
      return "approving"
    case "applied":
      return "applied"
    case "rejected":
      return "rejected"
    case "failed":
      return "failed"
    case "expired":
      return "expired"
    default:
      return "pending"
  }
}

function isExpired(expiresAt: string | undefined): boolean {
  if (!expiresAt) return false
  const at = Date.parse(expiresAt)
  return Number.isFinite(at) && at <= Date.now()
}

export const ToolApprovalCard: Component<{
  proposal: ToolApprovalProposal
}> = (props) => {
  const t = useT()
  const auth = useAuth()
  const [override, setOverride] = createSignal<CardState | null>(null)
  const [errorMessage, setErrorMessage] = createSignal("")
  const spec = () => props.proposal.spec

  // The envelope is a snapshot from when the call was held; the queue row is
  // the truth after a reload or a decision made elsewhere.
  const [serverState, { refetch }] = createResource(
    () => (auth.user()?.uid ? spec().approvalId : undefined),
    async (approvalId) => {
      const response = await getToolApproval(approvalId)
      if (response.err) throw response.err
      return response.ok
    }
  )

  const state = createMemo<CardState>(() => {
    const local = override()
    if (local) return local
    const server = serverState.error ? undefined : serverState()
    const resolved = stateFromServer(server?.status)
    if (
      resolved === "pending" &&
      isExpired(server?.expiresAt ?? spec().expiresAt)
    ) {
      return "expired"
    }
    return resolved
  })

  const title = () =>
    spec().toolTitle?.trim() ||
    serverState.latest?.toolTitle?.trim() ||
    spec().toolName

  const rows = createMemo(() =>
    HIGHLIGHT_FIELDS.flatMap((key) => {
      const value = displayValue(spec().arguments[key])
      return value ? [{ key, label: FIELD_LABELS[key], value }] : []
    })
  )

  const argumentsJSON = createMemo(() =>
    JSON.stringify(spec().arguments, null, 2)
  )

  const runDecision = async (decision: "approve" | "reject") => {
    if (!auth.user()?.uid) {
      setOverride("error")
      setErrorMessage(t(msg("Sign in again to review this action.")))
      return
    }
    setErrorMessage("")
    setOverride(decision === "approve" ? "approving" : "rejecting")
    const response = await (decision === "approve"
      ? approveToolApproval(spec().approvalId)
      : rejectToolApproval(spec().approvalId))
    if (response.err) {
      // A failed approved call is recorded on the row; re-read it so the card
      // shows the outcome the server settled on instead of a stale button.
      setOverride(null)
      await refetch()
      const latest = serverState.latest
      if (latest?.status === "failed") {
        setErrorMessage(
          latest.error || t(msg("The approved action could not be completed."))
        )
        return
      }
      if (!latest || latest.status === "pending") {
        setOverride("error")
        setErrorMessage(response.err.message)
      }
      return
    }
    setOverride(stateFromServer(response.ok.status))
    if (response.ok.status === "failed") {
      setErrorMessage(
        response.ok.error ||
          t(msg("The approved action could not be completed."))
      )
    }
  }

  const deciding = () => state() === "approving" || state() === "rejecting"

  return (
    <div
      class="my-2 rounded-lg border border-destructive/30 bg-card p-4"
      data-tool-approval={spec().approvalId}
    >
      <div class="flex items-start gap-3">
        <ShieldAlert
          size={18}
          class="mt-0.5 shrink-0 text-destructive"
          aria-hidden="true"
        />
        <div class="min-w-0 flex-1">
          <p class="text-xs font-medium text-destructive">
            <T>Approval required</T>
          </p>
          <h3 class="mt-0.5 font-medium">{title()}</h3>
          <p class="mt-1 text-sm text-muted-foreground">
            <T>Ditto wants to do this with your connected Google account.</T>
          </p>

          <Show when={rows().length > 0}>
            <dl class="mt-3 space-y-1.5 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
              <For each={rows()}>
                {(row) => (
                  <div class="grid grid-cols-[5.5rem_1fr] gap-2">
                    <dt class="text-xs text-muted-foreground">
                      {t(row.label)}
                    </dt>
                    <dd class="min-w-0 whitespace-pre-wrap break-words">
                      {row.value}
                    </dd>
                  </div>
                )}
              </For>
            </dl>
          </Show>

          <details class="mt-3 rounded-md border border-border px-3 py-2">
            <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
              <T>Review exact arguments</T>
            </summary>
            <pre class="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs text-muted-foreground">
              {argumentsJSON()}
            </pre>
          </details>

          <Show when={state() === "pending" || state() === "error"}>
            <p class="mt-2 text-xs text-muted-foreground">
              <T>Nothing happens unless you tap Approve.</T>
            </p>
          </Show>

          <Show when={state() === "failed" || state() === "error"}>
            <p class="mt-2 text-xs text-destructive" role="alert">
              {errorMessage() ||
                serverState.latest?.error ||
                t(msg("The approved action could not be completed."))}
            </p>
          </Show>

          <div class="mt-3 flex gap-2" aria-live="polite">
            <Show
              when={state() === "pending" || deciding() || state() === "error"}
              fallback={
                <span class="flex items-center gap-1 text-sm text-muted-foreground">
                  <Show
                    when={state() === "applied"}
                    fallback={
                      <>
                        <X size={14} aria-hidden="true" />
                        {state() === "rejected" ? (
                          <T>Rejected — nothing was sent or changed</T>
                        ) : state() === "expired" ? (
                          <T>Expired — nothing was sent or changed</T>
                        ) : (
                          <T>The action failed and was not retried</T>
                        )}
                      </>
                    }
                  >
                    <Check size={14} aria-hidden="true" />
                    <T>Approved and done</T>
                  </Show>
                </span>
              }
            >
              <Button
                size="sm"
                variant="destructive"
                class="min-h-9"
                onClick={() => void runDecision("approve")}
                disabled={deciding()}
              >
                <Show when={state() === "approving"} fallback={<T>Approve</T>}>
                  <Loader2 size={14} class="animate-spin" aria-hidden="true" />{" "}
                  <T>Running…</T>
                </Show>
              </Button>
              <Button
                size="sm"
                variant="outline"
                class="min-h-9"
                onClick={() => void runDecision("reject")}
                disabled={deciding()}
              >
                <Show
                  when={state() === "rejecting"}
                  fallback={
                    <>
                      <X size={14} aria-hidden="true" /> <T>Reject</T>
                    </>
                  }
                >
                  <Loader2 size={14} class="animate-spin" aria-hidden="true" />
                </Show>
              </Button>
            </Show>
          </div>
        </div>
      </div>
    </div>
  )
}

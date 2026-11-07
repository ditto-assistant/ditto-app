import { useQuery } from "@tanstack/solid-query"
import { queryData } from "@/lib/queryData"
import { Check, Loader2, ShieldAlert, X } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  Show,
} from "solid-js"
import { z } from "zod"
import {
  approveComposioActionProposal,
  denyComposioActionProposal,
  getComposioActionProposal,
} from "@/api/composio"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { useCardOutcome } from "./cardOutcome"

export const ComposioActionProposalSchema = z.object({
  kind: z.literal("composio_action_proposal"),
  proposalId: z.string().optional(),
  status: z.enum([
    "awaiting_confirmation",
    "pending",
    "executing",
    "approved",
    "denied",
    "failed",
    "expired",
  ]),
  message: z.string().default(""),
  spec: z.object({
    proposalId: z.string(),
    appName: z.string(),
    toolkitSlug: z.string(),
    actionName: z.string(),
    toolSlug: z.string(),
    account: z.string().optional(),
    arguments: z.record(z.string(), z.unknown()),
    expiresAt: z.string(),
    target: z
      .object({
        id: z.string(),
        name: z.string().optional(),
        kind: z.string(),
        mimeType: z.string().optional(),
      })
      .optional(),
  }),
})

export type ComposioActionProposal = z.infer<
  typeof ComposioActionProposalSchema
>

export function parseComposioActionProposal(
  value: unknown
): ComposioActionProposal | null {
  const result = ComposioActionProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

// How often a card whose decision recovered to "executing" re-reads the row
// until the run settles.
const EXECUTING_POLL_MS = 1500

type CardState =
  | "pending"
  | "approving"
  | "denying"
  | "approved"
  | "denied"
  | "failed"
  | "expired"
  | "error"

export const ComposioActionApprovalCard: Component<{
  proposal: ComposioActionProposal
}> = (props) => {
  const t = useT()
  const auth = useAuth()
  const [override, setOverride] = createSignal<CardState | null>(null)
  const [errorMessage, setErrorMessage] = createSignal("")
  const spec = () => props.proposal.spec
  // The agent stopped at this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()
  // True after this card's decision request errored and the row showed the
  // run still executing (another request of ours is running it): the card
  // then follows the row until it settles, and only that settled status is
  // reported. "executing" is never an outcome on its own.
  const [awaitingRun, setAwaitingRun] = createSignal(false)

  const serverQuery = useQuery(() => ({
    queryKey: ["composio-action-proposal", auth.user()?.uid, spec().proposalId],
    enabled: !!auth.user()?.uid,
    refetchInterval: awaitingRun() ? EXECUTING_POLL_MS : false,
    queryFn: async () => {
      const userId = auth.user()?.uid
      if (!userId) throw new Error("Sign in to review this action")
      const response = await getComposioActionProposal(
        userId,
        spec().proposalId
      )
      if (response.err) throw response.err
      return response.ok
    },
  }))
  const serverState = () => queryData(serverQuery)

  const state = createMemo<CardState>(() => {
    const local = override()
    if (local) return local
    switch (serverState()?.status ?? props.proposal.status) {
      case "executing":
        return "approving"
      case "approved":
        return "approved"
      case "denied":
        return "denied"
      case "failed":
        return "failed"
      case "expired":
        return "expired"
      default:
        return "pending"
    }
  })

  // A decision that reached a terminal status resumes the agent, whichever
  // response told us so: the decision's own, or the refetch after an error
  // (a response lost after the server committed it).
  const reportLanded = (status: string | undefined) => {
    if (status === "approved" || status === "denied" || status === "failed") {
      reportOutcome(
        status === "denied" ? "rejected" : status,
        spec().actionName
      )
    }
  }

  createEffect(
    () => (awaitingRun() ? serverState()?.status : undefined),
    (status) => {
      if (!status || status === "executing") return
      setAwaitingRun(false)
      reportLanded(status)
    }
  )

  const runDecision = async (decision: "approve" | "deny") => {
    const userId = auth.user()?.uid
    if (!userId) {
      setOverride("error")
      setErrorMessage(t(msg("Sign in again to review this action.")))
      return
    }
    setOverride(decision === "approve" ? "approving" : "denying")
    const response = await (decision === "approve"
      ? approveComposioActionProposal(userId, spec().proposalId)
      : denyComposioActionProposal(userId, spec().proposalId))
    if (response.err) {
      setOverride(null)
      const refreshed = await serverQuery.refetch()
      if (refreshed.isError) {
        setOverride("error")
        setErrorMessage(response.err.message)
      } else if (refreshed.data?.status === "executing") {
        setAwaitingRun(true)
      } else {
        reportLanded(refreshed.data?.status)
      }
      return
    }
    setOverride(response.ok.status as CardState)
    reportLanded(response.ok.status)
    if (response.ok.status === "failed") {
      setErrorMessage(
        response.ok.error ||
          t(msg("The approved action could not be completed."))
      )
    }
  }

  const argumentsJSON = createMemo(() =>
    JSON.stringify(spec().arguments, null, 2)
  )

  return (
    <div
      class="my-2 rounded-lg border border-destructive/30 bg-card p-4"
      data-composio-action-proposal={spec().proposalId}
    >
      <div class="flex items-start gap-3">
        <ShieldAlert size={18} class="mt-0.5 shrink-0 text-destructive" />
        <div class="min-w-0 flex-1">
          <p class="text-xs font-medium text-destructive">
            <T>Confirmation required</T>
          </p>
          <h3 class="mt-0.5 font-medium">{spec().actionName}</h3>
          <p class="mt-1 text-sm text-muted-foreground">
            <T>Review this action before Ditto runs it in</T> {spec().appName}
            <Show when={spec().account}> · {spec().account}</Show>.
          </p>

          <Show when={spec().target}>
            {(target) => (
              <div class="mt-3 rounded-md border border-border bg-muted/40 px-3 py-2">
                <div class="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                  <span>
                    <T>Target</T>
                  </span>
                  <span>
                    <Show
                      when={target().kind === "folder"}
                      fallback={
                        <Show
                          when={target().kind === "file"}
                          fallback={<T>File or folder</T>}
                        >
                          <T>File</T>
                        </Show>
                      }
                    >
                      <T>Folder</T>
                    </Show>
                  </span>
                </div>
                <p class="mt-0.5 truncate text-sm font-medium">
                  {target().name || target().id}
                </p>
                <Show when={target().name}>
                  <p class="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                    {target().id}
                  </p>
                </Show>
              </div>
            )}
          </Show>

          <details class="mt-3 rounded-md border border-border px-3 py-2">
            <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
              <T>Review exact arguments</T>
            </summary>
            <pre class="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs text-muted-foreground">
              {argumentsJSON()}
            </pre>
          </details>

          <p class="mt-2 text-xs text-muted-foreground">
            <T>The action will run only if you tap Approve.</T>
          </p>

          <Show when={state() === "failed" || state() === "error"}>
            <p class="mt-2 text-xs text-destructive" role="alert">
              {errorMessage() || serverState()?.error}
            </p>
          </Show>

          <div class="mt-3 flex gap-2" aria-live="polite">
            <Show
              when={
                state() === "pending" ||
                state() === "approving" ||
                state() === "denying" ||
                state() === "error"
              }
              fallback={
                <span class="flex items-center gap-1 text-sm text-muted-foreground">
                  <Check size={14} />
                  <Show
                    when={state() === "approved"}
                    fallback={
                      state() === "denied" ? (
                        <T>Rejected — nothing was changed</T>
                      ) : state() === "expired" ? (
                        <T>Expired — nothing was changed</T>
                      ) : (
                        <T>Action failed and was not retried</T>
                      )
                    }
                  >
                    <T>Approved and completed</T>
                  </Show>
                </span>
              }
            >
              <Button
                size="sm"
                variant="destructive"
                onClick={() => void runDecision("approve")}
                disabled={state() === "approving" || state() === "denying"}
              >
                <Show when={state() === "approving"} fallback={<T>Approve</T>}>
                  <Loader2 size={14} class="animate-spin" /> <T>Running…</T>
                </Show>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void runDecision("deny")}
                disabled={state() === "approving" || state() === "denying"}
              >
                <Show
                  when={state() === "denying"}
                  fallback={
                    <>
                      <X size={14} /> <T>Reject</T>
                    </>
                  }
                >
                  <Loader2 size={14} class="animate-spin" />
                </Show>
              </Button>
            </Show>
          </div>
        </div>
      </div>
    </div>
  )
}

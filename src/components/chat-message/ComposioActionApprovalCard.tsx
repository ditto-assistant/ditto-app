import { useQuery, useQueryClient } from "@tanstack/solid-query"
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
  type ComposioActionProposalResponse,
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
  // Approved and running, but the status check keeps failing, so the card
  // cannot say whether it finished. Never offers Approve again.
  | "unconfirmed"

const TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  "approved",
  "denied",
  "failed",
  "expired",
])

const isTerminalStatus = (status: string | undefined) =>
  status !== undefined && TERMINAL_STATUSES.has(status)

/**
 * The card's status from its two sources: the live proposal row and the
 * envelope stored in the conversation. A decision only moves forward
 * (pending → executing → a terminal state), so the more advanced one wins.
 * Preferring the live row unconditionally let a cached `pending` (fetched
 * when the card first mounted, persisted for a day) repaint Approve over a
 * card whose stored envelope already said `approved` — the first click looked
 * like it did nothing and every reload offered Approve again (DITTO-2161).
 * When both are terminal the live row decides.
 */
export function resolveComposioProposalStatus(
  server: string | undefined,
  envelope: string | undefined
): string {
  if (isTerminalStatus(server)) return server as string
  if (isTerminalStatus(envelope)) return envelope as string
  if (server === "executing" || envelope === "executing") return "executing"
  return server ?? envelope ?? "pending"
}

export const composioActionProposalQueryKey = (
  userId: string | undefined,
  proposalId: string
) => ["composio-action-proposal", userId, proposalId] as const

/**
 * Decisions in flight, shared by every card instance. The same proposal can
 * render twice (the tool result and the run_code copy of its envelope), and
 * a component-local "approving" left the other copy's buttons live while the
 * first request was still out, so it could send a second decision.
 */
const [inFlightDecisions, setInFlightDecisions] = createSignal<
  Readonly<Record<string, "approve" | "deny">>
>({})

const inFlightKey = (userId: string, proposalId: string) =>
  `${userId}\u0000${proposalId}`

export const ComposioActionApprovalCard: Component<{
  proposal: ComposioActionProposal
}> = (props) => {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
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
    queryKey: composioActionProposalQueryKey(
      auth.user()?.uid,
      spec().proposalId
    ),
    enabled: !!auth.user()?.uid,
    // A decision card must never paint from a stale answer: the app default
    // (five minutes, persisted to IndexedDB) kept `pending` alive across
    // reloads after the action had already run.
    staleTime: 0,
    // An approval whose request was lost (remount, closed tab), or whose
    // decision errored while the run was still executing (DITTO-2468),
    // settles here instead of spinning until the next reload.
    // Polling stops once a check fails (after the client's own retry): an
    // expired session must not keep hitting the API. The card then says it
    // cannot confirm the outcome and offers a manual check.
    // awaitingRun is read here, not in the callback, so a change re-applies
    // the options.
    // Either way a failed check stops the polling (the card then offers a
    // manual check).
    refetchInterval: awaitingRun()
      ? (query) => (query.state.status !== "error" ? EXECUTING_POLL_MS : false)
      : (query) =>
          query.state.data?.status === "executing" &&
          query.state.status !== "error"
            ? EXECUTING_POLL_MS
            : false,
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

  const inFlight = () => {
    const userId = auth.user()?.uid
    return userId
      ? inFlightDecisions()[inFlightKey(userId, spec().proposalId)]
      : undefined
  }

  const state = createMemo<CardState>(() => {
    const local = override()
    if (local) return local
    const shared = inFlight()
    if (shared) return shared === "approve" ? "approving" : "denying"
    switch (
      resolveComposioProposalStatus(
        serverState()?.status,
        props.proposal.status
      )
    ) {
      case "executing":
        return serverQuery.isError ? "unconfirmed" : "approving"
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
    const key = composioActionProposalQueryKey(userId, spec().proposalId)
    const flightKey = inFlightKey(userId, spec().proposalId)
    // Another copy of this card already sent a decision; wait for it.
    if (inFlightDecisions()[flightKey]) return
    setOverride(null)
    setInFlightDecisions((current) => ({ ...current, [flightKey]: decision }))
    let response: Awaited<ReturnType<typeof approveComposioActionProposal>>
    try {
      response = await (decision === "approve"
        ? approveComposioActionProposal(userId, spec().proposalId)
        : denyComposioActionProposal(userId, spec().proposalId))
      if (!response.err) {
        // Before the in-flight marker is released, so no copy of the card
        // can see `pending` in between.
        await queryClient.cancelQueries({ queryKey: key })
        queryClient.setQueryData<ComposioActionProposalResponse>(
          key,
          response.ok
        )
      }
    } finally {
      setInFlightDecisions((current) => {
        const rest = { ...current }
        delete rest[flightKey]
        return rest
      })
    }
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
    // The decision was written above to the shared (and persisted) query
    // cache, not only this instance: the card remounts when its message
    // re-renders with the rewritten envelope, and a copy of the same proposal
    // can render elsewhere in the turn. Both must read the outcome, not the
    // old pending. The cancel stops a read started before the decision (the
    // card's first load, say) from landing afterwards and restoring pending.
    reportLanded(response.ok.status)
    // Accepted but still running: follow the row and report once it settles.
    if (response.ok.status === "executing") {
      setAwaitingRun(true)
    } else if (response.ok.status === "failed") {
      setErrorMessage(
        response.ok.error ||
          t(msg("The approved action could not be completed."))
      )
    }
  }

  const resultJSON = createMemo(() => {
    const result = serverState()?.result
    if (result === undefined || result === null) return ""
    try {
      return JSON.stringify(result, null, 2) ?? ""
    } catch {
      return ""
    }
  })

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
                <Show
                  when={state() !== "unconfirmed"}
                  fallback={
                    <div class="flex flex-col items-start gap-2">
                      <p class="text-sm text-muted-foreground" role="status">
                        {t(
                          msg(
                            "Approved, but Ditto couldn't check whether it finished. It will not run again."
                          )
                        )}
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void serverQuery.refetch()}
                      >
                        <T>Check again</T>
                      </Button>
                    </div>
                  }
                >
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
                </Show>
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

          <Show when={state() === "approved" && resultJSON()}>
            <details class="mt-3 rounded-md border border-border px-3 py-2">
              <summary class="cursor-pointer text-xs font-medium text-muted-foreground">
                <T>Result</T>
              </summary>
              <pre class="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs text-muted-foreground">
                {resultJSON()}
              </pre>
            </details>
          </Show>
        </div>
      </div>
    </div>
  )
}

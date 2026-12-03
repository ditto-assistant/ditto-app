import { createEffect, createSignal } from "solid-js"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { toast } from "@/lib/toast"
import { toUserFacingError } from "@/lib/errors"
import { notify } from "@/lib/notify"
import {
  DAILY_ON_DEMAND_INSIGHT_LIMIT,
  generateInsight,
  getInsight,
  getLatestInsight,
  InsightReport,
  InsightScopeInput,
} from "@/api/insights"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { msg, useT } from "@/i18n"
import { hasErrorStatus, isTerminalPollError } from "@/types/errors"

// While polling for a freshly-imported report (generated asynchronously by the
// import worker), check this often and give up after this long.
const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 3 * 60 * 1000

// On-demand generation is async too: POST returns a "pending" report and a
// background worker fills it in. We poll the report by id until it settles. The
// timeout sits just above the backend's build timeout so we don't give up early.
const GEN_POLL_INTERVAL_MS = 2500
const GEN_POLL_TIMEOUT_MS = 5.5 * 60 * 1000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type InsightPollOutcome =
  | { kind: "settled"; report: InsightReport }
  | { kind: "error"; error: Error }
  | { kind: "timeout" }

/**
 * Poll a pending report by id until its build settles (ready/failed), a
 * terminal HTTP error ends the poll, or the timeout passes. Transient fetch
 * errors are retried so a network blip does not lose a running build.
 */
async function pollUntilSettled(reportId: string): Promise<InsightPollOutcome> {
  const deadline = Date.now() + GEN_POLL_TIMEOUT_MS
  while (Date.now() < deadline) {
    await sleep(GEN_POLL_INTERVAL_MS)
    const res = await getInsight(reportId)
    if (res.err) {
      if (isTerminalPollError(res.err)) {
        return { kind: "error", error: res.err }
      }
      continue // transient — keep polling
    }
    if (res.ok && res.ok.status !== "pending") {
      return { kind: "settled", report: res.ok }
    }
  }
  return { kind: "timeout" }
}

function insightQueryKey(uid: string | undefined, kg: string | undefined) {
  return ["insight-latest", uid, kg]
}

/**
 * useInsightReport exposes the user's latest memory insight report plus an
 * on-demand generate action.
 *
 * Pass `poll: true` (e.g. on the import-completion screen) to keep refetching
 * until a report appears — the import worker produces it a little after the
 * commit finishes. A 404 ("no report yet") is surfaced as `null`, not an error.
 */
export function useInsightReport(options: { poll?: boolean } = {}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  const [generating, setGenerating] = createSignal(false)
  const startedAt = Date.now()
  // Scope to the RESOLVED kg_id (not the ?graph= alias) so insights read the
  // active graph's OWNER namespace — a transferred/company graph's reports live
  // under the original owner's kg_id. See useAtlasStatus for the full rationale.
  const activeKgID = useActiveGraphKgID()

  const query = useQuery(() => ({
    queryKey: insightQueryKey(user()?.uid, activeKgID()),
    queryFn: async (): Promise<InsightReport | null> => {
      const kg = activeKgID()
      if (kg === undefined) return null
      const res = await getLatestInsight(kg)
      if (res.err) {
        if (hasErrorStatus(res.err, 404)) return null
        throw res.err
      }
      return res.ok ?? null
    },
    enabled: !!user()?.uid && activeKgID() !== undefined,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchInterval: options.poll
      ? (q: { state: { data?: InsightReport | null; error?: unknown } }) => {
          if (q.state.data) return false // got it
          if (isTerminalPollError(q.state.error)) return false
          if (Date.now() - startedAt > POLL_TIMEOUT_MS) return false
          return POLL_INTERVAL_MS
        }
      : false,
  }))

  /**
   * Generate a report on demand. Pass a `scope` to restrict it to a time window
   * and/or subject group; omit it for a whole-graph digest.
   *
   * Generation is async: the POST returns a "pending" report, which we show
   * immediately (building state) and then poll by id until it becomes ready or
   * failed. `generating()` stays true for the whole build so the UI keeps its
   * busy state. The settled report becomes the latest and we refresh the
   * browsable history + rate-limit accounting.
   */
  const generate = async (
    scope?: InsightScopeInput
  ): Promise<InsightReport | null> => {
    // Capture the user id up front: the cache writes below happen after the
    // await, and reading user()?.uid then could target a different account if
    // identity changes mid-flight (e.g. sign-out/sign-in).
    const uid = user()?.uid
    if (!uid) return null
    if (generating()) return null
    // Capture the KG up front too, so the cache writes below target the graph
    // the report was generated for (not whatever is selected when they resolve).
    const kg = activeKgID()
    if (kg === undefined) return null
    setGenerating(true)
    try {
      const res = await generateInsight(scope, kg)
      if (res.err) {
        if (hasErrorStatus(res.err, 429)) {
          toast.error(
            t(
              msg(
                "Daily insight limit reached ({{limit}} per day). Try again later."
              ),
              { limit: DAILY_ON_DEMAND_INSIGHT_LIMIT }
            )
          )
          // Refresh the rate-limit accounting so the button reflects the cap.
          queryClient.invalidateQueries({
            queryKey: ["insight-rate-limit", uid],
          })
        } else if (hasErrorStatus(res.err, 422)) {
          toast.error(t(msg("Not enough memory yet to generate insights.")))
        } else if (hasErrorStatus(res.err, 400)) {
          toast.error(
            t(msg("That insight scope isn't valid — adjust it and retry."))
          )
        } else {
          toast.error(
            t(msg("Couldn't generate insights: {{error}}"), {
              error: res.err.message,
            })
          )
        }
        return null
      }

      const pending = res.ok ?? null
      if (!pending) return null
      const previous = queryClient.getQueryData<InsightReport | null>(
        insightQueryKey(uid, kg)
      )
      // Show the pending report right away (building state) and account for the
      // slot it just consumed.
      queryClient.setQueryData(insightQueryKey(uid, kg), pending)
      queryClient.invalidateQueries({
        queryKey: ["insight-rate-limit", uid],
      })

      const outcome = await pollUntilSettled(pending.id)
      // Generation runs for minutes. By the time it settles the user has
      // usually moved on, so these outcomes go to the inbox as well as the
      // toast — "both", not "toast": if they ARE still watching, the toast is
      // still the fastest way to tell them.
      if (outcome.kind === "error") {
        // Restore the prior report (or null) if nothing newer superseded this
        // pending stub, so the UI does not stay stuck in a "building" state.
        const current = queryClient.getQueryData<InsightReport | null>(
          insightQueryKey(uid, kg)
        )
        if (current?.id === pending.id) {
          queryClient.setQueryData(
            insightQueryKey(uid, kg),
            previous?.status === "pending" ? null : (previous ?? null)
          )
        }
        notify({
          id: `insight:${pending.id}:failed`,
          kind: "memory",
          surface: "both",
          severity: "critical",
          title: t(msg("Couldn't generate insights")),
          body: toUserFacingError(outcome.error, t).message,
        })
        return null
      }
      if (outcome.kind === "timeout") {
        notify({
          id: `insight:${pending.id}:slow`,
          kind: "memory",
          surface: "both",
          severity: "warning",
          title: t(msg("Insights are taking longer than expected")),
          body: t(msg("Check back shortly.")),
        })
        return pending
      }
      const final = outcome.report
      if (final.status === "failed") {
        notify({
          id: `insight:${final.id}:failed`,
          kind: "memory",
          surface: "both",
          severity: "critical",
          title: t(msg("Couldn't generate insights")),
          body: final.error ?? t(msg("Try again.")),
        })
      } else {
        notify({
          id: `insight:${final.id}:ready`,
          kind: "memory",
          surface: "both",
          title: t(msg("Your insight report is ready")),
          body: t(msg("Open Memories to read it.")),
        })
      }
      queryClient.setQueryData(insightQueryKey(uid, kg), final)
      queryClient.invalidateQueries({
        queryKey: ["insight-history", uid],
      })
      queryClient.invalidateQueries({
        queryKey: ["insight-rate-limit", uid],
      })
      return final
    } finally {
      setGenerating(false)
    }
  }

  // Keep a completed report mounted while its query resets in the background.
  // Read the exact cache scope so a re-keyed observer cannot leak the old report.
  const [report, setReport] = createSignal<InsightReport | null>(null)
  const [reportResolved, setReportResolved] = createSignal(false)
  let reportScope = ""
  createEffect(
    () => {
      const uid = user()?.uid
      const kg = activeKgID()
      const scope = JSON.stringify([uid, kg])
      void query.dataUpdatedAt
      return {
        uid,
        kg,
        scope,
        error: query.error,
        next:
          uid && kg !== undefined
            ? queryClient.getQueryData<InsightReport | null>(
                insightQueryKey(uid, kg)
              )
            : undefined,
      }
    },
    ({ uid, kg, scope, error, next }) => {
      if (
        scope !== reportScope ||
        !uid ||
        kg === undefined ||
        hasErrorStatus(error, 401) ||
        hasErrorStatus(error, 403)
      ) {
        reportScope = scope
        setReport(null)
        setReportResolved(false)
        if (
          !uid ||
          kg === undefined ||
          hasErrorStatus(error, 401) ||
          hasErrorStatus(error, 403)
        )
          return
      }
      if (next !== undefined) {
        setReport(next)
        setReportResolved(true)
      }
    }
  )

  return {
    report,
    isLoading: () => !reportResolved() && query.isPending,
    isFetching: () => !query.isPending && query.isFetching,
    error: () => query.error,
    generating,
    generate,
    refetch: () => query.refetch(),
  }
}

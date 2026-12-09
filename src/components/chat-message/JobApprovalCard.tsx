import {
  AlertTriangle,
  Check,
  ExternalLink,
  FileText,
  KeyRound,
  Loader2,
  Terminal,
  X,
} from "@/components/shell/AppIcons"
import {
  Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { z } from "zod"
import { approveAgentJob, cancelAgentJob } from "@/api/agentJobs"
import { Button } from "@/components/ui/button"
import {
  invalidateAgentJobScope,
  useAgentJobArtifacts,
  useAgentJobDetail,
  useAgentJobScope,
} from "@/hooks/useAgentJobs"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useAuth } from "@/hooks/useAuth"
import {
  hydratedCardState,
  isCardHydrated,
  jobApprovalCardKey,
} from "@/lib/chatCardState"
import { useUserKeyStorage } from "@/hooks/useKeyStorage"
import { useFeature } from "@/hooks/useFeatures"
import { FLAG_MULTI_HARNESS } from "@/api/features"
import { openProviderKeys } from "@/lib/providerKeys"
import { msg, T, useT, Var } from "@/i18n"
import {
  billingLabelForHarness,
  HARNESS_DITTO_CODE,
  HARNESSES,
  type HarnessId,
  harnessOption,
} from "@/lib/harness"
import { docxProposalMatchesActiveGraph } from "@/lib/docxProposalScope"
import { queryData } from "@/lib/queryData"
import { queryClient } from "@/lib/queryClient"
import { findDocxJobArtifact } from "@/lib/taskArtifacts"
import {
  beginHarnessSetup,
  rememberHarnessForJob,
  selectedHarnessForJob,
} from "@/lib/harnessSetupFlow"
import { useCardOutcome } from "./cardOutcome"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"

type CardState = "pending" | "applying" | "applied" | "cancelled" | "error"

// statusToCardState maps the durable job status (from the persisted envelope or
// a live fetch) onto the card's rendered state. The backend now writes the
// approve/cancel decision back into the conversation envelope, so this is
// server-authoritative and refresh/cross-device-proof — no localStorage.
function statusToCardState(status: string | undefined): CardState {
  if (!status || status === "awaiting_approval") return "pending"
  if (status === "cancelled") return "cancelled"
  return "applied" // pending/running/completed/failed → dispatched
}

/**
 * JobApprovalProposalSchema mirrors the JSON envelope the backend's
 * execute_agent_job tool emits when the user asks chat to start a coding /
 * automation task. The tool only PLANS — this card commits the job (which
 * dispatches Ditto Code) when the user clicks Apply. The approve endpoint is
 * intentionally NOT an LLM tool, so this click is the single structural gate
 * before Cloud Run spend.
 */
export const JobApprovalProposalSchema = z.object({
  kind: z.literal("job_approval_proposal"),
  status: z.string(),
  jobId: z.string(),
  workspaceId: z.string().optional(),
  prompt: z.string(),
  executionKind: z.enum(["agent", "docx"]).optional(),
  model: z.string().optional(),
  billingMode: z.string().optional(),
  // Execution harness the job will run with (#1962). Absent on older
  // envelopes → treated as ditto-code by harnessOption().
  harness: z.string().optional(),
  timeoutSeconds: z.number().optional(),
  repoUrl: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  sourceArtifactId: z.string().optional(),
  sourcePath: z.string().optional(),
  baseRevision: z.number().int().positive().optional(),
  kgID: z.string().optional(),
})

export type JobApprovalProposal = z.infer<typeof JobApprovalProposalSchema>

function formatTimeout(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return "45 min"
  const m = Math.round(seconds / 60)
  if (m >= 60) {
    const h = Math.floor(m / 60)
    const rem = m % 60
    return rem > 0 ? `${h}h ${rem}m` : `${h}h`
  }
  return `${m} min`
}

/**
 * JobApprovalCard renders a planned single-agent job (Ditto Code coding task)
 * with prompt + model + timeout + Apply/Cancel controls. Apply POSTs to
 * /api/v2/users/{user_id}/agent/jobs/{job_id}/approve — the dedicated HTTP
 * endpoint that is the structural counterpart of the approval gate on the
 * chat tool surface.
 */
export const JobApprovalCard: Component<{ proposal: JobApprovalProposal }> = (
  props
) => {
  const t = useT()
  const { user } = useAuth()
  const activeGraph = useActiveGraphState()
  const isDocx = () => props.proposal.executionKind === "docx"
  const agentLabel = () => (isDocx() ? "DOCX Studio" : "Ditto Code")
  const legacyScope = useAgentJobScope(() =>
    props.proposal.kgID === undefined ? props.proposal.jobId : undefined
  )
  const proposalKgID = () =>
    props.proposal.kgID ??
    (legacyScope.isSuccess ? legacyScope.data?.kgID : undefined)
  const scopeReady = () => {
    const graph = activeGraph()
    const kgID = proposalKgID()
    return isDocx()
      ? docxProposalMatchesActiveGraph(graph, kgID)
      : graph.ready && kgID !== undefined && graph.kgID === kgID
  }
  const canMutateScope = () => scopeReady() && activeGraph().canWrite === true

  // Hydrate status from history/WS `cardStates` with zero GET polling. Keep the
  // one-shot non-polling detail fetch enabled for unhydrated cards and for
  // hydrated cards still `awaiting_approval` so `isStale` detects prompt edits.
  const hydrated = () =>
    hydratedCardState(user()?.uid, jobApprovalCardKey(props.proposal.jobId))
  const live = useAgentJobDetail(
    () =>
      props.proposal.status === "awaiting_approval" &&
      scopeReady() &&
      (!isCardHydrated(user()?.uid, jobApprovalCardKey(props.proposal.jobId)) ||
        hydrated()?.status === "awaiting_approval")
        ? props.proposal.jobId
        : undefined,
    { poll: false }
  )
  // Optimistic override for the in-flight click; null = derive from server.
  const [override, setOverride] = createSignal<CardState | null>(null)
  const [errorMsg, setErrorMsg] = createSignal("")
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()

  // Harness selection (#1962). Seeded from the proposed harness; the user can
  // switch before approving. A BYO harness the user hasn't connected is shown
  // but disabled (deep-linkable in Settings → API Keys).
  const [harness, setHarness] = createSignal<HarnessId>(
    selectedHarnessForJob(
      user()?.uid ?? "",
      proposalKgID() ?? "",
      props.proposal.jobId,
      harnessOption(props.proposal.harness).id
    )
  )
  // BYO harnesses are gated behind multi_harness (#1962). When off, the backend
  // forces every job to Ditto Code, so the picker is hidden and the card never
  // offers a harness choice — the job simply runs on the free default.
  const multiHarness = useFeature(FLAG_MULTI_HARNESS)
  // All configured+enabled key providers, to gate BYO harness options.
  const keys = useUserKeyStorage()
  const enabledProviders = createMemo(() => {
    if (keys.isPending || (keys.isError && !keys.isRefetchError))
      return new Set<string>()
    const set = new Set<string>()
    for (const k of keys.data?.keys ?? []) {
      if (k.configured && k.enabled) set.add(k.provider)
    }
    return set
  })
  const harnessAvailable = (id: HarnessId) => {
    const provider = harnessOption(id).keyProvider
    return provider === null || enabledProviders().has(provider)
  }
  const liveJobData = () =>
    live.isPending || (live.isError && !live.isRefetchError)
      ? undefined
      : live.data
  // Shared status-selection rule so `isDispatched` and `local` stay consistent:
  // a fresher decided live status supersedes a stale hydrated `awaiting_approval`.
  const resolvedJobStatus = () => {
    const liveStatus = liveJobData()?.status
    const hydratedStatus = hydrated()?.status
    if (liveStatus && liveStatus !== "awaiting_approval") return liveStatus
    return hydratedStatus ?? liveStatus
  }
  // Whether this job has been dispatched (approved), so the live row is
  // authoritative. Reads the optimistic override + resolved status directly
  // (not the `local` memo) to avoid a memo-in-memo that perturbs query evaluation.
  const isDispatched = createMemo(() => {
    const o = override()
    if (o === "applied" || o === "applying") return true
    const s = resolvedJobStatus()
    return !!s && s !== "awaiting_approval"
  })
  // The harness the job will actually run with.
  //   - While still actionable, the user's dropdown pick (harness()) is truth —
  //     the live job row hasn't been updated to the switched harness yet, so a
  //     truthy live "ditto-code" must NOT short-circuit and hide the pick.
  //   - Once dispatched, the server-authoritative job harness wins (reflecting
  //     an approve-time override, incl. one made on another device).
  const effectiveHarness = createMemo(() => {
    if (!isDispatched()) return harness()
    return liveJobData()?.harness || harness()
  })
  // The "billing:" line: a BYO harness bills the user's own connected account,
  // so the platform billingMode (e.g. ditto_tokens) is misleading — show the
  // harness's own billing label instead. Ditto Code shows the humanized
  // billingMode. Empty when there's nothing meaningful to show (#2098).
  const billingText = createMemo(() =>
    billingLabelForHarness(effectiveHarness(), props.proposal.billingMode)
  )
  // The selected harness needs its account connected before it can run: the
  // card swaps Approve for a Configure action rather than blocking silently.
  const needsConfig = createMemo(
    () => !keys.isPending && !harnessAvailable(harness())
  )
  const openHarnessConfig = () => {
    const provider = harnessOption(harness()).keyProvider
    const userId = user()?.uid
    const kgID = proposalKgID()
    if (!provider || !userId || kgID === undefined) return
    beginHarnessSetup({
      userId,
      kgID,
      jobId: props.proposal.jobId,
      harness: harness(),
      provider,
    })
    openProviderKeys()
  }
  const local = createMemo<CardState>(() => {
    // Guard the .data read: an unguarded read while the query is enabled and
    // first-fetching suspends ChatFeed up to the app-level skeleton. Falling
    // back to the envelope status (what an awaiting card yields anyway) until
    // the live fetch lands avoids that.
    const liveStatus = resolvedJobStatus()
    const serverState = statusToCardState(liveStatus ?? props.proposal.status)
    const o = override()
    // Optimistic post-click states win for instant feedback; but a sticky
    // "error" (e.g. approved on another device first) must yield once the server
    // shows a decided status, so the card resolves to the truth instead of
    // showing a raw error + Retry forever while the live poll already knows.
    if (o && !(o === "error" && serverState !== "pending")) return o
    return serverState
  })

  // #1734: flag a card whose underlying job was UPDATED after this card was
  // rendered. When the instructions are revised, an older card can linger in the
  // history alongside the corrected one; without a marker a user can approve the
  // stale one. The live fetch is server-authoritative — if the job is still
  // awaiting approval but its prompt no longer matches the snapshot this envelope
  // captured, the card is showing outdated instructions. Only meaningful while
  // the card is still actionable (a decided card can't be mis-approved).
  const isStale = createMemo(() => {
    if (local() !== "pending") return false
    const liveJob = liveJobData()
    if (!liveJob || liveJob.status !== "awaiting_approval") return false
    return liveJob.prompt.trim() !== props.proposal.prompt.trim()
  })
  // Prefer the live (latest) prompt when the card is stale so what the user reads
  // and approves matches what will actually run (approve targets the job by id).
  const latestPrompt = createMemo(() =>
    isStale() ? (liveJobData()?.prompt ?? "") : ""
  )

  const promptPreview = createMemo(() => {
    const p = latestPrompt() || props.proposal.prompt
    if (p.length <= 280) return p
    return p.slice(0, 280) + "…"
  })

  const onApply = async () => {
    const uid = user()?.uid
    if (!uid) {
      setErrorMsg(t(msg("Not signed in")))
      setOverride("error")
      return
    }
    // needsConfig() gates the Approve button (swapped for Configure), so this
    // path is only reached for a runnable harness — guard defensively anyway.
    if (needsConfig()) {
      openHarnessConfig()
      return
    }
    const kgID = proposalKgID()
    if (!canMutateScope() || kgID === undefined) {
      setErrorMsg(
        !scopeReady()
          ? t(msg("Open the task's workspace before approving"))
          : t(msg("You do not have write permission in this workspace"))
      )
      setOverride("error")
      return
    }
    setOverride("applying")
    setErrorMsg("")
    try {
      // Only send an override when the user changed it from the planned value,
      // so ditto-code jobs keep sending a bare approve (2-arg call).
      const chosen = harness()
      const harnessOverride =
        chosen !== harnessOption(props.proposal.harness).id ? chosen : undefined
      if (harnessOverride) {
        await approveAgentJob(uid, props.proposal.jobId, harnessOverride)
      } else {
        await approveAgentJob(uid, props.proposal.jobId)
      }
      setOverride("applied")
      reportOutcome("approved", agentLabel())
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t(msg("Failed to approve job"))
      )
      setOverride("error")
    } finally {
      invalidateAgentJobScope(uid, kgID, props.proposal.jobId)
    }
  }

  // #2232: a dispatched DOCX card follows its run to the end so it can say
  // when the document is ready and open it directly, instead of leaving the
  // user to find it in Tasks. useAgentJobDetail stops polling at a terminal
  // status, so a finished card in history costs one fetch.
  const docxRun = useAgentJobDetail(() =>
    isDocx() && local() === "applied" && scopeReady()
      ? props.proposal.jobId
      : undefined
  )
  const docxStatus = () => queryData(docxRun)?.status
  // A run stopped from Tasks after approval leaves this card "applied", so
  // the run's own status is what says it was cancelled.
  const docxEnded = () =>
    docxStatus() === "failed" || docxStatus() === "cancelled"
  const docxArtifacts = useAgentJobArtifacts(
    () => props.proposal.jobId,
    () => isDocx() && docxStatus() === "completed" && scopeReady()
  )
  const completedDocx = () =>
    findDocxJobArtifact(queryData(docxArtifacts)?.artifacts ?? [])
  const { viewArtifact } = useArtifactViewer()
  const openCompletedDocx = () => {
    const artifact = completedDocx()
    if (!artifact) return
    // Files lists and detail caches populated before the run finished do not
    // hold the new DOCX revision.
    queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    queryClient.invalidateQueries({ queryKey: ["agent-artifact"] })
    viewArtifact(artifact.id, artifact.agentId)
  }

  const openExactTask = () => {
    const uid = user()?.uid
    const kgID = proposalKgID()
    if (!uid || !scopeReady() || kgID === undefined) return
    requestAgentTask({
      jobId: props.proposal.jobId,
      userId: uid,
      kgID,
    })
  }

  const onCancel = async () => {
    const uid = user()?.uid
    if (!uid) {
      setErrorMsg(t(msg("Not signed in")))
      setOverride("error")
      return
    }
    const kgID = proposalKgID()
    if (!canMutateScope() || kgID === undefined) {
      setErrorMsg(
        !scopeReady()
          ? t(msg("Open the task's workspace before cancelling"))
          : t(msg("You do not have write permission in this workspace"))
      )
      setOverride("error")
      return
    }
    setOverride("applying")
    setErrorMsg("")
    try {
      await cancelAgentJob(uid, props.proposal.jobId)
      setOverride("cancelled")
      reportOutcome("rejected", agentLabel())
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t(msg("Failed to cancel job"))
      )
      setOverride("error")
    } finally {
      invalidateAgentJobScope(uid, kgID, props.proposal.jobId)
    }
  }

  const canCollapse = createMemo(() => local() === "cancelled")
  const collapse = createApprovalCollapse(
    canCollapse,
    () => props.proposal.jobId
  )

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      icon={<X size={16} class="text-muted-foreground" aria-hidden="true" />}
      title={isDocx() ? <T>Word document</T> : <T>Agent job</T>}
      outcome={<T>Dismissed</T>}
    >
      <div class="text-xs font-medium text-muted-foreground">
        <T>Task</T>
      </div>
      <p class="mt-1 whitespace-pre-wrap text-[13px] leading-snug text-foreground">
        {promptPreview()}
      </p>
      <div class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2 text-[11px] text-muted-foreground">
        <Show when={props.proposal.repoUrl}>
          <span>
            <T>repo:</T>{" "}
            <span class="font-mono text-foreground">
              {props.proposal.repoUrl}
            </span>
          </span>
        </Show>
        <Show when={!isDocx() && multiHarness()}>
          <span>
            <T>harness:</T>{" "}
            <span class="font-mono text-foreground">
              {harnessOption(effectiveHarness()).label}
            </span>
          </span>
        </Show>
        <Show when={isDocx()}>
          <span>
            <T>pipeline:</T>{" "}
            <span class="font-mono text-foreground">{agentLabel()}</span>
          </span>
        </Show>
        <Show
          when={
            props.proposal.model &&
            (isDocx() || effectiveHarness() === HARNESS_DITTO_CODE)
          }
        >
          <span>
            <T>model:</T>{" "}
            <span class="font-mono text-foreground">
              {props.proposal.model}
            </span>
          </span>
        </Show>
        <span>
          <T>timeout:</T>{" "}
          <span class="font-mono text-foreground">
            {formatTimeout(props.proposal.timeoutSeconds)}
          </span>
        </span>
        <Show when={billingText()}>
          <span>
            <T>billing:</T>{" "}
            <span class="font-mono text-foreground">{billingText()}</span>
          </span>
        </Show>
      </div>
    </DecidedApprovalShell>
  )

  return (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div class="not-prose w-full min-w-0 max-w-full overflow-hidden rounded-md border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/20">
        <div class="flex min-w-0 items-start gap-2 p-3">
          <Show
            when={isDocx()}
            fallback={
              <Terminal
                size={16}
                class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
              />
            }
          >
            <FileText
              size={16}
              class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
            />
          </Show>
          <div class="min-w-0 flex-1 text-left">
            <div class="text-sm font-medium text-amber-700 dark:text-amber-300">
              <Show
                when={local() === "applied"}
                fallback={isDocx() ? <T>Word document</T> : <T>Agent job</T>}
              >
                <Show when={isDocx()} fallback={<T>Agent dispatched</T>}>
                  <Switch fallback={<T>Document queued</T>}>
                    <Match when={docxStatus() === "completed"}>
                      <T>Document ready</T>
                    </Match>
                    <Match when={docxStatus() === "failed"}>
                      <T>Document failed</T>
                    </Match>
                    <Match when={docxStatus() === "cancelled"}>
                      <T>Document cancelled</T>
                    </Match>
                  </Switch>
                </Show>
              </Show>
            </div>
            <div class="text-xs text-muted-foreground">
              <Show
                when={local() === "applied"}
                fallback={
                  isDocx() ? (
                    <T>
                      Design, compile, render, and visually inspect a real DOCX
                    </T>
                  ) : (
                    t(
                      msg(
                        "{{label}} coding harness — review and approve to run"
                      ),
                      {
                        label: harnessOption(harness()).label,
                      }
                    )
                  )
                }
              >
                {isDocx() ? (
                  <Switch
                    fallback={
                      <T>DOCX Studio is building and checking this document</T>
                    }
                  >
                    <Match when={docxStatus() === "completed"}>
                      <T>DOCX Studio built and checked this document</T>
                    </Match>
                    <Match when={docxStatus() === "failed"}>
                      <T>Open the task to see what went wrong</T>
                    </Match>
                    <Match when={docxStatus() === "cancelled"}>
                      <T>This document was stopped before it finished</T>
                    </Match>
                  </Switch>
                ) : (
                  t(msg("{{label}} is working on this task"), {
                    label: harnessOption(effectiveHarness()).label,
                  })
                )}
              </Show>
            </div>
          </div>
          <Show when={isStale()}>
            <span
              class="flex shrink-0 items-center gap-1 rounded-full border border-amber-400 bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:border-amber-600 dark:bg-amber-900/40 dark:text-amber-300"
              title={t(
                msg(
                  "These instructions were updated after this card. The task below shows the latest version."
                )
              )}
            >
              <AlertTriangle size={11} />
              <T>Updated</T>
            </span>
          </Show>
          <Show when={local() === "applied" && !docxEnded()}>
            <Check size={16} class="text-green-600 dark:text-green-400" />
          </Show>
        </div>

        <div class="border-t border-amber-100 px-3 py-2 dark:border-amber-900">
          <div class="flex items-center gap-1.5">
            <div class="text-xs font-medium text-muted-foreground">
              <T>Task</T>
            </div>
            <Show when={isStale()}>
              <span class="text-[10px] font-medium text-amber-600 dark:text-amber-400">
                · <T>latest</T>
              </span>
            </Show>
          </div>
          <p class="mt-1 whitespace-pre-wrap text-[13px] leading-snug text-foreground [overflow-wrap:anywhere]">
            {promptPreview()}
          </p>
          <Show when={isStale()}>
            <p class="mt-1.5 text-[11px] text-amber-700 dark:text-amber-400">
              <T>
                The instructions for this task were updated after this card was
                posted. You&apos;re approving the latest version shown above.
              </T>
            </p>
          </Show>
        </div>

        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-amber-100 px-3 py-2 text-[11px] text-muted-foreground dark:border-amber-900">
          <Show when={props.proposal.repoUrl}>
            <span>
              <T>repo:</T>{" "}
              <span class="font-mono text-foreground">
                {props.proposal.repoUrl}
              </span>
            </span>
          </Show>
          {/* DOCX Studio jobs show a fixed pipeline; agent (code) jobs show the
            execution-harness dropdown so the user can switch before approving. */}
          <Show
            when={isDocx()}
            fallback={
              <Show when={multiHarness()}>
                <Show
                  when={local() === "pending"}
                  fallback={
                    <span>
                      <T>harness:</T>{" "}
                      <span class="font-mono text-foreground">
                        {harnessOption(effectiveHarness()).label}
                      </span>
                    </span>
                  }
                >
                  <label class="flex items-center gap-1">
                    <span>
                      <T>harness:</T>
                    </span>
                    <select
                      class="rounded border border-amber-200 bg-transparent px-1 py-0.5 font-mono text-foreground dark:border-amber-800"
                      aria-label={t(msg("Execution harness"))}
                      value={harness()}
                      onChange={(e) => {
                        const selected = e.currentTarget.value as HarnessId
                        setHarness(selected)
                        rememberHarnessForJob(
                          user()?.uid ?? "",
                          proposalKgID() ?? "",
                          props.proposal.jobId,
                          selected
                        )
                      }}
                    >
                      <For each={HARNESSES}>
                        {(h) => (
                          <option value={h.id}>
                            {h.label}
                            {h.id === HARNESS_DITTO_CODE
                              ? ` ${t(msg("(free)"))}`
                              : ""}
                            {!harnessAvailable(h.id)
                              ? ` ${t(msg("— needs setup"))}`
                              : ""}
                          </option>
                        )}
                      </For>
                    </select>
                  </label>
                </Show>
              </Show>
            }
          >
            <span>
              <T>pipeline:</T>{" "}
              <span class="font-mono text-foreground">{agentLabel()}</span>
            </span>
          </Show>
          {/* The model field only applies to Ditto Code (or DOCX Studio) — BYO
            harnesses use their own account's model, so showing the Ditto Code
            default is misleading; hide it for a non-ditto-code harness. */}
          <Show
            when={
              props.proposal.model &&
              (isDocx() || effectiveHarness() === HARNESS_DITTO_CODE)
            }
          >
            <span>
              <T>model:</T>{" "}
              <span class="font-mono text-foreground">
                {props.proposal.model}
              </span>
            </span>
          </Show>
          <span>
            <T>timeout:</T>{" "}
            <span class="font-mono text-foreground">
              {formatTimeout(props.proposal.timeoutSeconds)}
            </span>
          </span>
          <Show when={billingText()}>
            <span>
              <T>billing:</T>{" "}
              <span class="font-mono text-foreground">{billingText()}</span>
            </span>
          </Show>
        </div>

        {/* Selected a BYO harness that isn't connected yet: point the user to
          configure it (deep-link to API Keys) + a docs link, instead of a dead
          Approve button. */}
        <Show when={local() === "pending" && needsConfig()}>
          <div class="mx-3 mb-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-100/50 px-2.5 py-2 text-[12px] text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
            <KeyRound size={14} class="shrink-0" />
            <span class="min-w-0 flex-1">
              <T>
                Connect your <Var>{harnessOption(harness()).label}</Var> account
                to run this harness.
              </T>
            </span>
            <Show when={harnessOption(harness()).keyDocsUrl}>
              <a
                href={harnessOption(harness()).keyDocsUrl!}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium underline-offset-2 underline hover:decoration-2"
              >
                <T>Get a key</T>
                <ExternalLink size={12} />
              </a>
            </Show>
          </div>
        </Show>

        <div class="flex items-center gap-2 px-3 pb-3">
          <Show when={local() === "pending"}>
            <Show
              when={needsConfig()}
              fallback={
                <Button
                  size="sm"
                  onClick={onApply}
                  disabled={!canMutateScope()}
                  title={
                    !scopeReady()
                      ? t(msg("Open this task's workspace to approve"))
                      : !canMutateScope()
                        ? t(msg("Write permission required to approve"))
                        : undefined
                  }
                >
                  <T>Approve &amp; run</T>
                </Button>
              }
            >
              <Button size="sm" onClick={openHarnessConfig}>
                <KeyRound size={14} class="mr-1.5" />
                <T>
                  Configure <Var>{harnessOption(harness()).label}</Var>
                </T>
              </Button>
            </Show>
            <Button
              size="sm"
              variant="outline"
              onClick={onCancel}
              disabled={!canMutateScope()}
              title={
                !scopeReady()
                  ? t(msg("Open this task's workspace to cancel"))
                  : !canMutateScope()
                    ? t(msg("Write permission required to cancel"))
                    : undefined
              }
            >
              <T>Cancel</T>
            </Button>
          </Show>
          <Show when={local() === "applying"}>
            <span class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 size={14} class="animate-spin" />
              <T>Dispatching...</T>
            </span>
          </Show>
          <Show
            when={
              local() === "applied" &&
              isDocx() &&
              docxRun.isError &&
              docxStatus() !== "completed"
            }
          >
            <Button
              size="sm"
              variant="outline"
              onClick={() => void docxRun.refetch()}
              class="min-h-11 gap-1.5"
            >
              <AlertTriangle size={14} />
              <T>Retry status</T>
            </Button>
          </Show>
          <Show when={local() === "applied" && docxStatus() === "completed"}>
            <Show
              when={!docxArtifacts.isError}
              fallback={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void docxArtifacts.refetch()}
                  class="min-h-11 gap-1.5"
                >
                  <AlertTriangle size={14} />
                  <T>Retry finding document</T>
                </Button>
              }
            >
              <Button
                size="sm"
                onClick={openCompletedDocx}
                disabled={docxArtifacts.isPending || !completedDocx()}
                aria-busy={docxArtifacts.isPending ? "true" : "false"}
                class="min-h-11 gap-1.5"
              >
                <FileText size={14} />
                <Show
                  when={!docxArtifacts.isPending}
                  fallback={<T>Finding document…</T>}
                >
                  <Show
                    when={completedDocx()}
                    fallback={<T>Document unavailable</T>}
                  >
                    <T>Open document</T>
                  </Show>
                </Show>
              </Button>
            </Show>
          </Show>
          <Show when={local() === "applied"}>
            <Button
              size="sm"
              variant="outline"
              onClick={openExactTask}
              disabled={!scopeReady()}
              title={
                !scopeReady()
                  ? t(msg("Open this task's workspace to track it"))
                  : undefined
              }
              class="min-h-11 gap-1.5 border-green-600/30 text-green-700 dark:text-green-400"
              aria-label={
                isDocx()
                  ? t(msg("Open task {{jobId}} in Tasks"), {
                      jobId: props.proposal.jobId,
                    })
                  : t(msg("Track task {{jobId}} in Tasks"), {
                      jobId: props.proposal.jobId,
                    })
              }
            >
              <Check size={14} />
              <Show when={isDocx()} fallback={<T>Track progress in Tasks</T>}>
                <T>Open task</T>
              </Show>
            </Button>
          </Show>
          <Show when={local() === "cancelled"}>
            <span class="flex items-center gap-1.5 text-sm text-muted-foreground">
              <X size={14} />
              <T>Dismissed</T>
            </span>
          </Show>
          <Show when={local() === "error"}>
            <div class="flex items-center gap-2">
              <span class="text-sm text-red-600 dark:text-red-400">
                {errorMsg()}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  // Re-offer both Approve and Cancel rather than blindly retrying
                  // the failed action — retrying a failed *cancel* with onApply
                  // would dispatch the job the user was trying to dismiss.
                  setErrorMsg("")
                  setOverride(null)
                }}
              >
                <T>Try again</T>
              </Button>
            </div>
          </Show>
        </div>
      </div>
    </Show>
  )
}

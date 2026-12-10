import {
  AlertTriangle,
  CalendarClock,
  Check,
  Loader2,
  Pencil,
  X,
} from "@/components/shell/AppIcons"
import {
  Component,
  createMemo,
  createSignal,
  Errored,
  For,
  lazy,
  Loading,
  Match,
  Show,
  Switch,
} from "solid-js"
import { z } from "zod"
import type { Automation, AutomationWriteSpec } from "@/api/automations"
import { Button } from "@/components/ui/button"

// DITTO-2802: the editor (CodeMirror included) loads only when the reader
// chooses to edit the proposal; every chat message renders this card's module.
const AutomationForm = lazy(() =>
  import("@/components/automations/AutomationForm").then((module) => ({
    default: module.AutomationForm,
  }))
)
import { formatCron } from "@/components/automations/cronFormat"
import {
  useAutomationByKey,
  useCreateAutomation,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { msg, T, useT, Var } from "@/i18n"
import { useCardOutcome } from "./cardOutcome"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"

/**
 * AutomationApprovalProposalSchema mirrors the backend automationProposal
 * emitted by the in-chat create_automation tool
 * (pkg/api/v2/chatv2-automation-tool.go). The tool only PROPOSES; this card
 * creates the automation when the user clicks Apply (POST .../automations).
 */
export const AutomationWriteSpecSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  // Workspace binding stamped by the backend proposal (the active chat graph;
  // "" = main). Must be declared explicitly — zod strips unknown keys, so
  // without this the Apply spread would silently drop the binding and the
  // automation would be created in the main workspace.
  kgId: z.string().optional(),
  // The backend serializes *bool as null when unset (json:"enabled", no
  // omitzero), so accept null — otherwise the whole proposal fails to parse and
  // the card silently falls back to the raw JSON tool-result view.
  enabled: z.boolean().nullable().optional(),
  triggerType: z.enum(["cron", "once"]),
  cronExpr: z.string().optional(),
  timezone: z.string().optional(),
  runAt: z.string().nullable().optional(),
  executionMode: z.enum(["agentic", "script", "recipe"]),
  goal: z.string().optional(),
  script: z.string().optional(),
  recipeId: z.string().optional(),
  model: z.string().optional(),
  // Nil Go slices serialize as null (e.g. an automation allowed to use all
  // tools), so accept null and normalize to [] rather than failing to parse.
  allowedTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  autoApproveTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  maxCostMillicents: z.number().optional(),
  timeoutSeconds: z.number().optional(),
  maxToolCalls: z.number().optional(),
  maxTurns: z.number().optional(),
  budgetMillicents: z.number().optional(),
  maxRuns: z.number().optional(),
  disableOnFailureCount: z.number().optional(),
  startAt: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  // The proposal builder serializes the Go zero value when the model omits
  // concurrency_policy. The create endpoint treats "" as the default "skip",
  // so normalize it here instead of rejecting the otherwise valid proposal and
  // falling through to the raw JSON tool-result view.
  concurrencyPolicy: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["skip", "allow"]).optional()
  ),
})

export const AutomationApprovalProposalSchema = z.object({
  kind: z.literal("automation_proposal"),
  status: z.string(),
  spec: AutomationWriteSpecSchema,
  scheduleSummary: z.string().default(""),
  implications: z.array(z.string()).nullable().optional(),
})

export type AutomationApprovalProposal = z.infer<
  typeof AutomationApprovalProposalSchema
>

// Backend proposals are emitted with status "awaiting_confirmation". A persisted
// applied/committed status means the user already created this automation, so on
// a chat reload the card should render terminal instead of a fresh Apply button.
const APPLIED_PROPOSAL_STATUSES = new Set([
  "applied",
  "committed",
  "created",
  "confirmed",
])

export const AutomationApprovalCard: Component<{
  proposal: AutomationApprovalProposal
  // Stable tool-call id; stamped on Apply so a repeat create is a server-side
  // no-op, and used to self-heal the card to its terminal state on reload.
  idempotencyKey?: string
}> = (props) => {
  const t = useT()
  const mutation = useCreateAutomation()
  const setEnabled = useSetAutomationEnabled()
  // The proposal seed is inert on reload (the backend never persists an applied
  // status), so treat it as one input and derive the real state below.
  const seededApplied = () =>
    APPLIED_PROPOSAL_STATUSES.has(props.proposal.status)
  // Optimistic override for the in-flight click / dismiss; null = derive from
  // seed + self-heal query.
  const [override, setOverride] = createSignal<
    "applying" | "cancelling" | "dismissed" | "error" | null
  >(null)
  // Retain the server response so edited fields immediately replace the
  // proposal summary and remain the source of truth until the cache catches up.
  const [persistedAutomation, setPersistedAutomation] =
    createSignal<Automation | null>(null)
  const [editing, setEditing] = createSignal(false)
  const [errorMsg, setErrorMsg] = createSignal("")
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()

  // Self-heal: if this card would show pending but the automation was already
  // created under this key (e.g. Apply clicked before a chat reload), the
  // by-key lookup returns it and we render terminal instead of a fresh Apply
  // button. Gated so the fetch fires only when actually needed.
  const healEnabled = () =>
    !!props.idempotencyKey &&
    !seededApplied() &&
    !persistedAutomation() &&
    override() === null
  const healed = useAutomationByKey(() => props.idempotencyKey, healEnabled)

  // Guard the query data read at the source. This card lives in ChatFeed, so a
  // cold or failed by-key lookup must never suspend or crash the message surface.
  const healedAutomation = (): Automation | null =>
    healed.isPending || (healed.isError && !healed.isRefetchError)
      ? null
      : (healed.data ?? null)
  const currentAutomation = (): Automation | null =>
    persistedAutomation() ?? healedAutomation()

  const state = createMemo<
    | "pending"
    | "applying"
    | "applied"
    | "cancelling"
    | "cancelled"
    | "dismissed"
    | "error"
  >(() => {
    const o = override()
    if (o) return o
    const automation = currentAutomation()
    if (automation?.status === "active")
      return automation.enabled ? "applied" : "cancelled"
    if (seededApplied()) return "applied"
    return "pending"
  })
  const setState = setOverride

  // Once created, render the persisted entity rather than the original
  // proposal. This keeps edited schedules and other form changes visible.
  const spec = (): Automation | AutomationWriteSpec =>
    currentAutomation() ?? props.proposal.spec
  const implications = createMemo(() => props.proposal.implications ?? [])

  // Prefer a friendly, human-readable schedule for recurring automations;
  // fall back to the backend's summary (one-shot runs, or an expression the
  // formatter can't represent).
  const scheduleText = createMemo(() => {
    const s = spec()
    if (s.triggerType === "cron" && s.cronExpr)
      return formatCron(s.cronExpr, s.timezone)
    return props.proposal.scheduleSummary
  })

  const fmtCost = (mc: number) => `$${(mc / 100_000).toFixed(2)}`
  const fmtDate = (s: string) => new Date(s).toLocaleString()

  // Human-readable summary of the non-default lifecycle / budget / limit controls.
  const controlLines = createMemo(() => {
    const s = spec()
    const lines: string[] = []
    if (s.budgetMillicents)
      lines.push(
        t(msg("Lifetime budget {{cost}}"), {
          cost: fmtCost(s.budgetMillicents),
        })
      )
    if (s.maxCostMillicents)
      lines.push(
        t(msg("Per-run cap {{cost}}"), { cost: fmtCost(s.maxCostMillicents) })
      )
    if (s.maxRuns)
      lines.push(t(msg("Stops after {{n}} runs"), { n: s.maxRuns }))
    if (s.disableOnFailureCount)
      lines.push(
        t(msg("Pauses after {{n}} consecutive failures"), {
          n: s.disableOnFailureCount,
        })
      )
    if (s.startAt)
      lines.push(t(msg("Starts {{date}}"), { date: fmtDate(s.startAt) }))
    if (s.expiresAt)
      lines.push(t(msg("Expires {{date}}"), { date: fmtDate(s.expiresAt) }))
    if (s.concurrencyPolicy === "allow")
      lines.push(t(msg("Allows overlapping runs")))
    if (s.timeoutSeconds)
      lines.push(t(msg("Timeout {{s}}s"), { s: s.timeoutSeconds }))
    return lines
  })

  const onApply = async () => {
    setErrorMsg("")
    setState("applying")
    try {
      const key = props.idempotencyKey
      const writeSpec: AutomationWriteSpec = props.proposal.spec
      const created = await mutation.mutate(
        key ? { ...writeSpec, idempotencyKey: key } : writeSpec
      )
      setPersistedAutomation(created)
      setState(null)
      reportOutcome("applied", spec().name)
    } catch (e) {
      setState("error")
      setErrorMsg(
        e instanceof Error ? e.message : t(msg("Failed to schedule workflow"))
      )
    }
  }

  const onCancelAutomation = async () => {
    const automation = currentAutomation()
    if (!automation) return
    setErrorMsg("")
    setState("cancelling")
    try {
      const cancelled = await setEnabled.mutate({
        id: automation.id,
        enabled: false,
        idempotencyKey: props.idempotencyKey,
      })
      setPersistedAutomation(cancelled)
      setState(null)
    } catch (e) {
      setErrorMsg(
        e instanceof Error ? e.message : t(msg("Failed to cancel workflow"))
      )
      // Keep the entity applied so the user can retry cancellation.
      setState(null)
    }
  }

  // Collapse once dismissed/cancelled, or for historical applied cards without
  // an active Cancel workflow control.
  const canCollapse = createMemo(
    () =>
      state() === "dismissed" ||
      state() === "cancelled" ||
      (state() === "applied" && !currentAutomation())
  )
  const collapse = createApprovalCollapse(
    canCollapse,
    () => props.idempotencyKey ?? props.proposal.spec.name
  )

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      icon={
        <Show
          when={state() === "applied"}
          fallback={
            <X size={16} class="text-muted-foreground" aria-hidden="true" />
          }
        >
          <Check size={16} class="text-muted-foreground" aria-hidden="true" />
        </Show>
      }
      title={spec().name}
      outcome={
        <Switch>
          <Match when={state() === "applied"}>
            <T>Workflow scheduled</T>
          </Match>
          <Match when={state() === "cancelled"}>
            <T>Workflow cancelled</T>
          </Match>
          <Match when={state() === "dismissed"}>
            <T>Dismissed</T>
          </Match>
        </Switch>
      }
    >
      <Show when={spec().description}>
        <p class="text-sm text-muted-foreground">{spec().description}</p>
      </Show>
      <p class="mt-1 text-xs text-muted-foreground">{scheduleText()}</p>
      <div class="mt-2 text-sm">
        <span class="text-muted-foreground">
          <T>Mode:</T>{" "}
        </span>
        {spec().executionMode}
      </div>
      <Show when={spec().executionMode === "agentic" && spec().goal}>
        <p class="mt-1 whitespace-pre-wrap text-sm">{spec().goal}</p>
      </Show>
      <Show when={(spec().allowedTools ?? []).length > 0}>
        <p class="mt-2 text-xs text-muted-foreground">
          <T>
            Tools: <Var>{(spec().allowedTools ?? []).join(", ")}</Var>
          </T>
        </p>
      </Show>
      <Show when={controlLines().length > 0}>
        <ul class="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <For each={controlLines()}>{(line) => <li>{line}</li>}</For>
        </ul>
      </Show>
      <Show when={spec().kgId}>
        <p class="mt-2 text-xs text-muted-foreground">
          <T>Workspace-scoped: runs inside the workspace it was created in.</T>
        </p>
      </Show>
    </DecidedApprovalShell>
  )

  // Editing swaps the summary for the full AutomationForm seeded with the
  // proposal spec, so the user can adjust any setting before creating. A
  // successful create marks the card applied; Cancel returns to the summary.
  return (
    <Show
      when={!editing()}
      fallback={
        <div class="my-2 rounded-lg border border-border bg-card p-4">
          <Errored
            fallback={
              <p role="alert" class="text-sm text-muted-foreground">
                <T>Couldn't load the editor. Reload to try again.</T>
              </p>
            }
          >
            <Loading
              fallback={
                <p role="status" class="text-sm text-muted-foreground">
                  <T>Opening the editor…</T>
                </p>
              }
            >
              <AutomationForm
                initialSpec={
                  {
                    ...spec(),
                    // Persisted proposals from before workspace binding omitted
                    // kgId and were Main-scoped. Editing one must not silently
                    // rebind it to whichever workspace is active after reload.
                    kgId: spec().kgId ?? "",
                  } as AutomationWriteSpec
                }
                autosave={false}
                idempotencyKey={props.idempotencyKey}
                onCreated={(automation) => {
                  setPersistedAutomation(automation)
                  setState(null)
                  reportOutcome("applied", spec().name)
                }}
                onDone={() => setEditing(false)}
              />
            </Loading>
          </Errored>
        </div>
      }
    >
      <Show when={!collapse.collapsible()} fallback={decidedView()}>
        <div class="not-prose my-2 w-full min-w-0 max-w-full overflow-hidden rounded-lg border border-border bg-card p-4">
          <div class="flex min-w-0 items-start gap-3">
            <CalendarClock
              size={18}
              class="mt-0.5 shrink-0 text-muted-foreground"
            />
            <div class="min-w-0 flex-1">
              <h3 class="font-medium [overflow-wrap:anywhere]">
                {spec().name}
              </h3>
              <Show when={spec().description}>
                <p class="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {spec().description}
                </p>
              </Show>
              <p class="mt-1 text-xs text-muted-foreground">{scheduleText()}</p>

              <div class="mt-2 text-sm">
                <span class="text-muted-foreground">
                  <T>Mode:</T>{" "}
                </span>
                {spec().executionMode}
              </div>
              <Show when={spec().executionMode === "agentic" && spec().goal}>
                <p class="mt-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
                  {spec().goal}
                </p>
              </Show>

              <Show when={(spec().allowedTools ?? []).length > 0}>
                <p class="mt-2 text-xs text-muted-foreground">
                  <T>
                    Tools: <Var>{(spec().allowedTools ?? []).join(", ")}</Var>
                  </T>
                </p>
              </Show>

              <Show when={controlLines().length > 0}>
                <ul class="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <For each={controlLines()}>{(line) => <li>{line}</li>}</For>
                </ul>
              </Show>

              {/* Non-main workspace binding: every run stays scoped to it. */}
              <Show when={spec().kgId}>
                <p class="mt-2 text-xs text-muted-foreground">
                  <T>
                    Workspace-scoped: runs inside the workspace it was created
                    in.
                  </T>
                </p>
              </Show>

              {/* Implications warning: destructive/outbound tools pre-authorized
              to run automatically without per-run approval. */}
              <Show when={implications().length > 0}>
                <div class="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
                  <div class="flex items-center gap-1.5 text-sm font-medium text-amber-600 dark:text-amber-400">
                    <AlertTriangle size={14} />
                    <T>Runs destructive actions automatically</T>
                  </div>
                  <ul class="mt-1 space-y-0.5 text-xs text-amber-700 dark:text-amber-300">
                    <For each={implications()}>{(line) => <li>{line}</li>}</For>
                  </ul>
                </div>
              </Show>

              <Show when={errorMsg()}>
                <p class="mt-2 text-xs text-destructive" role="alert">
                  {errorMsg()}
                </p>
              </Show>

              <div
                class="mt-3 flex flex-wrap items-center gap-2"
                aria-live="polite"
              >
                <Switch>
                  <Match
                    when={
                      state() === "pending" ||
                      state() === "applying" ||
                      state() === "error"
                    }
                  >
                    <Button
                      size="sm"
                      onClick={onApply}
                      disabled={state() === "applying"}
                    >
                      <Show
                        when={state() === "applying"}
                        fallback={<T>Apply</T>}
                      >
                        <Loader2 size={14} class="animate-spin" />{" "}
                        <T>Applying…</T>
                      </Show>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing(true)}
                      disabled={state() === "applying"}
                    >
                      <Pencil size={14} /> <T>Edit</T>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setState("dismissed")
                        reportOutcome("dismissed", spec().name)
                      }}
                      disabled={state() === "applying"}
                    >
                      <X size={14} /> <T>Dismiss</T>
                    </Button>
                  </Match>
                  <Match
                    when={
                      (state() === "applied" || state() === "cancelling") &&
                      currentAutomation()
                    }
                  >
                    <span class="flex items-center gap-1 text-sm text-muted-foreground">
                      <Check size={14} />
                      <T>Workflow scheduled</T>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={onCancelAutomation}
                      disabled={state() === "cancelling"}
                    >
                      <Show
                        when={state() === "cancelling"}
                        fallback={
                          <>
                            <X size={14} /> <T>Cancel workflow</T>
                          </>
                        }
                      >
                        <Loader2 size={14} class="animate-spin" />{" "}
                        <T>Canceling…</T>
                      </Show>
                    </Button>
                  </Match>
                  <Match when={state() === "applied"}>
                    <span class="flex items-center gap-1 text-sm text-muted-foreground">
                      <Check size={14} /> <T>Workflow scheduled</T>
                    </span>
                  </Match>
                  <Match when={state() === "cancelled"}>
                    <span class="flex items-center gap-1 text-sm text-muted-foreground">
                      <Check size={14} /> <T>Workflow cancelled</T>
                    </span>
                  </Match>
                  <Match when={state() === "dismissed"}>
                    <span class="flex items-center gap-1 text-sm text-muted-foreground">
                      <X size={14} /> <T>Dismissed</T>
                    </span>
                  </Match>
                </Switch>
              </div>
            </div>
          </div>
        </div>
      </Show>
    </Show>
  )
}

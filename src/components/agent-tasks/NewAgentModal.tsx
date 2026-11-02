import { AlertTriangle, Layers, Loader2, Terminal } from "lucide-solid"
import {
  createSignal,
  createUniqueId,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import {
  AGENT_JOB_START_TIMEOUT_MS,
  createAgentJob,
  isAgentJobStartTimeout,
} from "@/api/agentJobs"
import {
  type AgentWorkflow,
  approveAgentWorkflow,
  cancelAgentWorkflow,
  createAgentWorkflow,
} from "@/api/agentWorkflows"
import { RepoPicker } from "@/components/agent-tasks/RepoPicker"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import {
  type ActiveGraphState,
  type ActiveGraphTarget,
  activeGraphTargetMatches,
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import { invalidateAgentJobScope } from "@/hooks/useAgentJobs"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { ModalId, useModal } from "@/hooks/useModal"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { queryClient } from "@/lib/queryClient"
import { addRecentRepo, deriveRepoFullName } from "@/lib/recentRepos"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import { createStartTimeoutGuard } from "@/components/code/startTimeoutGuard"
import type { JSX } from "@solidjs/web"

// Three starter templates per mode. Small set: enough to teach the
// distinction (write code vs orchestrate parallel work) without burying
// users in choices.
const JOB_TEMPLATES: { label: string; prompt: string }[] = [
  {
    label: msg("Refactor a folder"),
    prompt:
      "Refactor the components in this folder for clarity: extract helpers, drop dead code, and improve naming. Show me a summary of the changes when done.",
  },
  {
    label: msg("Build a TODO app"),
    prompt:
      "Build a minimal TODO web app with React + TypeScript. Include add/edit/delete, persistence to localStorage, and a clean dark-mode design.",
  },
  {
    label: msg("Add tests to a repo"),
    prompt:
      "Audit this repo for test coverage gaps in the most critical paths and write Vitest unit tests for the top 3 gaps you find.",
  },
]

const WORKFLOW_TEMPLATES: { label: string; goal: string }[] = [
  {
    label: msg("Security + perf + correctness audit"),
    goal: "Audit this codebase across three lenses in parallel: security vulnerabilities, performance hot paths, and correctness bugs. Synthesize the findings into one prioritized report.",
  },
  {
    label: msg("Build app: schema + backend + frontend"),
    goal: "Build a multi-user note-taking app. Split into three parallel workers: database schema design, backend REST API in Go, and React frontend with auth.",
  },
  {
    label: msg("Research a question from 3 angles"),
    goal: "Research this question from three angles in parallel: technical feasibility, market viability, and competitive landscape. Then synthesize a recommendation.",
  },
]

function formatCost(millicents: number): string {
  if (!Number.isFinite(millicents) || millicents <= 0) return "$0.00"
  return `$${(millicents / 100_000).toFixed(4)}`
}

export function NewAgentModal() {
  const t = useT()
  const modal = useModal()
  const { user, accountScopedStateVersion } = useAuth()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")

  const rawClose = modal.createCloseHandler(ModalId.newAgent)
  const close = () => {
    withScrollPreservationSync(rawClose, { durationMs: 1800 })
  }

  return (
    <Modal
      id={ModalId.newAgent}
      title={t(msg("New Task"))}
      initialSize={{ width: 640, height: 720 }}
      fixedCentered={isWidescreen()}
      onRequestClose={close}
      persistTabKey="new-agent-modal-tab"
      tabs={[
        {
          id: "single",
          label: t(msg("Single task")),
          icon: <Terminal class="h-3.5 w-3.5" />,
          content: (
            <SingleAgentTab
              close={close}
              userId={user()?.uid}
              accountVersion={accountScopedStateVersion()}
            />
          ),
        },
        {
          id: "workflow",
          label: t(msg("Workflow")),
          icon: <Layers class="h-3.5 w-3.5" />,
          content: <WorkflowTab close={close} userId={user()?.uid} />,
        },
      ]}
    />
  )
}

export function SingleAgentTab(props: {
  close: () => void
  userId?: string
  accountVersion?: number
}) {
  const t = useT()
  const promptId = createUniqueId()
  const [prompt, setPrompt] = createSignal("")
  const [repoUrl, setRepoUrl] = createSignal("")
  const [billingMode, setBillingMode] = createSignal<
    "ditto_tokens" | "byok_openrouter"
  >("ditto_tokens")
  const [submitting, setSubmitting] = createSignal(false)
  const [errorMsg, setErrorMsg] = createSignal("")
  // Run the job in the active graph ("" = main). The server gates write access
  // and tags the job + its artifacts so they stay scoped to that workspace.
  const activeGraph = useActiveGraphState()
  const graphBlockedReason = () =>
    activeGraphWriteBlockedReason(activeGraph(), t)

  // The start that timed out may exist already, so Run stays off for that
  // exact prompt in that workspace; editing either is a new request.
  const startTimeout = createStartTimeoutGuard()
  const [startTimeoutVersion, setStartTimeoutVersion] = createSignal(0)
  const timedOut = () => {
    startTimeoutVersion()
    const target = writableActiveGraphTarget(activeGraph())
    return (
      !!target && startTimeout.holds(props.userId ?? "", target.kgID, prompt())
    )
  }

  const canSubmit = () =>
    prompt().trim().length > 0 &&
    !timedOut() &&
    !!props.userId &&
    !graphBlockedReason()

  const onSubmit = async () => {
    if (!canSubmit() || submitting()) return
    setSubmitting(true)
    setErrorMsg("")
    const repo = repoUrl().trim()
    const target = writableActiveGraphTarget(activeGraph())
    if (!target) {
      setSubmitting(false)
      setErrorMsg(
        graphBlockedReason() ?? t(msg("Choose a writable workspace."))
      )
      return
    }
    try {
      const job = await createAgentJob(
        props.userId!,
        {
          prompt: prompt().trim(),
          billingMode: billingMode(),
          repoUrl: repo || undefined,
          kgID: target.kgID,
        },
        { timeoutMs: AGENT_JOB_START_TIMEOUT_MS }
      )
      if (repo) {
        addRecentRepo(
          {
            uid: props.userId ?? "",
            accountVersion: props.accountVersion ?? 0,
          },
          { fullName: deriveRepoFullName(repo), url: repo }
        )
      }
      invalidateAgentJobScope(props.userId!, target.kgID, job.id)
      if (!activeGraphTargetMatches(target, activeGraph())) {
        toast.success(
          t(msg("Task dispatched to {{label}}"), { label: target.label })
        )
        setErrorMsg(
          t(msg("This task belongs to {{label}}. Switch back to open it."), {
            label: target.label,
          })
        )
        return
      }
      toast.success(
        t(msg("Task dispatched to {{label}}"), { label: target.label })
      )
      props.close()
      requestAgentTask({
        jobId: job.id,
        userId: props.userId!,
        kgID: target.kgID,
      })
    } catch (err) {
      if (isAgentJobStartTimeout(err)) {
        // The task may exist already; another Run could start it twice.
        startTimeout.hold(props.userId!, target.kgID, prompt())
        setStartTimeoutVersion((v) => v + 1)
        invalidateAgentJobScope(props.userId!, target.kgID)
        setErrorMsg(
          t(
            msg(
              "Ditto Code is taking longer than usual to start this task. If it started, it will appear in your tasks, so check there before running it again."
            )
          )
        )
        return
      }
      const ue = notifyError(err, t, {
        operation: t(msg("Couldn't start the task")),
        where: "New task",
      })
      setErrorMsg(ue.message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div class="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <p class="text-xs text-muted-foreground">
        <T>Ditto Code coding harness. Used for tasks that need to</T>{" "}
        <em>
          <T>actually run</T>
        </em>{" "}
        <T>
          code: build apps, edit repos, run commands. Direct entry skips the
          chat approval gate, so clicking Run dispatches immediately.
        </T>
      </p>

      <div class="space-y-1.5">
        <Label for={promptId}>
          <T>Task</T>
        </Label>
        <textarea
          id={promptId}
          value={prompt()}
          onInput={(e) => setPrompt(e.currentTarget.value)}
          placeholder={t(msg("Describe what you want the agent to do…"))}
          rows={6}
          class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
        />
      </div>

      <TemplatePicker
        templates={JOB_TEMPLATES.map((tpl) => ({
          label: tpl.label,
          value: tpl.prompt,
        }))}
        onPick={setPrompt}
      />

      <RepoPicker value={repoUrl()} onChange={setRepoUrl} />

      <BillingPicker current={billingMode()} onPick={setBillingMode} />

      <Show when={errorMsg()}>
        <div role="alert" class="feedback-callout">
          {errorMsg()}
        </div>
      </Show>

      <WorkspaceWriteState reason={graphBlockedReason()} />

      <div
        data-slot="dialog-footer"
        class="mt-auto flex items-center gap-2 pt-2"
      >
        <Button
          variant="outline"
          class="max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
          onClick={props.close}
          disabled={submitting()}
        >
          <T>Cancel</T>
        </Button>
        <Button
          class="max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
          onClick={onSubmit}
          disabled={!canSubmit() || submitting()}
        >
          <Show when={submitting()} fallback={<T>Run task</T>}>
            <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" />{" "}
            <T>Dispatching…</T>
          </Show>
        </Button>
      </div>
    </div>
  )
}

export function WorkflowTab(props: { close: () => void; userId?: string }) {
  type Stage = "compose" | "planning" | "planned" | "approving"
  const t = useT()
  const maxParallelId = createUniqueId()
  const goalId = createUniqueId()
  const [stage, setStage] = createSignal<Stage>("compose")
  const [goal, setGoal] = createSignal("")
  const [maxParallel, setMaxParallel] = createSignal(4)
  const [billingMode, setBillingMode] = createSignal<
    "ditto_tokens" | "byok_openrouter"
  >("ditto_tokens")
  const [planned, setPlanned] = createSignal<AgentWorkflow | undefined>()
  const [errorMsg, setErrorMsg] = createSignal("")
  // Run the workflow in the active graph ("" = main). The server gates write
  // access and tags the workflow + child jobs so they stay scoped to it.
  const activeGraph = useActiveGraphState()
  const graphBlockedReason = () =>
    activeGraphWriteBlockedReason(activeGraph(), t)
  const [plannedTarget, setPlannedTarget] =
    createSignal<ActiveGraphTarget | null>(null)

  const canPlan = () =>
    goal().trim().length > 0 &&
    !!props.userId &&
    stage() === "compose" &&
    !graphBlockedReason()

  const onPlan = async () => {
    if (!canPlan()) return
    setStage("planning")
    setErrorMsg("")
    const target = writableActiveGraphTarget(activeGraph())
    if (!target) {
      setErrorMsg(
        graphBlockedReason() ?? t(msg("Choose a writable workspace."))
      )
      setStage("compose")
      return
    }
    const res = await createAgentWorkflow(props.userId!, {
      goal: goal().trim(),
      billingMode: billingMode(),
      maxParallel: maxParallel(),
      kgID: target.kgID,
    })
    if (res.err) {
      setErrorMsg(res.err.message)
      setStage("compose")
      return
    }
    setPlannedTarget(target)
    setPlanned(res.ok)
    setStage("planned")
    queryClient.invalidateQueries({ queryKey: ["agent-workflows"] })
  }

  const onApprove = async () => {
    const wf = planned()
    const target = plannedTarget()
    if (!wf || !props.userId || !target) return
    if (!activeGraphTargetMatches(target, activeGraph())) {
      setErrorMsg(
        t(
          msg(
            "This plan belongs to {{label}}. Switch back before approving it."
          ),
          { label: target.label }
        )
      )
      return
    }
    setStage("approving")
    setErrorMsg("")
    const res = await approveAgentWorkflow(props.userId, wf.id)
    if (res.err) {
      setErrorMsg(res.err.message)
      setStage("planned")
      return
    }
    toast.success(t(msg("Workflow workers dispatched")))
    queryClient.invalidateQueries({ queryKey: ["agent-workflows"] })
    props.close()
  }

  const onDiscard = async () => {
    const wf = planned()
    if (!wf || !props.userId) {
      props.close()
      return
    }
    // Cancel the awaiting_approval row so it doesn't linger.
    await cancelAgentWorkflow(props.userId, wf.id)
    queryClient.invalidateQueries({ queryKey: ["agent-workflows"] })
    props.close()
  }

  return (
    <div class="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <Switch>
        <Match when={stage() === "compose" || stage() === "planning"}>
          <p class="text-xs text-muted-foreground">
            <T>
              Multi-agent fan-out. The planner decomposes your goal into 2–6
              parallel sub-agents and returns a cost estimate. Workers don't
              start until you Approve.
            </T>
          </p>

          <div class="space-y-1.5">
            <Label for={goalId}>
              <T>Goal</T>
            </Label>
            <textarea
              id={goalId}
              value={goal()}
              onInput={(e) => setGoal(e.currentTarget.value)}
              placeholder={t(
                msg("Describe the multi-part work you want to fan out…")
              )}
              rows={6}
              class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          <TemplatePicker
            templates={WORKFLOW_TEMPLATES.map((tpl) => ({
              label: tpl.label,
              value: tpl.goal,
            }))}
            onPick={setGoal}
          />

          <div class="space-y-1.5">
            <label class="text-sm font-medium" for={maxParallelId}>
              <T>
                Max parallel sub-agents: <Var>{maxParallel()}</Var>
              </T>
            </label>
            <input
              id={maxParallelId}
              type="range"
              min={1}
              max={8}
              step={1}
              value={maxParallel()}
              onInput={(e) =>
                setMaxParallel(parseInt(e.currentTarget.value, 10))
              }
              class="w-full max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
            />
            <p class="text-[11px] text-muted-foreground">
              <T>
                Cap on workers. Higher = more parallel coverage, higher worst-
                case cost. Default 4.
              </T>
            </p>
          </div>

          <BillingPicker current={billingMode()} onPick={setBillingMode} />

          <Show when={errorMsg()}>
            <div role="alert" class="feedback-callout">
              {errorMsg()}
            </div>
          </Show>

          <WorkspaceWriteState reason={graphBlockedReason()} />

          <div
            data-slot="dialog-footer"
            class="mt-auto flex items-center gap-2 pt-2"
          >
            <Button
              variant="outline"
              class="max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
              onClick={props.close}
              disabled={stage() === "planning"}
            >
              <T>Cancel</T>
            </Button>
            <Button
              class="max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
              onClick={onPlan}
              disabled={!canPlan()}
            >
              <Show
                when={stage() === "planning"}
                fallback={<T>Plan workflow</T>}
              >
                <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" />{" "}
                <T>Planning…</T>
              </Show>
            </Button>
          </div>
        </Match>

        <Match when={stage() === "planned" || stage() === "approving"}>
          <PlannedPreview workflow={planned()!} />

          <Show when={plannedTarget()}>
            {(target) => (
              <p class="text-xs text-muted-foreground" role="status">
                <T>
                  Planned for <Var>{target().label}</Var>
                </T>
              </p>
            )}
          </Show>

          <Show when={errorMsg()}>
            <div role="alert" class="feedback-callout">
              {errorMsg()}
            </div>
          </Show>

          <div
            data-slot="dialog-footer"
            class="mt-auto flex items-center gap-2 pt-2"
          >
            <Button
              variant="outline"
              class="max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
              onClick={onDiscard}
              disabled={stage() === "approving"}
            >
              <T>Discard plan</T>
            </Button>
            <Button
              class="max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11"
              onClick={onApprove}
              disabled={
                stage() === "approving" ||
                !plannedTarget() ||
                !activeGraphTargetMatches(plannedTarget()!, activeGraph())
              }
            >
              <Show
                when={stage() === "approving"}
                fallback={<T>Approve &amp; run</T>}
              >
                <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" />{" "}
                <T>Starting workers…</T>
              </Show>
            </Button>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

function activeGraphWriteBlockedReason(
  graph: ActiveGraphState,
  t: ReturnType<typeof useT>
): string | null {
  if (graph.status === "loading") return t(msg("Loading workspace details…"))
  if (graph.status === "missing") {
    return t(msg("This workspace is unavailable. Choose another workspace."))
  }
  if (!graph.canWrite)
    return t(msg("{{label}} is read-only."), { label: graph.label })
  return null
}

function WorkspaceWriteState(props: { reason: string | null }) {
  return (
    <Show when={props.reason}>
      {(reason) => (
        <p
          class="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground"
          role="status"
        >
          <AlertTriangle
            class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          {reason()}
        </p>
      )}
    </Show>
  )
}

function PlannedPreview(props: { workflow: AgentWorkflow }) {
  const subtasks = () => props.workflow.plan?.subTasks ?? []
  const highCost = () =>
    props.workflow.plan?.estimate?.confidenceHighMillicents ?? 0
  const showRange = () =>
    highCost() > 0 && highCost() > props.workflow.estimatedMillicents

  return (
    <>
      <div role="status" class="feedback-callout">
        <div class="text-xs font-medium text-muted-foreground">
          <T>Planned:</T>{" "}
          <Plural
            n={subtasks().length}
            one="{n} parallel sub-agent"
            other="{n} parallel sub-agents"
          />
        </div>
        <p class="mt-1 text-sm text-foreground">{props.workflow.goal}</p>
        <div class="mt-2 text-xs text-muted-foreground">
          <T>Est. cost:</T>{" "}
          <span class="font-medium text-foreground">
            {formatCost(props.workflow.estimatedMillicents)}
          </span>
          <Show when={showRange()}>
            <span>
              {" "}
              <T>
                (up to <Var>{formatCost(highCost())}</Var>)
              </T>
            </span>
          </Show>
        </div>
      </div>

      <div class="space-y-1.5">
        <div class="text-xs font-medium text-muted-foreground">
          <T>Sub-agents</T>
        </div>
        <ul class="space-y-1.5">
          <For each={subtasks()}>
            {(st) => (
              <li class="rounded-md border border-border/60 bg-muted/20 p-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="rounded bg-blue-400/10 px-1.5 py-0.5 font-mono text-[10px] text-blue-400">
                    {st.label}
                  </span>
                  <Show when={st.estimate?.costMillicents}>
                    <span class="text-[11px] text-muted-foreground">
                      <T>
                        est.{" "}
                        <Var>
                          {formatCost(st.estimate?.costMillicents ?? 0)}
                        </Var>
                      </T>
                    </span>
                  </Show>
                </div>
                <p class="mt-1 line-clamp-2 text-[12px] leading-snug text-foreground/80">
                  {st.prompt}
                </p>
              </li>
            )}
          </For>
        </ul>
      </div>
    </>
  )
}

function TemplatePicker(props: {
  templates: { label: string; value: string }[]
  onPick: (value: string) => void
}) {
  const t = useT()
  return (
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="text-[11px] uppercase tracking-wide text-muted-foreground">
        <T>Templates:</T>
      </span>
      <For each={props.templates}>
        {(tpl) => (
          <button
            type="button"
            onClick={() => props.onPick(tpl.value)}
            class="group inline-flex items-center rounded-md text-[11px] outline-none max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span class="rounded-md border border-border/60 bg-muted/30 px-2 py-0.5 group-hover:bg-muted">
              {t(tpl.label)}
            </span>
          </button>
        )}
      </For>
    </div>
  )
}

type BillingMode = "ditto_tokens" | "byok_openrouter"

function BillingPicker(props: {
  current: BillingMode
  onPick: (value: BillingMode) => void
}): JSX.Element {
  const t = useT()
  const labelId = createUniqueId()
  return (
    <div class="space-y-1.5">
      <span id={labelId} class="text-sm font-medium">
        <T>Billing</T>
      </span>
      <div role="group" aria-labelledby={labelId} class="flex gap-2">
        <BillingPill
          current={props.current}
          value="ditto_tokens"
          label={t(msg("Ditto credits"))}
          onPick={props.onPick}
        />
        <BillingPill
          current={props.current}
          value="byok_openrouter"
          label={t(msg("BYOK OpenRouter"))}
          onPick={props.onPick}
        />
      </div>
    </div>
  )
}

function BillingPill(props: {
  current: BillingMode
  value: BillingMode
  label: string
  onPick: (value: BillingMode) => void
}): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={props.current === props.value ? "true" : "false"}
      onClick={() => props.onPick(props.value)}
      class="group inline-flex items-center rounded-md outline-none max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span
        class={
          props.current === props.value
            ? "rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
            : "rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground group-hover:bg-muted"
        }
      >
        {props.label}
      </span>
    </button>
  )
}

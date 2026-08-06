import { AlertTriangle, Layers, Loader2, Terminal } from "lucide-solid"
import { createSignal, For, JSX, Match, Show, Switch } from "solid-js"
import { toast } from "sonner-solid"
import { createAgentJob } from "@/api/agentJobs"
import {
  type AgentWorkflow,
  approveAgentWorkflow,
  cancelAgentWorkflow,
  createAgentWorkflow,
} from "@/api/agentWorkflows"
import { RepoPicker } from "@/components/agent-tasks/RepoPicker"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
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
import { queryClient } from "@/lib/queryClient"
import { addRecentRepo, deriveRepoFullName } from "@/lib/recentRepos"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"

// Three starter templates per mode. Small set: enough to teach the
// distinction (write code vs orchestrate parallel work) without burying
// users in choices.
const JOB_TEMPLATES: { label: string; prompt: string }[] = [
  {
    label: "Refactor a folder",
    prompt:
      "Refactor the components in this folder for clarity: extract helpers, drop dead code, and improve naming. Show me a summary of the changes when done.",
  },
  {
    label: "Build a TODO app",
    prompt:
      "Build a minimal TODO web app with React + TypeScript. Include add/edit/delete, persistence to localStorage, and a clean dark-mode design.",
  },
  {
    label: "Add tests to a repo",
    prompt:
      "Audit this repo for test coverage gaps in the most critical paths and write Vitest unit tests for the top 3 gaps you find.",
  },
]

const WORKFLOW_TEMPLATES: { label: string; goal: string }[] = [
  {
    label: "Security + perf + correctness audit",
    goal: "Audit this codebase across three lenses in parallel: security vulnerabilities, performance hot paths, and correctness bugs. Synthesize the findings into one prioritized report.",
  },
  {
    label: "Build app: schema + backend + frontend",
    goal: "Build a multi-user note-taking app. Split into three parallel workers: database schema design, backend REST API in Go, and React frontend with auth.",
  },
  {
    label: "Research a question from 3 angles",
    goal: "Research this question from three angles in parallel: technical feasibility, market viability, and competitive landscape. Then synthesize a recommendation.",
  },
]

function formatCost(millicents: number): string {
  if (!Number.isFinite(millicents) || millicents <= 0) return "$0.00"
  return `$${(millicents / 100_000).toFixed(4)}`
}

export function NewAgentModal() {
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
      title="New Task"
      initialSize={{ width: 640, height: 720 }}
      fixedCentered={isWidescreen()}
      onRequestClose={close}
      persistTabKey="new-agent-modal-tab"
      tabs={[
        {
          id: "single",
          label: "Single task",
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
          label: "Workflow",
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
  const graphBlockedReason = () => activeGraphWriteBlockedReason(activeGraph())

  const canSubmit = () =>
    prompt().trim().length > 0 && !!props.userId && !graphBlockedReason()

  const onSubmit = async () => {
    if (!canSubmit() || submitting()) return
    setSubmitting(true)
    setErrorMsg("")
    const repo = repoUrl().trim()
    const target = writableActiveGraphTarget(activeGraph())
    if (!target) {
      setSubmitting(false)
      setErrorMsg(graphBlockedReason() ?? "Choose a writable workspace.")
      return
    }
    try {
      const job = await createAgentJob(props.userId!, {
        prompt: prompt().trim(),
        billingMode: billingMode(),
        repoUrl: repo || undefined,
        kgID: target.kgID,
      })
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
        toast.success(`Task dispatched to ${target.label}`)
        setErrorMsg(
          `This task belongs to ${target.label}. Switch back to open it.`
        )
        return
      }
      toast.success(`Task dispatched to ${target.label}`)
      props.close()
      requestAgentTask({
        jobId: job.id,
        userId: props.userId!,
        kgID: target.kgID,
      })
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to start agent task"
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div class="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <p class="text-xs text-muted-foreground">
        Ditto Code coding harness. Used for tasks that need to{" "}
        <em>actually run</em> code: build apps, edit repos, run commands. Direct
        entry skips the chat approval gate, so clicking Run dispatches
        immediately.
      </p>

      <div class="space-y-1.5">
        <label class="text-sm font-medium">Task</label>
        <textarea
          value={prompt()}
          onInput={(e) => setPrompt(e.currentTarget.value)}
          placeholder="Describe what you want the agent to do…"
          rows={6}
          class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
        />
      </div>

      <TemplatePicker
        templates={JOB_TEMPLATES.map((t) => ({
          label: t.label,
          value: t.prompt,
        }))}
        onPick={setPrompt}
      />

      <RepoPicker value={repoUrl()} onChange={setRepoUrl} />

      <div class="space-y-1.5">
        <label class="text-sm font-medium">Billing</label>
        <div class="flex gap-2">
          <BillingPill
            current={billingMode()}
            value="ditto_tokens"
            label="Ditto tokens"
            onPick={setBillingMode}
          />
          <BillingPill
            current={billingMode()}
            value="byok_openrouter"
            label="BYOK OpenRouter"
            onPick={setBillingMode}
          />
        </div>
      </div>

      <Show when={errorMsg()}>
        <div class="rounded-md border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-500">
          {errorMsg()}
        </div>
      </Show>

      <WorkspaceWriteState reason={graphBlockedReason()} />

      <div class="mt-auto flex items-center justify-end gap-2 pt-2">
        <Button variant="outline" onClick={props.close} disabled={submitting()}>
          Cancel
        </Button>
        <Button onClick={onSubmit} disabled={!canSubmit() || submitting()}>
          <Show when={submitting()} fallback={<>Run task</>}>
            <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" /> Dispatching…
          </Show>
        </Button>
      </div>
    </div>
  )
}

export function WorkflowTab(props: { close: () => void; userId?: string }) {
  type Stage = "compose" | "planning" | "planned" | "approving"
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
  const graphBlockedReason = () => activeGraphWriteBlockedReason(activeGraph())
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
      setErrorMsg(graphBlockedReason() ?? "Choose a writable workspace.")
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
        `This plan belongs to ${target.label}. Switch back before approving it.`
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
    toast.success("Workflow workers dispatched")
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
            Multi-agent fan-out. The planner decomposes your goal into 2–6
            parallel sub-agents and returns a cost estimate. Workers don't start
            until you Approve.
          </p>

          <div class="space-y-1.5">
            <label class="text-sm font-medium">Goal</label>
            <textarea
              value={goal()}
              onInput={(e) => setGoal(e.currentTarget.value)}
              placeholder="Describe the multi-part work you want to fan out…"
              rows={6}
              class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          <TemplatePicker
            templates={WORKFLOW_TEMPLATES.map((t) => ({
              label: t.label,
              value: t.goal,
            }))}
            onPick={setGoal}
          />

          <div class="space-y-1.5">
            <label class="text-sm font-medium">
              Max parallel sub-agents: {maxParallel()}
            </label>
            <input
              type="range"
              min={1}
              max={8}
              step={1}
              value={maxParallel()}
              onInput={(e) =>
                setMaxParallel(parseInt(e.currentTarget.value, 10))
              }
              class="w-full"
            />
            <p class="text-[11px] text-muted-foreground">
              Cap on workers. Higher = more parallel coverage, higher worst-
              case cost. Default 4.
            </p>
          </div>

          <div class="space-y-1.5">
            <label class="text-sm font-medium">Billing</label>
            <div class="flex gap-2">
              <BillingPill
                current={billingMode()}
                value="ditto_tokens"
                label="Ditto tokens"
                onPick={setBillingMode}
              />
              <BillingPill
                current={billingMode()}
                value="byok_openrouter"
                label="BYOK OpenRouter"
                onPick={setBillingMode}
              />
            </div>
          </div>

          <Show when={errorMsg()}>
            <div class="rounded-md border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-500">
              {errorMsg()}
            </div>
          </Show>

          <WorkspaceWriteState reason={graphBlockedReason()} />

          <div class="mt-auto flex items-center justify-end gap-2 pt-2">
            <Button
              variant="outline"
              onClick={props.close}
              disabled={stage() === "planning"}
            >
              Cancel
            </Button>
            <Button onClick={onPlan} disabled={!canPlan()}>
              <Show when={stage() === "planning"} fallback={<>Plan workflow</>}>
                <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" /> Planning…
              </Show>
            </Button>
          </div>
        </Match>

        <Match when={stage() === "planned" || stage() === "approving"}>
          <PlannedPreview workflow={planned()!} />

          <Show when={plannedTarget()}>
            {(target) => (
              <p class="text-xs text-muted-foreground" role="status">
                Planned for {target().label}
              </p>
            )}
          </Show>

          <Show when={errorMsg()}>
            <div class="rounded-md border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-500">
              {errorMsg()}
            </div>
          </Show>

          <div class="mt-auto flex items-center justify-between gap-2 pt-2">
            <Button
              variant="outline"
              onClick={onDiscard}
              disabled={stage() === "approving"}
            >
              Discard plan
            </Button>
            <Button
              onClick={onApprove}
              disabled={
                stage() === "approving" ||
                !plannedTarget() ||
                !activeGraphTargetMatches(plannedTarget()!, activeGraph())
              }
            >
              <Show
                when={stage() === "approving"}
                fallback={<>Approve &amp; run</>}
              >
                <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" /> Starting
                workers…
              </Show>
            </Button>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

function activeGraphWriteBlockedReason(graph: ActiveGraphState): string | null {
  if (graph.status === "loading") return "Loading workspace details…"
  if (graph.status === "missing") {
    return "This workspace is unavailable. Choose another workspace."
  }
  if (!graph.canWrite) return `${graph.label} is read-only.`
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
      <div class="rounded-md border border-blue-200 bg-blue-50 p-3 dark:border-blue-800 dark:bg-blue-950/20">
        <div class="text-xs font-medium text-blue-700 dark:text-blue-300">
          Planned: {subtasks().length} parallel sub-agent
          {subtasks().length === 1 ? "" : "s"}
        </div>
        <p class="mt-1 text-sm text-foreground">{props.workflow.goal}</p>
        <div class="mt-2 text-xs text-muted-foreground">
          Est. cost:{" "}
          <span class="font-medium text-foreground">
            {formatCost(props.workflow.estimatedMillicents)}
          </span>
          <Show when={showRange()}>
            <span> (up to {formatCost(highCost())})</span>
          </Show>
        </div>
      </div>

      <div class="space-y-1.5">
        <div class="text-xs font-medium text-muted-foreground">Sub-agents</div>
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
                      est. {formatCost(st.estimate?.costMillicents ?? 0)}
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
  return (
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="text-[11px] uppercase tracking-wide text-muted-foreground">
        Templates:
      </span>
      <For each={props.templates}>
        {(t) => (
          <button
            type="button"
            onClick={() => props.onPick(t.value)}
            class="rounded-md border border-border/60 bg-muted/30 px-2 py-0.5 text-[11px] hover:bg-muted"
          >
            {t.label}
          </button>
        )}
      </For>
    </div>
  )
}

function BillingPill(props: {
  current: "ditto_tokens" | "byok_openrouter"
  value: "ditto_tokens" | "byok_openrouter"
  label: string
  onPick: (v: "ditto_tokens" | "byok_openrouter") => void
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={() => props.onPick(props.value)}
      class={
        props.current === props.value
          ? "rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
          : "rounded-md border border-border bg-background px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted"
      }
    >
      {props.label}
    </button>
  )
}

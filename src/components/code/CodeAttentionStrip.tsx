import { createMemo, createSignal, For, Show } from "solid-js"
import { AlertCircle, Check } from "@/components/shell/AppIcons"
import type { AgentJob } from "@/api/agentJobs"
import {
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import { useAgentJobActions } from "@/hooks/useAgentJobs"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { harnessOption } from "@/lib/harness"
import { openCodeTask } from "./codeModeState"
import {
  codeTaskNeedsAttention,
  codeTaskTitle,
  isCodeTask,
  latestRunPerTask,
  NO_REPO_KEY,
  repoRefFromUrl,
  sortCodeTasks,
} from "./codeTasks"
import { useCodeTaskList } from "./useCodeTasks"
import type { JSX } from "@solidjs/web"

const MAX_ATTENTION_ITEMS = 4

/**
 * Live "Needs attention" triage strip on the Code start view.
 *
 * Surfaces tasks waiting for human approval (with one-tap Approve) and
 * interrupted/failed resumable tasks so web, mobile, and desktop users can
 * unblock active coding agents without hunting through the sidebar.
 */
export function CodeAttentionStrip(): JSX.Element {
  const t = useT()
  const { user } = useAuth()
  const graph = useActiveGraphState()
  const surfaces = useSurfaceCoordinator()
  const list = useCodeTaskList()
  const { approveJob } = useAgentJobActions()
  const [approving, setApproving] = createSignal<ReadonlySet<string>>(new Set())

  const allItems = createMemo(() => {
    const latest = latestRunPerTask(list.jobs())
    return sortCodeTasks(
      latest.filter((job) => isCodeTask(job) && codeTaskNeedsAttention(job))
    )
  })
  const items = createMemo(() => allItems().slice(0, MAX_ATTENTION_ITEMS))

  const canApprove = (job: AgentJob) => {
    const target = writableActiveGraphTarget(graph())
    return (
      job.status === "awaiting_approval" &&
      Boolean(target) &&
      job.kgId === graph().kgID
    )
  }

  const open = (job: AgentJob) => {
    const uid = user()?.uid ?? ""
    openCodeTask(job, { uid, kgID: graph().kgID }, surfaces)
  }

  const approve = async (job: AgentJob) => {
    if (!canApprove(job) || approving().has(job.id)) return
    setApproving((prev) => new Set([...prev, job.id]))
    try {
      await approveJob(job.id)
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Couldn't approve the task")),
        where: "Code › attention strip",
      })
    } finally {
      setApproving((prev) => {
        const next = new Set(prev)
        next.delete(job.id)
        return next
      })
    }
  }

  return (
    <Show when={items().length > 0}>
      <section
        class="code-attention-strip"
        aria-label={t(msg("Tasks needing attention"))}
        data-testid="code-attention-strip"
      >
        <div class="code-attention-head">
          <AlertCircle class="h-4 w-4 shrink-0" aria-hidden="true" />
          <h2>
            <T>Needs attention</T>
          </h2>
          <span class="code-active-count" data-testid="code-attention-count">
            {allItems().length}
          </span>
        </div>
        <div class="code-attention-list">
          <For each={items()}>
            {(job) => {
              const repo = () => repoRefFromUrl(job.repoUrl)
              const busy = () => approving().has(job.id)
              const isApproval = () => job.status === "awaiting_approval"
              return (
                <div
                  class="code-attention-row"
                  data-testid="code-attention-item"
                  data-job-id={job.id}
                >
                  <button
                    type="button"
                    class="code-attention-main"
                    onClick={() => open(job)}
                  >
                    <span
                      class="code-status-dot"
                      data-status={job.status}
                      aria-hidden="true"
                    />
                    <span class="code-attention-copy">
                      <span class="code-attention-title">
                        {codeTaskTitle(job, t(msg("Task")))}
                      </span>
                      <span class="code-attention-meta">
                        {isApproval()
                          ? t(msg("Awaiting approval"))
                          : t(msg("Failed · resumable"))}
                        <Show when={repo().key !== NO_REPO_KEY}>
                          {" · "}
                          {repo().fullName}
                        </Show>
                        <Show when={job.harness}>
                          {" · "}
                          {harnessOption(job.harness).label}
                        </Show>
                      </span>
                    </span>
                  </button>
                  <Show when={canApprove(job)}>
                    <button
                      type="button"
                      class="code-attention-approve"
                      disabled={busy()}
                      data-testid="code-attention-approve"
                      onClick={() => void approve(job)}
                    >
                      <Check class="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {busy() ? t(msg("Approving…")) : t(msg("Approve"))}
                      </span>
                    </button>
                  </Show>
                </div>
              )
            }}
          </For>
        </div>
      </section>
    </Show>
  )
}

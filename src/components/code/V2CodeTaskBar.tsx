import "./V2Code.css"
import {
  createEffect,
  createMemo,
  For,
  type JSX,
  on,
  onCleanup,
  Show,
} from "solid-js"
import type { AgentJob, AgentJobStatus } from "@/api/agentJobs"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import {
  invalidateAgentJobScope,
  useAgentJobActions,
} from "@/hooks/useAgentJobs"
import { useAuth } from "@/hooks/useAuth"
import { requestCode } from "@/hooks/useHomeScreen"
import { useProjects } from "@/hooks/useProjects"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { TaskRecoveryStatus } from "./TaskRecoveryStatus"
import { clearCodeTask } from "./codeModeState"
import { isActiveCodeTask, NO_REPO_KEY, repoRefFromUrl } from "./codeTasks"
import { useCodeTask, useCodeTaskList } from "./useCodeTasks"

const STATUS_LABEL: Record<AgentJobStatus, string> = {
  awaiting_approval: msg("Awaiting approval"),
  pending: msg("Starting"),
  running: msg("Running"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  cancelled: msg("Cancelled"),
}

/** Every repository the task works in, each once. */
function taskRepos(job: AgentJob): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const url of [...(job.repoUrls ?? []), job.repoUrl ?? ""]) {
    const ref = repoRefFromUrl(url)
    if (ref.key === NO_REPO_KEY || seen.has(ref.key)) continue
    seen.add(ref.key)
    out.push(ref.url)
  }
  return out
}

/**
 * The strip above a code task's conversation: where the task works (its
 * project or repositories), its run status, and Stop while it runs. The
 * conversation itself — the harness's messages and tool calls, recorded by
 * Ditto Router — is the ordinary chat feed below it.
 */
export function V2CodeTaskBar(props: { jobId: string }): JSX.Element {
  const t = useT()
  const { user } = useAuth()
  const graph = useActiveGraphState()
  const list = useCodeTaskList()
  const job = useCodeTask(() => props.jobId, list.jobs)
  const projects = useProjects()
  const { cancelJob } = useAgentJobActions()

  const project = createMemo(() => {
    const id = job()?.projectId
    return id ? projects.byId().get(id) : undefined
  })
  const repos = createMemo(() => {
    const current = job()
    return current ? taskRepos(current) : []
  })
  // Keep the task list current while the task is open: a follow-up adds a
  // run to this thread (the bar and the panel row follow the newest run), and
  // a run that ends must not leave its row reading "Running".
  const refreshList = () => {
    const uid = user()?.uid
    if (uid) invalidateAgentJobScope(uid, graph().kgID)
  }
  const refresher = setInterval(refreshList, 8_000)
  onCleanup(() => clearInterval(refresher))
  createEffect(
    on(
      () => job()?.status,
      (status, previous) => {
        if (previous && status !== previous) refreshList()
      },
      { defer: true }
    )
  )

  const back = () => {
    const uid = user()?.uid ?? ""
    clearCodeTask(uid, graph().kgID)
    requestCode()
  }
  const stop = async () => {
    const current = job()
    if (!current || !isActiveCodeTask(current)) return
    try {
      await cancelJob(current.id)
    } catch (err) {
      notifyError(err, t, { operation: t(msg("Couldn't stop the task")) })
    }
  }

  return (
    <div class="v2-code-task-bar" data-testid="code-task-bar">
      <button
        type="button"
        class="v2-studio-icon-button"
        aria-label={t(msg("Back to Code"))}
        title={t(msg("Back to Code"))}
        onClick={back}
      >
        <V2Icon name="back" />
      </button>
      <Show when={job()}>
        {(current) => (
          <>
            <span
              class="v2-code-status-dot"
              data-status={current().status}
              role="img"
              aria-label={t(STATUS_LABEL[current().status])}
            />
            <span class="v2-code-task-bar-status">
              {t(STATUS_LABEL[current().status])}
            </span>
            <div class="v2-code-task-bar-where">
              <Show
                when={project()}
                fallback={
                  <Show
                    when={repos().length > 0}
                    fallback={
                      <span class="v2-code-task-bar-chip">
                        <T>No repository</T>
                      </span>
                    }
                  >
                    <For each={repos()}>
                      {(url) => (
                        <a
                          class="v2-code-task-bar-chip"
                          href={/^https:\/\//i.test(url) ? url : undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {repoRefFromUrl(url).fullName}
                        </a>
                      )}
                    </For>
                  </Show>
                }
              >
                {(found) => (
                  <span
                    class="v2-code-task-bar-chip"
                    title={repos()
                      .map((url) => repoRefFromUrl(url).fullName)
                      .join(", ")}
                  >
                    <V2Icon name="folder" size={12} />
                    {found().name}
                  </span>
                )}
              </Show>
            </div>
            <TaskRecoveryStatus
              job={current()}
              canMutate={!!writableActiveGraphTarget(graph())}
            />
            <Show when={isActiveCodeTask(current())}>
              <button
                type="button"
                class="v2-code-task-bar-stop"
                onClick={() => void stop()}
                data-testid="code-task-stop"
              >
                <T>Stop task</T>
              </button>
            </Show>
          </>
        )}
      </Show>
    </div>
  )
}

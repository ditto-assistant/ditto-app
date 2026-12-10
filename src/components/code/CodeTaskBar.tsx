import "./Code.css"
import { createEffect, createMemo, For, onCleanup, Show } from "solid-js"
import type { AgentJob, AgentJobStatus } from "@/api/agentJobs"
import { FLAG_UNIFIED_SITE_PUBLISHING } from "@/api/features"
import { BrandIcon } from "@/components/shell/Brand"
import {
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import {
  invalidateAgentJobScope,
  useAgentJobActions,
} from "@/hooks/useAgentJobs"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { requestCode } from "@/hooks/useHomeScreen"
import { useProjects } from "@/hooks/useProjects"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { harnessOption } from "@/lib/harness"
import { effectiveTaskStatusLabel, JobPublishStatus } from "./JobPublishStatus"
import { TaskRecoveryStatus } from "./TaskRecoveryStatus"
import { clearCodeTask } from "./codeModeState"
import { isActiveCodeTask, NO_REPO_KEY, repoRefFromUrl } from "./codeTasks"
import { useCodeTask, useCodeTaskList } from "./useCodeTasks"
import type { JSX } from "@solidjs/web"

export const TASK_STATUS_LABEL: Record<AgentJobStatus, string> = {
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
 * The strip above a task's conversation: back, the run's status, where it
 * works (its project or repositories), then the caller's controls. Shared by
 * a Router task's chat thread and the task view, so both read the same.
 */
export function TaskBarFrame(props: {
  job: AgentJob | undefined
  /** The task's name, above its status line. */
  title?: string
  backLabel: string
  onBack: () => void
  /** Quiet facts after the status: harness, time left, attempt. */
  meta?: JSX.Element
  /** A full-width row under the bar (recovery details), so it never squeezes the title. */
  below?: JSX.Element
  children?: JSX.Element
}): JSX.Element {
  const t = useT()
  const unifiedSitePublishingEnabled = useFeature(FLAG_UNIFIED_SITE_PUBLISHING)
  const projects = useProjects()
  const project = createMemo(() => {
    const id = props.job?.projectId
    return id ? projects.byId().get(id) : undefined
  })
  const repos = createMemo(() => (props.job ? taskRepos(props.job) : []))
  return (
    <div class="code-task-bar" data-testid="code-task-bar">
      <button
        type="button"
        class="studio-icon-button"
        aria-label={props.backLabel}
        title={props.backLabel}
        onClick={() => props.onBack()}
      >
        <BrandIcon name="back" />
      </button>
      <Show when={props.job}>
        {(job) => (
          <>
            <div class="code-task-bar-heading">
              <Show when={props.title}>
                <strong class="code-task-bar-title">{props.title}</strong>
              </Show>
              <div class="code-task-bar-meta">
                <span
                  class="code-status-dot"
                  data-status={job().status}
                  aria-hidden="true"
                />
                <span
                  class="code-task-bar-status"
                  data-testid="code-task-status"
                >
                  <span>
                    {t(
                      unifiedSitePublishingEnabled()
                        ? effectiveTaskStatusLabel(job(), TASK_STATUS_LABEL)
                        : TASK_STATUS_LABEL[job().status]
                    )}
                  </span>
                  {props.meta}
                </span>
                <Show
                  when={project()}
                  fallback={
                    <Show
                      when={repos().length > 0}
                      fallback={
                        <span class="code-task-bar-chip">
                          <T>No repository</T>
                        </span>
                      }
                    >
                      <For each={repos()}>
                        {(url) => (
                          <a
                            class="code-task-bar-chip"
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
                      class="code-task-bar-chip"
                      title={repos()
                        .map((url) => repoRefFromUrl(url).fullName)
                        .join(", ")}
                    >
                      <BrandIcon name="folder" size={12} />
                      {found().name}
                    </span>
                  )}
                </Show>
              </div>
            </div>
            <div class="code-task-bar-actions">{props.children}</div>
            <div class="code-task-bar-below">{props.below}</div>
          </>
        )}
      </Show>
    </div>
  )
}

function shortTaskModel(raw: string | undefined): string {
  const value = (raw ?? "").trim()
  if (!value) return ""
  const sep = value.indexOf("::")
  const stripped = sep >= 0 ? value.slice(sep + 2) : value
  const slash = stripped.lastIndexOf("/")
  return slash >= 0 ? stripped.slice(slash + 1) : stripped
}

/**
 * The strip above a Router code task's conversation: its run status, where it
 * works, and Stop while it runs. The conversation itself — the harness's
 * messages and tool calls, recorded by Ditto Router — is the chat feed below.
 */
export function CodeTaskBar(props: { jobId: string }): JSX.Element {
  const t = useT()
  const unifiedSitePublishingEnabled = useFeature(FLAG_UNIFIED_SITE_PUBLISHING)
  const { user } = useAuth()
  const graph = useActiveGraphState()
  const list = useCodeTaskList()
  const job = useCodeTask(() => props.jobId, list.jobs)
  const { cancelJob } = useAgentJobActions()

  // Keep the task list current while the task is open: a follow-up adds a
  // run to this thread (the bar and the panel row follow the newest run), and
  // a run that ends must not leave its row reading "Running".
  const refreshList = () => {
    const uid = user()?.uid
    if (uid) invalidateAgentJobScope(uid, graph().kgID)
  }
  const refreshIfVisible = () => {
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    )
      return
    refreshList()
  }
  const refresher = setInterval(refreshIfVisible, 8_000)
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") refreshList()
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange)
  }
  onCleanup(() => {
    clearInterval(refresher)
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  })
  createEffect(
    () => job()?.status,
    (status, previous) => {
      if (previous && status !== previous) refreshList()
    }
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

  const runtimeMeta = createMemo(() => {
    const current = job()
    if (!current) return ""
    const parts: string[] = []
    if (current.harness) parts.push(harnessOption(current.harness).label)
    const model = shortTaskModel(current.model)
    if (model) parts.push(model)
    return parts.join(" · ")
  })

  return (
    <TaskBarFrame
      job={job()}
      backLabel={t(msg("Back to Code"))}
      onBack={back}
      meta={
        <Show when={runtimeMeta()}>
          {(label) => (
            <span
              class="code-task-bar-runtime"
              data-testid="code-task-runtime-meta"
            >
              {" · "}
              {label()}
            </span>
          )}
        </Show>
      }
      below={
        <Show when={job()}>
          {(current) => (
            <>
              <Show when={unifiedSitePublishingEnabled()}>
                <JobPublishStatus job={current()} />
              </Show>
              <TaskRecoveryStatus
                job={current()}
                canMutate={!!writableActiveGraphTarget(graph())}
              />
            </>
          )}
        </Show>
      }
    >
      <Show when={job() && isActiveCodeTask(job()!)}>
        <button
          type="button"
          class="code-task-bar-button"
          onClick={() => void stop()}
          data-testid="code-task-stop"
        >
          <BrandIcon name="stop" size={14} />
          <span class="max-sm:sr-only">
            <T>Stop task</T>
          </span>
        </button>
      </Show>
    </TaskBarFrame>
  )
}

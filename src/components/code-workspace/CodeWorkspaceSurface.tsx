import {
  Archive,
  Boxes,
  Check,
  ChevronRight,
  Circle,
  Code2,
  Compass,
  ExternalLink,
  FileCode2,
  Folder,
  FolderClosed,
  GitBranch,
  Github,
  HelpCircle,
  History,
  ListChecks,
  Loader2,
  LucideIcon,
  Network,
  PanelRight,
  Pause,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  Timer,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { createStore } from "solid-js/store"
import { toast } from "sonner-solid"

import {
  type AgentJob,
  type AgentJobEvent,
  pauseAgentJob,
  resumeAgentJob,
  sendAgentJobMessage,
} from "@/api/agentJobs"
import type { GitHubRepo } from "@/api/github"
import { JobQAPanel } from "@/components/agent-tasks/JobQAPanel"
import { setNewAgentTaskDefaults } from "@/components/agent-tasks/NewAgentModal"
import { StatusBadge } from "@/components/agent-tasks/StatusBadge"
import { useAuth } from "@/hooks/useAuth"
import type { Subject } from "@/types/common"
import {
  buildCodeWorkspaceTree,
  type CodeWorkspaceTreeNode,
  summarizeCodeWorkspaceDiffStats,
} from "@/lib/codeWorkspaceTree"
import { extractCodeWorkspaceFileChanges } from "@/lib/codeWorkspaceJobFiles"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { requestSubjectView } from "@/hooks/useHomeScreen"
import { useAgentArtifactCount } from "@/hooks/useAgentArtifacts"
import {
  useAgentJobActions,
  useAgentJobEvents,
  useAgentJobsList,
  useRunningJobCount,
} from "@/hooks/useAgentJobs"
import {
  useGitHubOAuth,
  useGitHubRepos,
  useGitHubStatus,
} from "@/hooks/useGitHub"
import { ModalId, useModal } from "@/hooks/useModal"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useThreads } from "@/hooks/useThreads"
import { queryClient } from "@/lib/queryClient"
import {
  deriveRepoFullName,
  getRecentRepos,
  type RecentRepo,
} from "@/lib/recentRepos"

type PlanStatus = "completed" | "inProgress" | "queued"
type DetailPanelId = "context" | "repository" | "activity"
type TaskStageStatus = "complete" | "active" | "waiting" | "failed"
type TaskListMode = "active" | "archived"

interface PlanStep {
  status: PlanStatus
  label: string
}

interface TaskStage {
  label: string
  detail: string
  status: TaskStageStatus
}

const isRunnableStatus = (job: AgentJob | undefined) =>
  job?.status === "running" || job?.status === "pending"

const isTerminalStatus = (job: AgentJob | undefined) =>
  job?.status === "completed" ||
  job?.status === "failed" ||
  job?.status === "cancelled"

const taskNeedsAttention = (job: AgentJob | undefined) =>
  !!job?.errorMessage || job?.status === "failed" || job?.status === "cancelled"

const statusRank = (job: AgentJob) => {
  switch (job.status) {
    case "running":
      return 0
    case "pending":
      return 1
    case "awaiting_approval":
      return 2
    case "completed":
      return 3
    case "failed":
      return 4
    case "cancelled":
      return 5
  }
}

const sortedJobs = (jobs: readonly AgentJob[]) =>
  jobs.slice().sort((a, b) => {
    const rankDiff = statusRank(a) - statusRank(b)
    if (rankDiff !== 0) return rankDiff
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
  })

const formatCost = (millicents: number): string => {
  if (!Number.isFinite(millicents) || millicents <= 0) return "$0.00"
  return `$${(millicents / 100_000).toFixed(4)}`
}

const formatRuntime = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0s"
  if (seconds < 60) return `${Math.round(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  const remainder = Math.round(seconds % 60)
  return remainder > 0 ? `${minutes}m ${remainder}s` : `${minutes}m`
}

const formatTimeAgo = (date: string): string => {
  const diff = Date.now() - Date.parse(date)
  if (!Number.isFinite(diff)) return ""
  const minutes = Math.max(0, Math.floor(diff / 60_000))
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

const taskTitle = (job: AgentJob) =>
  job.title?.trim() || job.prompt.split("\n")[0]?.trim().slice(0, 60) || "Task"

const isLiveJob = (job: AgentJob | undefined) => job?.status === "running"

const agentIsReady = (job: AgentJob | undefined) =>
  isLiveJob(job) && !!job?.firstEventAt

const TASK_ARCHIVE_STORAGE_PREFIX = "ditto:code-workspace:archived-job-ids"

const archiveStorageKey = (userId: string) =>
  `${TASK_ARCHIVE_STORAGE_PREFIX}:${userId}`

const readArchivedTaskIds = (userId: string | undefined): string[] => {
  if (!userId || typeof globalThis.localStorage === "undefined") return []
  try {
    const raw = globalThis.localStorage.getItem(archiveStorageKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((id): id is string => typeof id === "string")
  } catch {
    return []
  }
}

const writeArchivedTaskIds = (
  userId: string | undefined,
  taskIds: readonly string[]
) => {
  if (!userId || typeof globalThis.localStorage === "undefined") return
  try {
    globalThis.localStorage.setItem(
      archiveStorageKey(userId),
      JSON.stringify([...new Set(taskIds)].slice(0, 500))
    )
  } catch {
    // Archiving is a non-destructive UI preference. If storage is blocked, the
    // backend job and artifacts still remain available from the normal task API.
  }
}

const truncate = (value: string, max = 150) =>
  value.length <= max ? value : `${value.slice(0, max - 3)}...`

const repoUrlToHtmlUrl = (url: string | undefined | null): string | null => {
  if (!url) return null
  const match = url.match(/github\.com[/:]([^/\s]+)\/([^/\s.]+)(?:\.git)?/i)
  if (!match) return url.startsWith("http") ? url : null
  return `https://github.com/${match[1]}/${match[2]}`
}

const eventSummary = (payload: Record<string, unknown>) => {
  const path =
    typeof payload.path === "string"
      ? payload.path
      : typeof payload.filePath === "string"
        ? payload.filePath
        : typeof payload.file === "string"
          ? payload.file
          : ""
  const tool = typeof payload.tool === "string" ? payload.tool : ""
  const message = typeof payload.message === "string" ? payload.message : ""
  const content = typeof payload.content === "string" ? payload.content : ""
  if (tool && path) return `${tool} ${path}`
  if (path) return path
  if (message) return message
  if (content) return truncate(content, 90)
  return ""
}

const taskProgress = (job: AgentJob) => {
  switch (job.status) {
    case "pending":
      return 18
    case "awaiting_approval":
      return 36
    case "running":
      return job.firstEventAt ? 68 : 48
    case "completed":
      return 100
    case "failed":
    case "cancelled":
      return 100
  }
}

const taskLifecycleStages = (
  job: AgentJob,
  eventCount: number,
  fileCount: number
): TaskStage[] => {
  const terminal = isTerminalStatus(job)
  const failed = job.status === "failed" || job.status === "cancelled"
  const attention = taskNeedsAttention(job)
  const completedWithoutFiles = job.status === "completed" && fileCount === 0
  const hasRunnerSignal = !!job.firstEventAt || eventCount > 0 || terminal
  const hasReviewSignal = fileCount > 0 || !!job.output
  const reviewBlocked = attention || completedWithoutFiles

  return [
    {
      label: "Queued",
      detail: "Task accepted",
      status: "complete",
    },
    {
      label: "Boot",
      detail: hasRunnerSignal ? "Runner connected" : "Waiting for runner",
      status:
        failed && !hasRunnerSignal
          ? "failed"
          : hasRunnerSignal
            ? "complete"
            : "active",
    },
    {
      label: "Work",
      detail: eventCount > 0 ? `${eventCount} events` : "Agent activity",
      status:
        failed && !hasReviewSignal
          ? "failed"
          : hasReviewSignal
            ? "complete"
            : hasRunnerSignal && isRunnableStatus(job)
              ? "active"
              : "waiting",
    },
    {
      label: "Review",
      detail: fileCount > 0 ? `${fileCount} files` : "No review files",
      status: reviewBlocked
        ? "failed"
        : job.status === "completed"
          ? "complete"
          : fileCount > 0
            ? "active"
            : "waiting",
    },
    {
      label: failed ? "Stopped" : "Done",
      detail: attention
        ? "Needs attention"
        : job.status === "completed"
          ? "Completed"
          : failed
            ? job.status
            : "In progress",
      status: attention
        ? "failed"
        : job.status === "completed"
          ? "complete"
          : "waiting",
    },
  ]
}

export function CodeWorkspaceSurface(props: { embedded?: boolean }) {
  const { user } = useAuth()
  const { activeThreadId } = useThreads()
  const activeAgentId = () => activeThreadId() ?? "main"
  const { count: runningJobCount } = useRunningJobCount()
  const jobsQuery = useAgentJobsList()
  const { cancelJob } = useAgentJobActions()
  const artifactCount = useAgentArtifactCount(() => [activeAgentId()])
  const githubStatus = useGitHubStatus()
  const githubRepos = useGitHubRepos()
  const githubOAuth = useGitHubOAuth()
  const topSubjects = useTopSubjects(activeAgentId)
  const modal = useModal()
  const openNewAgent = modal.createOpenHandler(ModalId.newAgent)
  const [recentRepos, setRecentRepos] = createSignal<RecentRepo[]>([])
  const [selectedJobId, setSelectedJobId] = createSignal<string | undefined>()
  const [selectedPath, setSelectedPath] = createSignal<string | undefined>()
  const [activeDetailPanel, setActiveDetailPanel] =
    createSignal<DetailPanelId>("context")
  const [navigatorCollapsed, setNavigatorCollapsed] = createSignal(false)
  const [detailsCollapsed, setDetailsCollapsed] = createSignal(false)
  const [reviewFilesOpen, setReviewFilesOpen] = createSignal(false)
  const [taskListMode, setTaskListMode] = createSignal<TaskListMode>("active")
  const [archivedTaskIds, setArchivedTaskIds] = createSignal<string[]>([])
  const [askMode, setAskMode] = createSignal(false)
  const [liveMessage, setLiveMessage] = createSignal("")
  const [controlBusy, setControlBusy] = createSignal(false)
  const [messageSending, setMessageSending] = createSignal(false)
  const [pausedJobs, setPausedJobs] = createStore<Record<string, boolean>>({})
  const [expandedDirectories, setExpandedDirectories] = createStore<
    Record<string, boolean>
  >({})

  onMount(() => setRecentRepos(getRecentRepos()))

  createEffect(() => {
    setArchivedTaskIds(readArchivedTaskIds(user()?.uid))
  })

  const allJobs = createMemo(() =>
    jobsQuery.isPending ? [] : sortedJobs(jobsQuery.data?.jobs ?? [])
  )
  const archivedTaskIdSet = createMemo(() => new Set(archivedTaskIds()))
  const activeJobs = createMemo(() =>
    allJobs().filter((job) => !archivedTaskIdSet().has(job.id))
  )
  const archivedJobs = createMemo(() =>
    allJobs().filter((job) => archivedTaskIdSet().has(job.id))
  )
  const jobs = createMemo(() =>
    taskListMode() === "archived" ? archivedJobs() : activeJobs()
  )
  const selectedJob = createMemo(() => {
    const id = selectedJobId()
    return jobs().find((job) => job.id === id) ?? jobs()[0]
  })
  const eventsQuery = useAgentJobEvents(
    () => selectedJob()?.id,
    () => isRunnableStatus(selectedJob())
  )
  const events = createMemo(() =>
    eventsQuery.isLoading() ? [] : eventsQuery.events()
  )
  const fileChanges = createMemo(() =>
    selectedJob()
      ? extractCodeWorkspaceFileChanges({
          job: selectedJob(),
          events: events(),
        })
      : []
  )
  const treeNodes = createMemo(() => buildCodeWorkspaceTree(fileChanges()))
  const totalStat = createMemo(() =>
    summarizeCodeWorkspaceDiffStats(fileChanges())
  )
  const selectedChange = createMemo(() => {
    const path = selectedPath()
    return (
      fileChanges().find((change) => change.path === path) ?? fileChanges()[0]
    )
  })
  const repos = createMemo<GitHubRepo[]>(() =>
    githubRepos.isLoading ? [] : (githubRepos.data ?? [])
  )
  const fallbackRepoUrl = createMemo(
    () =>
      recentRepos()[0]?.url ?? repos()[0]?.htmlUrl ?? repos()[0]?.cloneUrl ?? ""
  )
  const selectedJobRepoUrl = createMemo(() => selectedJob()?.repoUrl ?? "")
  const repoUrl = createMemo(() =>
    selectedJob() ? selectedJobRepoUrl() : fallbackRepoUrl()
  )
  const newTaskRepoUrl = createMemo(
    () => selectedJobRepoUrl() || fallbackRepoUrl()
  )
  const repoLabel = createMemo(() =>
    repoUrl() ? deriveRepoFullName(repoUrl()) : "No repository selected"
  )
  const matchingRepo = createMemo(() => {
    const label = repoLabel()
    return repos().find((repo) => repo.fullName === label)
  })
  const githubConnected = createMemo(
    () => !githubStatus.isLoading && !!githubStatus.data?.connected
  )
  const memoryContextSubjects = createMemo(() => {
    const subjects = topSubjects.topSubjects()
    return subjects.slice(0, 6)
  })
  const openMemoryContextSubject = (subject: Subject) => {
    requestSubjectView({
      id: subject.id,
      name: subject.subjectText,
      description: subject.description,
      pairCount: subject.pairCount,
    })
  }
  const planSteps = createMemo<PlanStep[]>(() => {
    const job = selectedJob()
    return [
      {
        status: job ? "completed" : "queued",
        label: job
          ? "Selected a real Ditto Code task."
          : "Start or select a Ditto Code task.",
      },
      {
        status: selectedJobRepoUrl() ? "completed" : "queued",
        label: selectedJobRepoUrl()
          ? `Targeting ${repoLabel()}.`
          : "Attach a repository in New Agent Task.",
      },
      {
        status: isRunnableStatus(job)
          ? "inProgress"
          : isTerminalStatus(job)
            ? "completed"
            : "queued",
        label: job
          ? "Tracking the code harness lifecycle."
          : "Dispatch a task to start lifecycle tracking.",
      },
      {
        status:
          fileChanges().length > 0
            ? "completed"
            : isRunnableStatus(job)
              ? "inProgress"
              : "queued",
        label:
          fileChanges().length > 0
            ? "Streaming touched files into the review tree."
            : "Touched files appear from agent events and output.",
      },
    ]
  })

  createEffect(() => {
    const list = jobs()
    const current = selectedJobId()
    if (current && list.some((job) => job.id === current)) return
    setSelectedJobId(list[0]?.id)
  })

  createEffect(() => {
    const current = selectedPath()
    const changes = fileChanges()
    if (current && changes.some((change) => change.path === current)) return
    setSelectedPath(changes[0]?.path)
  })

  createEffect(() => {
    selectedJobId()
    setAskMode(false)
    setLiveMessage("")
  })

  const openAgentTaskModal = () => {
    const defaultRepoUrl = newTaskRepoUrl()
    setNewAgentTaskDefaults(
      defaultRepoUrl ? { repoUrl: defaultRepoUrl } : undefined
    )
    track("code-workspace", { action: "new_agent_task" })
    openNewAgent()
  }
  const toggleDirectory = (path: string) => {
    setExpandedDirectories(path, !(expandedDirectories[path] ?? true))
  }
  const openRepo = () => {
    const url = repoUrlToHtmlUrl(repoUrl())
    if (!url) return
    window.open(url, "_blank", "noopener,noreferrer")
  }
  const stopSelectedJob = async () => {
    const job = selectedJob()
    if (!job || !isRunnableStatus(job)) return
    await cancelJob(job.id)
    void jobsQuery.refetch()
  }
  const archiveTask = (job: AgentJob) => {
    if (!isTerminalStatus(job)) {
      toast.error("Wait for the task to finish before archiving it")
      return
    }
    const uid = user()?.uid
    const next = [...new Set([...archivedTaskIds(), job.id])]
    setArchivedTaskIds(next)
    writeArchivedTaskIds(uid, next)
    if (selectedJobId() === job.id) setSelectedJobId(undefined)
    track("code-workspace", { action: "archive_task" })
    toast.success("Task archived")
  }
  const restoreTask = (job: AgentJob) => {
    const uid = user()?.uid
    const next = archivedTaskIds().filter((id) => id !== job.id)
    setArchivedTaskIds(next)
    writeArchivedTaskIds(uid, next)
    setSelectedJobId(job.id)
    setTaskListMode("active")
    track("code-workspace", { action: "restore_task" })
    toast.success("Task restored")
  }
  const pauseSelectedJob = async () => {
    const job = selectedJob()
    if (!job || !isLiveJob(job) || controlBusy()) return
    const uid = user()?.uid
    if (!uid) return
    const nextPaused = !(pausedJobs[job.id] ?? false)
    setControlBusy(true)
    try {
      if (nextPaused) await pauseAgentJob(uid, job.id)
      else await resumeAgentJob(uid, job.id)
      setPausedJobs(job.id, nextPaused)
      void jobsQuery.refetch()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to update task"
      )
    } finally {
      setControlBusy(false)
    }
  }
  const sendMessageToSelectedJob = async () => {
    const job = selectedJob()
    const text = liveMessage().trim()
    if (!job || !text || !agentIsReady(job) || messageSending()) return
    const uid = user()?.uid
    if (!uid) return
    setMessageSending(true)
    try {
      await sendAgentJobMessage(uid, job.id, text, askMode() ? "ask" : "steer")
      setLiveMessage("")
      setActiveDetailPanel("activity")
      toast.success(askMode() ? "Question sent" : "Guidance sent")
      queryClient.invalidateQueries({
        queryKey: ["agent-job-events", job.id],
      })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to message task"
      )
    } finally {
      setMessageSending(false)
    }
  }

  return (
    <section
      class="main-surface-shell"
      aria-label="Code Workspace"
      data-main-surface="code"
      data-embedded-surface={props.embedded ? "true" : undefined}
    >
      <Show when={!props.embedded}>
        <div class="main-surface-header">
          <div class="main-surface-title flex items-center gap-2.5 min-w-0">
            <Code2 class="h-4 w-4 shrink-0 text-primary" />
            <h1 class="truncate font-serif text-lg font-bold leading-tight text-foreground">
              Code Workspace
            </h1>
          </div>
          <div class="ml-auto hidden items-center gap-2 md:flex">
            <button
              type="button"
              onClick={openAgentTaskModal}
              class="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-primary/35"
            >
              <Play class="h-3.5 w-3.5" />
              New Agent Task
            </button>
          </div>
        </div>
      </Show>

      <div
        class={cn(
          "main-surface-body",
          props.embedded ? "code-workspace-embedded-body" : "overflow-y-auto"
        )}
      >
        <div
          class={cn(
            "mx-auto grid w-full max-w-7xl gap-4 p-4 lg:p-6",
            props.embedded && "code-workspace-embedded-grid",
            !props.embedded &&
              !navigatorCollapsed() &&
              !detailsCollapsed() &&
              "lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)_minmax(240px,300px)]",
            !props.embedded &&
              navigatorCollapsed() &&
              !detailsCollapsed() &&
              "lg:grid-cols-[3rem_minmax(0,1fr)_minmax(240px,300px)]",
            !props.embedded &&
              !navigatorCollapsed() &&
              detailsCollapsed() &&
              "lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)_3rem]",
            !props.embedded &&
              navigatorCollapsed() &&
              detailsCollapsed() &&
              "lg:grid-cols-[3rem_minmax(0,1fr)_3rem]",
            navigatorCollapsed() && "code-workspace-navigator-collapsed",
            detailsCollapsed() && "code-workspace-details-collapsed"
          )}
        >
          <aside
            class={cn(
              "min-h-0",
              props.embedded
                ? "code-workspace-embedded-pane code-workspace-embedded-pane-left"
                : "space-y-4"
            )}
          >
            <Show
              when={!navigatorCollapsed()}
              fallback={
                <section class="code-workspace-navigator-rail flex h-full flex-col items-center gap-1.5 rounded-lg border border-border bg-card/50 p-1.5">
                  <RailButton
                    icon={ChevronRight}
                    label="Expand navigator"
                    onClick={() => setNavigatorCollapsed(false)}
                  />
                  <RailButton
                    icon={History}
                    label={`${activeJobs().length} tasks`}
                    onClick={() => setNavigatorCollapsed(false)}
                  />
                </section>
              }
            >
              <>
                <section class="code-workspace-repo-panel rounded-lg border border-border bg-card/50">
                  <div class="flex min-h-16 items-center border-b border-border px-3 py-2">
                    <div class="flex min-w-0 flex-1 items-start gap-2">
                      <button
                        type="button"
                        class="mt-1 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                        aria-label="Collapse navigator"
                        onClick={() => setNavigatorCollapsed(true)}
                      >
                        <ChevronRight class="h-3.5 w-3.5 rotate-180" />
                      </button>
                      <GitBranch class="mt-1 h-4 w-4 shrink-0 text-primary" />
                      <div class="min-w-0 flex-1">
                        <div class="truncate text-sm font-semibold text-foreground">
                          {repoLabel()}
                        </div>
                        <div class="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5">
                          <span class="min-w-0 truncate text-[11px] text-muted-foreground">
                            {matchingRepo()?.defaultBranch
                              ? `default ${matchingRepo()?.defaultBranch}`
                              : "Ditto Code task context"}
                          </span>
                          <Show when={selectedJob()}>
                            {(job) => <TaskHealthBadge job={job()} />}
                          </Show>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div class="grid grid-cols-4 border-b border-border">
                    <Metric label="Tasks" value={activeJobs().length} />
                    <Metric label="Live" value={runningJobCount()} />
                    <Metric label="Files" value={fileChanges().length} />
                    <Metric label="Docs" value={artifactCount.data ?? 0} />
                  </div>

                  <div class="code-workspace-runs-panel-body space-y-3 p-3">
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        <History class="h-3.5 w-3.5" />
                        Tasks
                      </div>
                      <div class="flex items-center gap-1.5">
                        <Show when={props.embedded}>
                          <button
                            type="button"
                            onClick={openAgentTaskModal}
                            title="Dispatch Ditto Code against a repo using the existing task flow."
                            aria-label="New Agent Task: Dispatch Ditto Code against a repo using the existing task flow."
                            class="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
                          >
                            <Play class="h-3.5 w-3.5 text-primary" />
                            <span>New Task</span>
                          </button>
                        </Show>
                        <button
                          type="button"
                          onClick={() => void jobsQuery.refetch()}
                          class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          aria-label="Refresh code tasks"
                        >
                          <RefreshCw class="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <TaskArchiveTabs
                      mode={taskListMode()}
                      activeCount={activeJobs().length}
                      archivedCount={archivedJobs().length}
                      onChange={setTaskListMode}
                    />

                    <Switch>
                      <Match when={jobsQuery.isPending}>
                        <div class="space-y-2">
                          <For each={[1, 2, 3]}>
                            {() => (
                              <div class="h-16 animate-pulse rounded-md bg-muted/45" />
                            )}
                          </For>
                        </div>
                      </Match>
                      <Match when={jobs().length === 0}>
                        <EmptyPanel
                          icon={
                            taskListMode() === "archived" ? Archive : Terminal
                          }
                          title={
                            taskListMode() === "archived"
                              ? "No archived tasks"
                              : activeJobs().length === 0 &&
                                  archivedJobs().length > 0
                                ? "No active tasks"
                                : "No Ditto Code tasks yet"
                          }
                          body={
                            taskListMode() === "archived"
                              ? "Archive completed, failed, or cancelled tasks to keep them out of the active navigator."
                              : archivedJobs().length > 0
                                ? "Archived tasks are still available from the Archived view."
                                : "Start an Agent Task and its repo, status, events, and touched files will collect here."
                          }
                        />
                      </Match>
                      <Match when={true}>
                        <div class="code-workspace-runs-list space-y-1.5">
                          <For each={jobs().slice(0, 8)}>
                            {(job) => (
                              <RunButton
                                job={job}
                                selected={selectedJob()?.id === job.id}
                                onSelect={() => setSelectedJobId(job.id)}
                                archived={taskListMode() === "archived"}
                                onArchive={() => archiveTask(job)}
                                onRestore={() => restoreTask(job)}
                                compact={props.embedded}
                              />
                            )}
                          </For>
                        </div>
                      </Match>
                    </Switch>
                  </div>
                </section>
              </>
            </Show>
          </aside>

          <main
            class={cn(
              "min-w-0",
              props.embedded
                ? "code-workspace-embedded-pane code-workspace-embedded-pane-main"
                : "space-y-4"
            )}
          >
            <Show
              when={selectedJob()}
              fallback={
                <CodeWorkspaceLaunchState
                  isLoading={jobsQuery.isPending}
                  repoLabel={repoLabel()}
                  onNewTask={openAgentTaskModal}
                />
              }
            >
              {(job) => (
                <>
                  <section class="code-workspace-review-panel rounded-lg border border-border bg-card/50">
                    <div class="code-workspace-review-header flex items-center justify-between gap-3 border-b border-border px-4 py-3">
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          <PanelRight class="h-3.5 w-3.5" />
                          Review Focus
                        </div>
                        <div class="mt-1 flex min-w-0 items-center gap-2">
                          <h2 class="min-w-0 truncate text-sm font-semibold text-foreground">
                            <Show
                              when={selectedChange()}
                              fallback={taskTitle(job())}
                            >
                              {(change) => (
                                <span class="font-mono">{change().path}</span>
                              )}
                            </Show>
                          </h2>
                          <Show when={selectedChange()}>
                            {(change) => (
                              <DiffStatLabel
                                additions={change().additions ?? 0}
                                deletions={change().deletions ?? 0}
                                showParentheses
                              />
                            )}
                          </Show>
                        </div>
                      </div>
                      <div class="code-workspace-review-actions flex shrink-0 items-center gap-2">
                        <Show when={isRunnableStatus(job())}>
                          <TimeRemainingBadge
                            startISO={job().startedAt ?? job().createdAt}
                            timeoutSeconds={job().timeoutSeconds}
                          />
                        </Show>
                        <button
                          type="button"
                          class={cn(
                            "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
                            reviewFilesOpen()
                              ? "border-primary/35 bg-primary/10 text-primary"
                              : "border-border bg-background text-foreground hover:bg-muted"
                          )}
                          aria-expanded={reviewFilesOpen()}
                          aria-controls="code-workspace-review-files"
                          onClick={() => setReviewFilesOpen((open) => !open)}
                        >
                          <FileCode2 class="h-3.5 w-3.5 shrink-0" />
                          <span>{fileChanges().length} Files</span>
                          <Show when={fileChanges().length > 0}>
                            <DiffStatLabel
                              additions={totalStat().additions}
                              deletions={totalStat().deletions}
                              showParentheses
                            />
                          </Show>
                          <ChevronRight
                            class={cn(
                              "h-3.5 w-3.5 shrink-0 transition-transform",
                              reviewFilesOpen() && "rotate-90"
                            )}
                          />
                        </button>
                      </div>
                    </div>
                    <TaskLifecycleStrip
                      job={job()}
                      eventCount={events().length}
                      fileCount={fileChanges().length}
                    />
                    <div class="code-workspace-review-body">
                      <div class="code-workspace-review-summary">
                        <div class="code-workspace-review-target-card min-w-0">
                          <div class="code-workspace-review-target-topline">
                            <div class="min-w-0">
                              <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                Active Review Target
                              </div>
                              <div class="mt-1 truncate font-mono text-base font-semibold text-foreground">
                                <Show
                                  when={selectedChange()}
                                  fallback={repoLabel()}
                                >
                                  {(change) => change().path}
                                </Show>
                              </div>
                            </div>
                            <Show when={selectedChange()}>
                              {(change) => (
                                <DiffStatLabel
                                  additions={change().additions ?? 0}
                                  deletions={change().deletions ?? 0}
                                  showParentheses
                                />
                              )}
                            </Show>
                          </div>

                          <p class="mt-3 max-w-4xl text-sm leading-relaxed text-foreground">
                            {job().prompt}
                          </p>

                          <TaskDiagnosticNotice
                            job={job()}
                            fileCount={fileChanges().length}
                            eventCount={events().length}
                          />
                        </div>

                        <div
                          class="code-workspace-review-meta-row"
                          aria-label="Task review summary"
                        >
                          <div class="code-workspace-review-meta-item">
                            <FileCode2 class="h-3.5 w-3.5 text-primary" />
                            <span>Files</span>
                            <strong>{fileChanges().length}</strong>
                            <Show when={fileChanges().length > 0}>
                              <DiffStatLabel
                                additions={totalStat().additions}
                                deletions={totalStat().deletions}
                                showParentheses
                              />
                            </Show>
                          </div>
                          <div class="code-workspace-review-meta-item">
                            <History class="h-3.5 w-3.5 text-primary" />
                            <span>Events</span>
                            <strong>{events().length}</strong>
                          </div>
                          <div class="code-workspace-review-meta-item">
                            <Timer class="h-3.5 w-3.5 text-primary" />
                            <span>Runtime</span>
                            <strong>
                              {formatRuntime(job().runtimeSeconds)}
                            </strong>
                          </div>
                          <div class="code-workspace-review-meta-item">
                            <Circle class="h-3.5 w-3.5 text-primary" />
                            <span>Status</span>
                            <TaskHealthBadge job={job()} />
                          </div>
                        </div>
                      </div>
                    </div>
                    <Show when={reviewFilesOpen()}>
                      <div
                        id="code-workspace-review-files"
                        class="code-workspace-review-files border-t border-border"
                      >
                        <Show
                          when={treeNodes().length > 0}
                          fallback={
                            <EmptyPanel
                              icon={FileCode2}
                              title="No file paths yet"
                              body="Ditto will populate this from write/read events and output summaries."
                            />
                          }
                        >
                          <div class="space-y-0.5">
                            <For each={treeNodes()}>
                              {(node) => (
                                <TreeNode
                                  node={node}
                                  depth={0}
                                  selectedPath={selectedPath()}
                                  expandedDirectories={expandedDirectories}
                                  onToggleDirectory={toggleDirectory}
                                  onSelectFile={(path) => {
                                    setSelectedPath(path)
                                    setReviewFilesOpen(false)
                                  }}
                                />
                              )}
                            </For>
                          </div>
                        </Show>
                      </div>
                    </Show>
                  </section>

                  <section class="code-workspace-output-panel rounded-lg border border-border bg-card/50">
                    <div class="flex items-center gap-2 border-b border-border px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <Terminal class="h-3.5 w-3.5" />
                      Agent Output
                    </div>
                    <div class="code-workspace-output-body p-4">
                      <div
                        class={cn(
                          props.embedded
                            ? "code-workspace-output-content"
                            : "space-y-4"
                        )}
                      >
                        <Show when={!props.embedded}>
                          <div class="code-workspace-output-brief rounded-md border border-border bg-background p-3">
                            <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Task
                            </div>
                            <div class="mt-1 flex min-w-0 items-center gap-2">
                              <span class="truncate text-sm font-semibold text-foreground">
                                {taskTitle(job())}
                              </span>
                              <Show when={isRunnableStatus(job())}>
                                <TimeRemainingBadge
                                  startISO={job().startedAt ?? job().createdAt}
                                  timeoutSeconds={job().timeoutSeconds}
                                />
                              </Show>
                            </div>
                            <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
                              {job().prompt}
                            </p>
                          </div>
                        </Show>

                        <Show when={isLiveJob(job())}>
                          <div class="rounded-md border border-border bg-background p-3">
                            <div class="mb-2 flex items-center justify-between gap-2">
                              <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                Live controls
                              </div>
                              <button
                                type="button"
                                onClick={pauseSelectedJob}
                                disabled={controlBusy()}
                                class="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border bg-muted/25 px-2 text-[11px] font-semibold text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35 disabled:opacity-50"
                              >
                                <Show
                                  when={pausedJobs[job().id]}
                                  fallback={<Pause class="h-3.5 w-3.5" />}
                                >
                                  <Play class="h-3.5 w-3.5" />
                                </Show>
                                {pausedJobs[job().id] ? "Resume" : "Pause"}
                              </button>
                            </div>
                            <div class="flex min-w-0 items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setAskMode((value) => !value)}
                                class={cn(
                                  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
                                  askMode()
                                    ? "border-primary/35 bg-primary/10 text-primary"
                                    : "border-border bg-muted/25 text-muted-foreground hover:bg-muted hover:text-foreground"
                                )}
                                title={
                                  askMode()
                                    ? "Ask without redirecting the task"
                                    : "Steer the task direction"
                                }
                              >
                                <Show
                                  when={askMode()}
                                  fallback={<Compass class="h-3.5 w-3.5" />}
                                >
                                  <HelpCircle class="h-3.5 w-3.5" />
                                </Show>
                                {askMode() ? "Ask" : "Steer"}
                              </button>
                              <input
                                type="text"
                                value={liveMessage()}
                                disabled={!agentIsReady(job())}
                                onInput={(event) =>
                                  setLiveMessage(event.currentTarget.value)
                                }
                                onKeyDown={(event) => {
                                  if (event.key === "Enter") {
                                    void sendMessageToSelectedJob()
                                  }
                                }}
                                placeholder={
                                  !agentIsReady(job())
                                    ? "Agent is starting up..."
                                    : askMode()
                                      ? "Ask the agent a question..."
                                      : "Message the agent to steer it..."
                                }
                                class="h-9 min-w-0 flex-1 rounded-md border border-border bg-card px-3 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary/35 disabled:cursor-not-allowed disabled:opacity-60"
                              />
                              <button
                                type="button"
                                onClick={() => void sendMessageToSelectedJob()}
                                disabled={
                                  !agentIsReady(job()) ||
                                  messageSending() ||
                                  !liveMessage().trim()
                                }
                                class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-primary/35 disabled:opacity-40"
                                title={
                                  agentIsReady(job())
                                    ? "Send"
                                    : "Agent is still starting up"
                                }
                              >
                                <Send class="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        </Show>

                        <JobQAPanel events={events()} />

                        <Show when={job().output}>
                          <div class="code-workspace-output-block rounded-md border border-border bg-background p-3">
                            <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              Output
                            </div>
                            <p
                              class={cn(
                                "mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground",
                                props.embedded && "line-clamp-3"
                              )}
                            >
                              {job().output}
                            </p>
                          </div>
                        </Show>

                        <Show when={job().errorMessage && !props.embedded}>
                          <div class="code-workspace-output-block code-workspace-output-error rounded-md border border-destructive/30 bg-destructive/10 p-3">
                            <div class="text-[10px] font-semibold uppercase tracking-wide text-destructive">
                              Error
                            </div>
                            <p class="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-destructive">
                              {job().errorMessage}
                            </p>
                          </div>
                        </Show>

                        <Show
                          when={
                            !job().output &&
                            (!job().errorMessage || props.embedded) &&
                            !isLiveJob(job())
                          }
                        >
                          <div class="code-workspace-output-empty">
                            No agent text output was recorded for this task.
                          </div>
                        </Show>

                        <Show when={!props.embedded}>
                          <div class="code-workspace-output-meta">
                            <StatCard
                              icon={Timer}
                              label="Runtime"
                              value={formatRuntime(job().runtimeSeconds)}
                            />
                            <StatCard
                              icon={Boxes}
                              label="Tokens"
                              value={job().totalTokens.toLocaleString()}
                            />
                            <StatCard
                              icon={Archive}
                              label="Cost"
                              value={formatCost(job().estimatedCostMillicents)}
                            />
                          </div>
                        </Show>
                      </div>
                    </div>
                  </section>
                </>
              )}
            </Show>
          </main>

          <aside
            class={cn(
              "min-h-0",
              props.embedded
                ? "code-workspace-embedded-pane code-workspace-embedded-pane-right"
                : "space-y-4"
            )}
          >
            <Show
              when={!detailsCollapsed()}
              fallback={
                <section class="code-workspace-details-rail flex h-full flex-col items-center gap-1.5 rounded-lg border border-border bg-card/50 p-1.5">
                  <RailButton
                    icon={ChevronRight}
                    label="Expand details"
                    onClick={() => setDetailsCollapsed(false)}
                  />
                  <RailButton
                    icon={Network}
                    label="Context"
                    selected={activeDetailPanel() === "context"}
                    onClick={() => {
                      setActiveDetailPanel("context")
                      setDetailsCollapsed(false)
                    }}
                  />
                  <RailButton
                    icon={Github}
                    label="Repository"
                    selected={activeDetailPanel() === "repository"}
                    onClick={() => {
                      setActiveDetailPanel("repository")
                      setDetailsCollapsed(false)
                    }}
                  />
                  <RailButton
                    icon={Terminal}
                    label="Activity"
                    selected={activeDetailPanel() === "activity"}
                    onClick={() => {
                      setActiveDetailPanel("activity")
                      setDetailsCollapsed(false)
                    }}
                  />
                </section>
              }
            >
              <section class="code-workspace-details-panel rounded-lg border border-border bg-card/50">
                <div class="border-b border-border px-3 py-3">
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex min-w-0 items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <button
                        type="button"
                        class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                        aria-label="Collapse details"
                        onClick={() => setDetailsCollapsed(true)}
                      >
                        <ChevronRight class="h-3.5 w-3.5" />
                      </button>
                      <PanelRight class="h-3.5 w-3.5 shrink-0 text-primary" />
                      Details
                    </div>
                    <Show when={runningJobCount() > 0}>
                      <span class="rounded-md bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary">
                        {runningJobCount()} live
                      </span>
                    </Show>
                  </div>
                  <div class="mt-3 grid grid-cols-3 gap-1.5">
                    <DetailTab
                      icon={Network}
                      label="Context"
                      selected={activeDetailPanel() === "context"}
                      onClick={() => setActiveDetailPanel("context")}
                    />
                    <DetailTab
                      icon={Github}
                      label="Repo"
                      selected={activeDetailPanel() === "repository"}
                      onClick={() => setActiveDetailPanel("repository")}
                    />
                    <DetailTab
                      icon={ListChecks}
                      label="Activity"
                      selected={activeDetailPanel() === "activity"}
                      onClick={() => setActiveDetailPanel("activity")}
                    />
                  </div>
                </div>

                <div class="code-workspace-details-body">
                  <Switch>
                    <Match when={activeDetailPanel() === "context"}>
                      <MemoryContextPanel
                        subjects={memoryContextSubjects()}
                        isLoading={topSubjects.isPending()}
                        totalCount={topSubjects.totalCount()}
                        hasSelectedTask={!!selectedJob()}
                        onSelectSubject={openMemoryContextSubject}
                      />
                    </Match>
                    <Match when={activeDetailPanel() === "repository"}>
                      <RepositoryDetailPanel
                        connected={githubConnected()}
                        statusLabel={
                          githubStatus.isLoading
                            ? "Checking"
                            : githubConnected()
                              ? (githubStatus.data?.connection?.githubLogin ??
                                "Connected")
                              : "Not connected"
                        }
                        repoLabel={repoLabel()}
                        language={matchingRepo()?.language}
                        recentRepos={recentRepos()
                          .slice(0, props.embedded ? 3 : recentRepos().length)
                          .map((repo) => ({
                            label: repo.fullName,
                            url: repo.url,
                            meta: repo.private ? "Private" : "Recent",
                          }))}
                        githubRepos={repos()
                          .slice(0, props.embedded ? 3 : 5)
                          .map((repo) => ({
                            label: repo.fullName,
                            url: repo.htmlUrl,
                            meta: repo.language || repo.defaultBranch,
                          }))}
                        onConnect={() => void githubOAuth.connect()}
                        onOpenRepo={openRepo}
                        canOpenRepo={!!repoUrlToHtmlUrl(repoUrl())}
                      />
                    </Match>
                    <Match when={activeDetailPanel() === "activity"}>
                      <ActivityDetailPanel
                        events={events()}
                        steps={planSteps()}
                        canStop={isRunnableStatus(selectedJob())}
                        onStop={() => void stopSelectedJob()}
                      />
                    </Match>
                  </Switch>
                </div>
              </section>
            </Show>
          </aside>
        </div>
      </div>
    </section>
  )
}

function MemoryContextPanel(props: {
  subjects: Subject[]
  isLoading: boolean
  totalCount: number
  hasSelectedTask: boolean
  onSelectSubject: (subject: Subject) => void
}) {
  const visibleSubjects = createMemo(() =>
    props.subjects.slice(0, props.hasSelectedTask ? 6 : 3)
  )
  const totalPairs = createMemo(() =>
    props.subjects.reduce(
      (count, subject) => count + (subject.pairCount ?? 0),
      0
    )
  )
  const maxPairCount = createMemo(() =>
    Math.max(1, ...visibleSubjects().map((subject) => subject.pairCount ?? 0))
  )

  return (
    <div
      class={cn(
        "space-y-3 p-4",
        !props.hasSelectedTask && "code-workspace-details-quiet"
      )}
    >
      <div class="rounded-md border border-border bg-background">
        <div class="flex items-start gap-2 px-3 py-2.5">
          <ShieldCheck class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          <div class="min-w-0">
            <div class="text-xs font-semibold text-foreground">
              {props.hasSelectedTask
                ? "Private memory context"
                : "Workspace memory context"}
            </div>
            <div class="mt-0.5 text-[11px] leading-snug text-muted-foreground">
              {props.hasSelectedTask
                ? "Real memory subjects from this authenticated workspace."
                : "Memory is ready for the next task review."}
            </div>
          </div>
        </div>
        <div class="grid grid-cols-2 divide-x divide-border border-t border-border">
          <ContextMetric label="Subjects" value={props.totalCount} />
          <ContextMetric label="Records" value={totalPairs()} />
        </div>
      </div>

      <div class="rounded-md border border-border bg-background">
        <div class="flex items-center justify-between border-b border-border px-3 py-2">
          <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {props.hasSelectedTask ? "Memory subjects" : "Recent subjects"}
          </div>
          <Show when={props.isLoading}>
            <Loader2 class="h-3.5 w-3.5 animate-spin text-muted-foreground" />
          </Show>
        </div>
        <div class="space-y-2 px-3 py-2.5">
          <Show
            when={visibleSubjects().length > 0}
            fallback={
              <div class="rounded-md bg-muted/45 px-2.5 py-2 text-[11px] leading-snug text-muted-foreground">
                No memory subjects are available yet.
              </div>
            }
          >
            <For each={visibleSubjects()}>
              {(subject) => (
                <button
                  type="button"
                  class="group w-full rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
                  onClick={() => props.onSelectSubject(subject)}
                >
                  <div class="flex min-w-0 items-center justify-between gap-2">
                    <span class="truncate text-xs font-medium text-foreground">
                      {subject.subjectText}
                    </span>
                    <span class="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {subject.pairCount ?? 0}
                    </span>
                  </div>
                  <Show when={subject.description}>
                    <div class="mt-0.5 truncate text-[10px] text-muted-foreground">
                      {subject.description}
                    </div>
                  </Show>
                  <div class="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      class="h-full rounded-full bg-primary/60"
                      style={{
                        width: `${Math.max(
                          10,
                          ((subject.pairCount ?? 0) / maxPairCount()) * 100
                        )}%`,
                      }}
                    />
                  </div>
                </button>
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  )
}

function ContextMetric(props: { label: string; value: string | number }) {
  return (
    <div class="px-2.5 py-2">
      <div class="truncate text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {props.label}
      </div>
      <div class="mt-0.5 truncate text-xs font-semibold tabular-nums text-foreground">
        {props.value}
      </div>
    </div>
  )
}

function TaskDiagnosticNotice(props: {
  job: AgentJob
  fileCount: number
  eventCount: number
}) {
  const failed = () =>
    props.job.status === "failed" || props.job.status === "cancelled"
  const completedWithoutFiles = () =>
    props.job.status === "completed" && props.fileCount === 0
  const shouldShow = () =>
    failed() || !!props.job.errorMessage || completedWithoutFiles()
  const title = () => {
    if (props.job.errorMessage) return "Task needs attention"
    if (failed()) return "Task stopped before review files landed"
    return "No files were attached to this task"
  }
  const body = () => {
    if (props.job.errorMessage) return props.job.errorMessage
    if (failed()) {
      return props.eventCount > 0
        ? "The runner reported activity, but the task ended before a reviewable file set was available."
        : "The runner did not send enough activity to build a review target."
    }
    return "Ditto completed the task without detecting generated or edited files. Check Activity for raw events, or start a new task with a repository attached."
  }

  return (
    <Show when={shouldShow()}>
      <div
        class={cn(
          "code-workspace-review-notice",
          failed() || props.job.errorMessage
            ? "code-workspace-review-notice-error"
            : "code-workspace-review-notice-quiet"
        )}
      >
        <Terminal class="h-3.5 w-3.5 shrink-0" />
        <div class="min-w-0">
          <div class="text-xs font-semibold">{title()}</div>
          <p class="mt-0.5 line-clamp-3 text-xs leading-relaxed">{body()}</p>
        </div>
      </div>
    </Show>
  )
}

function TaskHealthBadge(props: { job: AgentJob }) {
  return (
    <Show
      when={taskNeedsAttention(props.job)}
      fallback={<StatusBadge status={props.job.status} />}
    >
      <span
        class="inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full border border-destructive/30 bg-destructive/10 px-2 text-[11px] font-semibold text-destructive"
        title={
          props.job.errorMessage ||
          (props.job.status === "cancelled"
            ? "Task was cancelled"
            : "Task failed")
        }
      >
        <Circle class="h-2 w-2 fill-current" />
        Attention
      </span>
    </Show>
  )
}

function RepositoryDetailPanel(props: {
  connected: boolean
  statusLabel: string
  repoLabel: string
  language?: string
  recentRepos: { label: string; url: string; meta: string }[]
  githubRepos: { label: string; url: string; meta: string }[]
  onConnect: () => void
  onOpenRepo: () => void
  canOpenRepo: boolean
}) {
  return (
    <div class="code-workspace-repository-body space-y-3 p-4">
      <div class="rounded-md border border-border bg-background p-3">
        <div class="mb-2 flex items-center justify-between gap-3">
          <div class="flex min-w-0 items-center gap-2">
            <Github class="h-3.5 w-3.5 shrink-0 text-primary" />
            <span class="truncate text-xs font-semibold text-foreground">
              GitHub
            </span>
          </div>
          <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {props.statusLabel}
          </span>
        </div>
        <ContextRow label="Repository" value={props.repoLabel} />
        <Show when={props.language}>
          {(language) => <ContextRow label="Language" value={language()} />}
        </Show>
        <div class="mt-3 flex gap-2">
          <Show
            when={props.connected}
            fallback={
              <button
                type="button"
                onClick={props.onConnect}
                class="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
              >
                <Github class="h-3.5 w-3.5 text-primary" />
                Connect
              </button>
            }
          >
            <button
              type="button"
              onClick={props.onOpenRepo}
              disabled={!props.canOpenRepo}
              class="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35 disabled:opacity-50"
            >
              <ExternalLink class="h-3.5 w-3.5 text-primary" />
              Open Repo
            </button>
          </Show>
        </div>
      </div>

      <RepoList title="Recent" repos={props.recentRepos} />
      <RepoList title="GitHub" repos={props.githubRepos} />
    </div>
  )
}

function ActivityDetailPanel(props: {
  events: AgentJobEvent[]
  steps: PlanStep[]
  canStop: boolean
  onStop: () => void
}) {
  return (
    <div class="code-workspace-activity-body space-y-3 p-3">
      <Show when={props.canStop}>
        <button
          type="button"
          onClick={props.onStop}
          class="code-workspace-stop-task-button inline-flex h-8 items-center gap-1.5 rounded-md border border-destructive/35 bg-destructive/10 px-3 text-xs font-semibold text-destructive transition-colors hover:bg-destructive/15 focus:outline-none focus:ring-2 focus:ring-destructive/30"
        >
          <Pause class="h-3.5 w-3.5" />
          Stop task
        </button>
      </Show>

      <div class="rounded-md border border-border bg-background">
        <div class="flex items-center gap-2 border-b border-border px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          <Terminal class="h-3.5 w-3.5 text-primary" />
          Activity Timeline
        </div>
        <div class="space-y-1 p-2 font-mono text-[11px] text-muted-foreground">
          <Show
            when={props.events.length > 0}
            fallback={
              <div class="code-workspace-activity-checkpoints space-y-1">
                <For each={props.steps}>
                  {(step) => (
                    <div class="code-workspace-activity-checkpoint">
                      <PlanStatusIcon status={step.status} />
                      <span>{step.label}</span>
                    </div>
                  )}
                </For>
              </div>
            }
          >
            <For each={props.events.slice(-8)}>
              {(event) => {
                const summary = eventSummary(
                  event.payload as Record<string, unknown>
                )
                return (
                  <div class="code-workspace-activity-event">
                    <span class="text-primary">{event.eventType}</span>
                    <span class="text-muted-foreground">
                      {" "}
                      {summary || "recorded"}
                    </span>
                  </div>
                )
              }}
            </For>
          </Show>
        </div>
      </div>
    </div>
  )
}

function TaskLifecycleStrip(props: {
  job: AgentJob
  eventCount: number
  fileCount: number
}) {
  const stages = createMemo(() =>
    taskLifecycleStages(props.job, props.eventCount, props.fileCount)
  )

  return (
    <div
      class="code-workspace-lifecycle"
      aria-label={`Task lifecycle for ${taskTitle(props.job)}`}
    >
      <For each={stages()}>
        {(stage, index) => (
          <div
            class={cn(
              "code-workspace-lifecycle-step",
              `code-workspace-lifecycle-step-${stage.status}`
            )}
          >
            <span class="code-workspace-lifecycle-dot" aria-hidden="true">
              <Show
                when={stage.status === "complete"}
                fallback={
                  <Show
                    when={stage.status === "active"}
                    fallback={
                      <Show
                        when={stage.status === "failed"}
                        fallback={<Circle class="h-2 w-2" />}
                      >
                        <Circle class="h-2.5 w-2.5 fill-current" />
                      </Show>
                    }
                  >
                    <Loader2 class="h-3 w-3 animate-spin" />
                  </Show>
                }
              >
                <Check class="h-3 w-3" />
              </Show>
            </span>
            <span class="code-workspace-lifecycle-copy">
              <span>{stage.label}</span>
              <small>{stage.detail}</small>
            </span>
            <Show when={index() < stages().length - 1}>
              <span class="code-workspace-lifecycle-rail" aria-hidden="true" />
            </Show>
          </div>
        )}
      </For>
    </div>
  )
}

function TimeRemainingBadge(props: {
  startISO: string
  timeoutSeconds: number
}) {
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))
  const remaining = createMemo(() =>
    Math.max(
      0,
      props.timeoutSeconds -
        Math.floor((now() - new Date(props.startISO).getTime()) / 1000)
    )
  )
  const label = createMemo(() => {
    const seconds = remaining()
    const minutes = Math.floor(seconds / 60)
    const remainder = seconds % 60
    return `${minutes}:${String(remainder).padStart(2, "0")}`
  })

  return (
    <span
      class={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[10px] font-semibold tabular-nums",
        remaining() > 60 && "bg-muted text-muted-foreground"
      )}
      style={
        remaining() <= 60
          ? {
              "background-color":
                "color-mix(in oklch, var(--status-warning) 16%, transparent)",
              color: "var(--status-warning)",
            }
          : undefined
      }
      title="Time remaining"
    >
      <Timer class="h-3 w-3" />
      {label()} left
    </span>
  )
}

function Metric(props: { label: string; value: number }) {
  return (
    <div class="code-workspace-metric border-r border-border px-3 py-3 last:border-r-0">
      <div class="code-workspace-metric-value text-lg font-semibold tabular-nums text-foreground">
        {props.value}
      </div>
      <div class="code-workspace-metric-label text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {props.label}
      </div>
    </div>
  )
}

function DetailTab(props: {
  icon: LucideIcon
  label: string
  selected: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      class={cn(
        "flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-md border px-2 text-[11px] font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
        props.selected
          ? "border-primary/35 bg-primary/10 text-primary"
          : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
      aria-pressed={props.selected}
    >
      <props.icon class="h-3.5 w-3.5 shrink-0" />
      <span class="truncate">{props.label}</span>
    </button>
  )
}

function TaskArchiveTabs(props: {
  mode: TaskListMode
  activeCount: number
  archivedCount: number
  onChange: (mode: TaskListMode) => void
}) {
  const tabs = createMemo(() => [
    { mode: "active" as const, label: "Active", count: props.activeCount },
    {
      mode: "archived" as const,
      label: "Archived",
      count: props.archivedCount,
    },
  ])

  return (
    <div
      class="code-workspace-task-archive-tabs"
      role="tablist"
      aria-label="Task visibility"
    >
      <For each={tabs()}>
        {(tab) => (
          <button
            type="button"
            role="tab"
            aria-selected={props.mode === tab.mode}
            class={cn(
              "code-workspace-task-archive-tab",
              props.mode === tab.mode &&
                "code-workspace-task-archive-tab-active"
            )}
            onClick={() => props.onChange(tab.mode)}
          >
            <span>{tab.label}</span>
            <span class="code-workspace-task-archive-count">{tab.count}</span>
          </button>
        )}
      </For>
    </div>
  )
}

function DiffStatLabel(props: {
  additions: number
  deletions: number
  showParentheses?: boolean
}) {
  return (
    <span class="shrink-0 font-mono text-[11px] tabular-nums">
      <Show when={props.showParentheses}>
        <span class="text-muted-foreground/70">(</span>
      </Show>
      <span class="text-emerald-500">+{props.additions}</span>
      <span class="mx-0.5 text-muted-foreground/70">/</span>
      <span class="text-destructive">-{props.deletions}</span>
      <Show when={props.showParentheses}>
        <span class="text-muted-foreground/70">)</span>
      </Show>
    </span>
  )
}

function RunButton(props: {
  job: AgentJob
  selected: boolean
  onSelect: () => void
  archived: boolean
  onArchive: () => void
  onRestore: () => void
  compact?: boolean
}) {
  const progress = createMemo(() => taskProgress(props.job))
  const canArchive = createMemo(() => isTerminalStatus(props.job))
  const actionLabel = createMemo(() =>
    props.archived ? "Restore task" : "Archive task"
  )

  return (
    <div
      class={cn(
        "code-workspace-task-card relative w-full rounded-md border text-left transition-colors",
        props.selected
          ? "code-workspace-task-card-selected border-primary/35 bg-primary/10"
          : "border-border bg-background hover:bg-muted",
        (props.job.status === "failed" || props.job.status === "cancelled") &&
          "code-workspace-task-card-stopped"
      )}
    >
      <button
        type="button"
        onClick={props.onSelect}
        class={cn(
          "block w-full text-left focus:outline-none focus:ring-2 focus:ring-primary/35",
          props.compact ? "p-2" : "p-3",
          (props.archived || canArchive()) && "pr-9"
        )}
      >
        <div class="flex items-center justify-between gap-2">
          <TaskHealthBadge job={props.job} />
          <div class="flex shrink-0 items-center gap-1.5">
            <Show when={isRunnableStatus(props.job)}>
              <TimeRemainingBadge
                startISO={props.job.startedAt ?? props.job.createdAt}
                timeoutSeconds={props.job.timeoutSeconds}
              />
            </Show>
            <span class="text-[10px] text-muted-foreground">
              {formatTimeAgo(props.job.updatedAt)}
            </span>
          </div>
        </div>
        <div class="mt-2 h-1 overflow-hidden rounded-full bg-muted/45">
          <div
            class="code-workspace-task-card-meter h-full rounded-full"
            style={{ width: `${progress()}%` }}
          />
        </div>
        <p
          class={cn(
            "line-clamp-2 leading-snug text-foreground",
            props.compact ? "mt-1 text-[11px]" : "mt-2 text-xs"
          )}
        >
          {taskTitle(props.job)}
        </p>
        <div
          class={cn(
            "flex min-w-0 items-center justify-between gap-3 text-[10px] text-muted-foreground",
            props.compact ? "mt-1" : "mt-2"
          )}
        >
          <div class="min-w-0 truncate font-mono">
            <Show when={props.job.repoUrl} fallback="No repository">
              {(repoUrl) => deriveRepoFullName(repoUrl())}
            </Show>
          </div>
          <span class="shrink-0 tabular-nums">
            {formatRuntime(props.job.runtimeSeconds)}
          </span>
        </div>
      </button>
      <Show when={props.archived || canArchive()}>
        <button
          type="button"
          class="code-workspace-task-card-archive"
          aria-label={actionLabel()}
          title={actionLabel()}
          onClick={(event) => {
            event.stopPropagation()
            if (props.archived) props.onRestore()
            else props.onArchive()
          }}
        >
          <Show
            when={props.archived}
            fallback={<Archive class="h-3.5 w-3.5" />}
          >
            <RefreshCw class="h-3.5 w-3.5" />
          </Show>
        </button>
      </Show>
    </div>
  )
}

function TreeNode(props: {
  node: CodeWorkspaceTreeNode
  depth: number
  selectedPath?: string
  expandedDirectories: Record<string, boolean>
  onToggleDirectory: (path: string) => void
  onSelectFile: (path: string) => void
}) {
  const isExpanded = createMemo(() =>
    props.node.kind === "directory"
      ? (props.expandedDirectories[props.node.path] ?? true)
      : false
  )
  const paddingLeft = createMemo(() => `${8 + props.depth * 14}px`)

  return (
    <Switch>
      <Match when={props.node.kind === "directory"}>
        <div>
          <button
            type="button"
            class="group flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left transition-colors hover:bg-muted"
            style={{ "padding-left": paddingLeft() }}
            onClick={() => props.onToggleDirectory(props.node.path)}
          >
            <ChevronRight
              class={cn(
                "h-3.5 w-3.5 shrink-0 text-muted-foreground/70 transition-transform group-hover:text-foreground/80",
                isExpanded() && "rotate-90"
              )}
            />
            <Show
              when={isExpanded()}
              fallback={
                <FolderClosed class="h-3.5 w-3.5 shrink-0 text-muted-foreground/75" />
              }
            >
              <Folder class="h-3.5 w-3.5 shrink-0 text-muted-foreground/75" />
            </Show>
            <span class="truncate font-mono text-[11px] text-muted-foreground group-hover:text-foreground">
              {props.node.name}
            </span>
            <Show
              when={
                props.node.kind === "directory" &&
                (props.node.stat.additions > 0 || props.node.stat.deletions > 0)
              }
            >
              <span class="ml-auto">
                <DiffStatLabel
                  additions={
                    props.node.kind === "directory"
                      ? props.node.stat.additions
                      : 0
                  }
                  deletions={
                    props.node.kind === "directory"
                      ? props.node.stat.deletions
                      : 0
                  }
                />
              </span>
            </Show>
          </button>
          <Show when={isExpanded() && props.node.kind === "directory"}>
            <div class="space-y-0.5">
              <For
                each={
                  props.node.kind === "directory" ? props.node.children : []
                }
              >
                {(childNode) => (
                  <TreeNode
                    node={childNode}
                    depth={props.depth + 1}
                    selectedPath={props.selectedPath}
                    expandedDirectories={props.expandedDirectories}
                    onToggleDirectory={props.onToggleDirectory}
                    onSelectFile={props.onSelectFile}
                  />
                )}
              </For>
            </div>
          </Show>
        </div>
      </Match>

      <Match when={props.node.kind === "file"}>
        <button
          type="button"
          class={cn(
            "group flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left transition-colors hover:bg-muted",
            props.node.kind === "file" &&
              props.selectedPath === props.node.path &&
              "bg-primary/10 text-primary"
          )}
          style={{ "padding-left": paddingLeft() }}
          onClick={() => {
            if (props.node.kind === "file") props.onSelectFile(props.node.path)
          }}
        >
          <span aria-hidden="true" class="h-3.5 w-3.5 shrink-0" />
          <FileCode2 class="h-3.5 w-3.5 shrink-0 text-muted-foreground/75 group-hover:text-foreground/80" />
          <span class="truncate font-mono text-[11px] text-muted-foreground group-hover:text-foreground">
            {props.node.name}
          </span>
          <Show when={props.node.kind === "file" && props.node.stat}>
            {(stat) => (
              <span class="ml-auto">
                <DiffStatLabel
                  additions={stat().additions}
                  deletions={stat().deletions}
                />
              </span>
            )}
          </Show>
        </button>
      </Match>
    </Switch>
  )
}

function RailButton(props: {
  icon: LucideIcon
  label: string
  selected?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.selected}
      class={cn(
        "flex h-8 w-8 items-center justify-center rounded-md border transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
        props.selected
          ? "border-primary/35 bg-primary/10 text-primary"
          : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
      )}
    >
      <props.icon class="h-3.5 w-3.5" />
    </button>
  )
}

function PlanStatusIcon(props: { status: PlanStatus }) {
  return (
    <Switch>
      <Match when={props.status === "completed"}>
        <span class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Check class="h-3 w-3" />
        </span>
      </Match>
      <Match when={props.status === "inProgress"}>
        <span class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Loader2 class="h-3 w-3 animate-spin" />
        </span>
      </Match>
      <Match when={true}>
        <span class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-muted/30">
          <Circle class="h-2 w-2 fill-muted-foreground/40 text-muted-foreground/40" />
        </span>
      </Match>
    </Switch>
  )
}

function StatCard(props: { label: string; value: string; icon: LucideIcon }) {
  return (
    <div class="rounded-md border border-border bg-background px-3 py-2">
      <div class="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        <props.icon class="h-3.5 w-3.5 text-primary" />
        {props.label}
      </div>
      <div class="mt-1 text-sm font-semibold text-foreground">
        {props.value}
      </div>
    </div>
  )
}

function ContextRow(props: { label: string; value: string }) {
  return (
    <div class="flex items-start justify-between gap-4 text-sm">
      <span class="text-muted-foreground">{props.label}</span>
      <span class="min-w-0 truncate text-right font-medium text-foreground">
        {props.value}
      </span>
    </div>
  )
}

function RepoList(props: {
  title: string
  repos: { label: string; url: string; meta: string }[]
}) {
  return (
    <div class="space-y-1.5">
      <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {props.title}
      </div>
      <Show
        when={props.repos.length > 0}
        fallback={
          <div class="rounded-md bg-background px-2.5 py-2 text-xs text-muted-foreground">
            None yet
          </div>
        }
      >
        <For each={props.repos}>
          {(repo) => (
            <a
              href={repo.url}
              target="_blank"
              rel="noreferrer"
              class="flex min-w-0 items-center gap-2 rounded-md bg-background px-2.5 py-2 text-xs text-foreground transition-colors hover:bg-muted"
            >
              <Github class="h-3.5 w-3.5 shrink-0 text-primary" />
              <span class="min-w-0 flex-1 truncate">{repo.label}</span>
              <span class="shrink-0 text-[10px] text-muted-foreground">
                {repo.meta}
              </span>
            </a>
          )}
        </For>
      </Show>
    </div>
  )
}

function CodeWorkspaceLaunchState(props: {
  isLoading: boolean
  repoLabel: string
  onNewTask: () => void
}) {
  return (
    <section class="code-workspace-launch-panel rounded-lg border border-border bg-card/50">
      <div class="code-workspace-launch-content">
        <div class="code-workspace-launch-icon">
          <Terminal class="h-5 w-5" />
        </div>
        <div>
          <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Code workspace
          </div>
          <h2 class="mt-2 text-lg font-semibold leading-tight text-foreground">
            {props.isLoading ? "Checking code tasks" : "No task selected"}
          </h2>
          <p class="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
            {props.isLoading
              ? "Ditto is looking for active and recent Code tasks in this workspace."
              : "Start a task or pick one from the navigator. Review Focus, touched files, and agent output will appear here together."}
          </p>
        </div>
        <div class="code-workspace-launch-meta">
          <div>
            <span>Repository</span>
            <strong>{props.repoLabel}</strong>
          </div>
          <div>
            <span>Output</span>
            <strong>Appears after a task starts</strong>
          </div>
        </div>
        <button
          type="button"
          onClick={props.onNewTask}
          class="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-primary/35 bg-primary/15 px-3 text-sm font-semibold text-primary transition-colors hover:bg-primary/20 focus:outline-none focus:ring-2 focus:ring-primary/35"
        >
          <Play class="h-4 w-4" />
          New Task
        </button>
      </div>
    </section>
  )
}

function EmptyPanel(props: { icon: LucideIcon; title: string; body: string }) {
  return (
    <div class="code-workspace-empty-panel flex flex-col items-center justify-center rounded-md border border-border bg-background/70 px-4 py-8 text-center">
      <props.icon class="h-6 w-6 text-muted-foreground/60" />
      <div class="mt-3 text-sm font-semibold text-foreground">
        {props.title}
      </div>
      <p class="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
        {props.body}
      </p>
    </div>
  )
}

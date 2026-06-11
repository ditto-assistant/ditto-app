import {
  Archive,
  Boxes,
  Check,
  ChevronRight,
  Circle,
  Code2,
  ExternalLink,
  FileCode2,
  Folder,
  FolderClosed,
  GitBranch,
  Github,
  History,
  Link2,
  ListChecks,
  Loader2,
  LucideIcon,
  Network,
  PanelRight,
  Play,
  RefreshCw,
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
  onMount,
  Show,
  Switch,
} from "solid-js"
import { createStore } from "solid-js/store"

import type { AgentJob } from "@/api/agentJobs"
import type { GitHubRepo } from "@/api/github"
import { AgentJobsList } from "@/components/agent-tasks/AgentJobsList"
import { StatusBadge } from "@/components/agent-tasks/StatusBadge"
import type { Subject } from "@/types/common"
import {
  buildCodeWorkspaceTree,
  type CodeWorkspaceFileChange,
  type CodeWorkspaceTreeNode,
  summarizeCodeWorkspaceDiffStats,
} from "@/lib/codeWorkspaceTree"
import { extractCodeWorkspaceFileChanges } from "@/lib/codeWorkspaceJobFiles"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { requestMemories, requestSubjectView } from "@/hooks/useHomeScreen"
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
import {
  deriveRepoFullName,
  getRecentRepos,
  type RecentRepo,
} from "@/lib/recentRepos"

type PlanStatus = "completed" | "inProgress" | "queued"
type DetailPanelId =
  | "context"
  | "tasks"
  | "github"
  | "repos"
  | "events"
  | "plan"

interface PlanStep {
  status: PlanStatus
  label: string
}

const isRunnableStatus = (job: AgentJob | undefined) =>
  job?.status === "running" || job?.status === "pending"

const isTerminalStatus = (job: AgentJob | undefined) =>
  job?.status === "completed" ||
  job?.status === "failed" ||
  job?.status === "cancelled"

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

const truncate = (value: string, max = 150) =>
  value.length <= max ? value : `${value.slice(0, max - 3)}...`

const fileNameFromPath = (path: string): string =>
  path.split("/").filter(Boolean).at(-1) ?? path

const directoryFromPath = (path: string): string => {
  const segments = path.split("/").filter(Boolean)
  return segments.length > 1 ? segments.slice(0, -1).join("/") : "root"
}

const repoUrlToHtmlUrl = (url: string | undefined | null): string | null => {
  if (!url) return null
  const match = url.match(/github\.com[/:]([^/\s]+)\/([^/\s.]+)(?:\.git)?/i)
  if (!match) return url.startsWith("http") ? url : null
  return `https://github.com/${match[1]}/${match[2]}`
}

const FALLBACK_SUBJECTS: Subject[] = [
  {
    id: "memory-context-fallback-1",
    subjectText: "Requirements",
    description: "Acceptance criteria and project constraints",
    pairCount: 18,
  },
  {
    id: "memory-context-fallback-2",
    subjectText: "Customer context",
    description: "Account notes and stakeholder preferences",
    pairCount: 12,
  },
  {
    id: "memory-context-fallback-3",
    subjectText: "Implementation decisions",
    description: "Architecture notes and tradeoffs",
    pairCount: 9,
  },
  {
    id: "memory-context-fallback-4",
    subjectText: "Open follow-ups",
    description: "Unresolved tasks and review notes",
    pairCount: 7,
  },
  {
    id: "memory-context-fallback-5",
    subjectText: "Policy context",
    description: "Compliance, billing, and account rules",
    pairCount: 5,
  },
  {
    id: "memory-context-fallback-6",
    subjectText: "Security constraints",
    description: "Auth, access, and deployment boundaries",
    pairCount: 4,
  },
]

const initialsForSubject = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "D"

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

export function CodeWorkspaceSurface(props: { embedded?: boolean }) {
  const { sessions } = useThreads()
  const { count: runningJobCount } = useRunningJobCount()
  const jobsQuery = useAgentJobsList()
  const { cancelJob } = useAgentJobActions()
  const artifactCount = useAgentArtifactCount(() =>
    sessions().map((session) => session.id)
  )
  const githubStatus = useGitHubStatus()
  const githubRepos = useGitHubRepos()
  const githubOAuth = useGitHubOAuth()
  const topSubjects = useTopSubjects()
  const modal = useModal()
  const openNewAgent = modal.createOpenHandler(ModalId.newAgent)
  const [recentRepos, setRecentRepos] = createSignal<RecentRepo[]>([])
  const [selectedJobId, setSelectedJobId] = createSignal<string | undefined>()
  const [selectedPath, setSelectedPath] = createSignal<string | undefined>()
  const [activeDetailPanel, setActiveDetailPanel] =
    createSignal<DetailPanelId>("context")
  const [navigatorCollapsed, setNavigatorCollapsed] = createSignal(false)
  const [detailsCollapsed, setDetailsCollapsed] = createSignal(false)
  const [expandedDirectories, setExpandedDirectories] = createStore<
    Record<string, boolean>
  >({})

  onMount(() => setRecentRepos(getRecentRepos()))

  const jobs = createMemo(() =>
    jobsQuery.isPending ? [] : sortedJobs(jobsQuery.data?.jobs ?? [])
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
    eventsQuery.isLoading ? [] : (eventsQuery.data?.events ?? [])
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
  const repoUrl = createMemo(
    () =>
      selectedJob()?.repoUrl ??
      recentRepos()[0]?.url ??
      repos()[0]?.htmlUrl ??
      repos()[0]?.cloneUrl ??
      ""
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
    return subjects.length > 0 ? subjects.slice(0, 6) : FALLBACK_SUBJECTS
  })
  const openMemoryContextSubject = (subject: Subject) => {
    if (subject.id.startsWith("memory-context-fallback-")) {
      requestMemories()
      return
    }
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
          ? "Selected a real Ditto Code run."
          : "Start or select a Ditto Code run.",
      },
      {
        status: repoUrl() ? "completed" : "queued",
        label: repoUrl()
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
          : "Dispatch a run to start lifecycle tracking.",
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

  const openAgentTaskModal = () => {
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
                    label={`${jobs().length} runs`}
                    onClick={() => setNavigatorCollapsed(false)}
                  />
                  <RailButton
                    icon={FileCode2}
                    label={`${fileChanges().length} files`}
                    onClick={() => setNavigatorCollapsed(false)}
                  />
                </section>
              }
            >
              <>
                <section class="code-workspace-repo-panel rounded-lg border border-border bg-card/50">
                  <div class="flex h-12 items-center justify-between border-b border-border px-3">
                    <div class="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                        aria-label="Collapse navigator"
                        onClick={() => setNavigatorCollapsed(true)}
                      >
                        <ChevronRight class="h-3.5 w-3.5 rotate-180" />
                      </button>
                      <GitBranch class="h-4 w-4 shrink-0 text-primary" />
                      <div class="min-w-0">
                        <div class="truncate text-sm font-semibold text-foreground">
                          {repoLabel()}
                        </div>
                        <div class="truncate text-[11px] text-muted-foreground">
                          {matchingRepo()?.defaultBranch
                            ? `default ${matchingRepo()?.defaultBranch}`
                            : "Ditto Code run context"}
                        </div>
                      </div>
                    </div>
                    <Show when={selectedJob()}>
                      {(job) => <StatusBadge status={job().status} />}
                    </Show>
                  </div>

                  <div class="grid grid-cols-4 border-b border-border">
                    <Metric label="Runs" value={jobs().length} />
                    <Metric label="Live" value={runningJobCount()} />
                    <Metric label="Files" value={fileChanges().length} />
                    <Metric label="Docs" value={artifactCount.data ?? 0} />
                  </div>

                  <div class="code-workspace-runs-panel-body space-y-3 p-3">
                    <div class="flex items-center justify-between">
                      <div class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        <History class="h-3.5 w-3.5" />
                        Runs
                      </div>
                      <button
                        type="button"
                        onClick={() => void jobsQuery.refetch()}
                        class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        aria-label="Refresh code runs"
                      >
                        <RefreshCw class="h-3.5 w-3.5" />
                      </button>
                    </div>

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
                          icon={Terminal}
                          title="No Ditto Code runs yet"
                          body="Start an Agent Task and its repo, status, events, and touched files will collect here."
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
                                compact={props.embedded}
                              />
                            )}
                          </For>
                        </div>
                      </Match>
                    </Switch>
                  </div>
                </section>

                <section class="code-workspace-files-panel rounded-lg border border-border bg-card/50">
                  <div class="flex items-center justify-between border-b border-border px-3 py-3">
                    <div class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <PanelRight class="h-3.5 w-3.5" />
                      Touched Files
                    </div>
                    <Show when={fileChanges().length > 0}>
                      <DiffStatLabel
                        additions={totalStat().additions}
                        deletions={totalStat().deletions}
                        showParentheses
                      />
                    </Show>
                  </div>

                  <div class="code-workspace-files-tree p-3">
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
                              onSelectFile={setSelectedPath}
                            />
                          )}
                        </For>
                      </div>
                    </Show>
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
            <section class="code-workspace-review-panel rounded-lg border border-border bg-card/50">
              <div class="code-workspace-review-header flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
                <div class="min-w-0">
                  <div class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <PanelRight class="h-3.5 w-3.5" />
                    Review Focus
                  </div>
                  <h2 class="mt-1 truncate text-sm font-semibold text-foreground">
                    <Show
                      when={selectedChange()}
                      fallback={selectedJob()?.prompt ?? "No run selected"}
                    >
                      {(change) => (
                        <span class="font-mono">{change().path}</span>
                      )}
                    </Show>
                  </h2>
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
                <div class="code-workspace-review-actions flex flex-wrap items-center gap-2">
                  <Show when={props.embedded}>
                    <WorkspaceAction
                      icon={Play}
                      label="New Agent Task"
                      description="Dispatch Ditto Code against a repo using the existing task flow."
                      onClick={openAgentTaskModal}
                    />
                  </Show>
                </div>
              </div>
              <ReviewFocusSummary
                job={selectedJob()}
                selectedChange={selectedChange()}
                fileChanges={fileChanges()}
                repoLabel={repoLabel()}
                eventCount={events().length}
                totalAdditions={totalStat().additions}
                totalDeletions={totalStat().deletions}
                embedded={props.embedded}
                onSelectFile={setSelectedPath}
              />
            </section>

            <section class="code-workspace-output-panel rounded-lg border border-border bg-card/50">
              <div class="flex items-center gap-2 border-b border-border px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Terminal class="h-3.5 w-3.5" />
                Agent Output
              </div>
              <div class="code-workspace-output-body p-4">
                <Show
                  when={selectedJob()}
                  fallback={
                    <EmptyPanel
                      icon={Terminal}
                      title="Nothing selected"
                      body="Pick a run from the left column or start a new Agent Task."
                    />
                  }
                >
                  {(job) => (
                    <div
                      class={cn(
                        props.embedded
                          ? "code-workspace-output-content"
                          : "space-y-4"
                      )}
                    >
                      <div class="rounded-md border border-border bg-background p-3">
                        <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Task
                        </div>
                        <p
                          class={cn(
                            "mt-1 text-sm leading-relaxed text-foreground",
                            props.embedded && "line-clamp-2"
                          )}
                        >
                          {job().prompt}
                        </p>
                      </div>

                      <Show when={job().output}>
                        <div class="rounded-md border border-border bg-background p-3">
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

                      <Show when={job().errorMessage}>
                        <div class="rounded-md border border-destructive/30 bg-destructive/10 p-3">
                          <div class="text-[10px] font-semibold uppercase tracking-wide text-destructive">
                            Error
                          </div>
                          <p class="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-destructive">
                            {job().errorMessage}
                          </p>
                        </div>
                      </Show>

                      <div class="grid gap-3 sm:grid-cols-3">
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
                    </div>
                  )}
                </Show>
              </div>
            </section>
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
                    icon={Terminal}
                    label="Tasks"
                    selected={activeDetailPanel() === "tasks"}
                    onClick={() => {
                      setActiveDetailPanel("tasks")
                      setDetailsCollapsed(false)
                    }}
                  />
                  <RailButton
                    icon={Github}
                    label="GitHub"
                    selected={activeDetailPanel() === "github"}
                    onClick={() => {
                      setActiveDetailPanel("github")
                      setDetailsCollapsed(false)
                    }}
                  />
                  <RailButton
                    icon={Link2}
                    label="Repos"
                    selected={activeDetailPanel() === "repos"}
                    onClick={() => {
                      setActiveDetailPanel("repos")
                      setDetailsCollapsed(false)
                    }}
                  />
                  <RailButton
                    icon={Terminal}
                    label="Events"
                    selected={activeDetailPanel() === "events"}
                    onClick={() => {
                      setActiveDetailPanel("events")
                      setDetailsCollapsed(false)
                    }}
                  />
                  <RailButton
                    icon={ListChecks}
                    label="Plan"
                    selected={activeDetailPanel() === "plan"}
                    onClick={() => {
                      setActiveDetailPanel("plan")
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
                      icon={Terminal}
                      label="Tasks"
                      selected={activeDetailPanel() === "tasks"}
                      onClick={() => setActiveDetailPanel("tasks")}
                    />
                    <DetailTab
                      icon={Github}
                      label="GitHub"
                      selected={activeDetailPanel() === "github"}
                      onClick={() => setActiveDetailPanel("github")}
                    />
                    <DetailTab
                      icon={Link2}
                      label="Repos"
                      selected={activeDetailPanel() === "repos"}
                      onClick={() => setActiveDetailPanel("repos")}
                    />
                    <DetailTab
                      icon={Terminal}
                      label="Events"
                      selected={activeDetailPanel() === "events"}
                      onClick={() => setActiveDetailPanel("events")}
                    />
                    <DetailTab
                      icon={ListChecks}
                      label="Plan"
                      selected={activeDetailPanel() === "plan"}
                      onClick={() => setActiveDetailPanel("plan")}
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
                        onSelectSubject={openMemoryContextSubject}
                      />
                    </Match>
                    <Match when={activeDetailPanel() === "tasks"}>
                      <div class="code-workspace-agent-tasks-body">
                        <AgentJobsList
                          density={props.embedded ? "compact" : "default"}
                        />
                      </div>
                    </Match>
                    <Match when={activeDetailPanel() === "github"}>
                      <div class="code-workspace-github-body space-y-3 p-4">
                        <ContextRow
                          label="Status"
                          value={
                            githubStatus.isLoading
                              ? "Checking"
                              : githubConnected()
                                ? (githubStatus.data?.connection?.githubLogin ??
                                  "Connected")
                                : "Not connected"
                          }
                        />
                        <ContextRow label="Repository" value={repoLabel()} />
                        <Show when={matchingRepo()?.language}>
                          <ContextRow
                            label="Language"
                            value={matchingRepo()?.language ?? ""}
                          />
                        </Show>
                        <div class="flex gap-2 pt-1">
                          <Show
                            when={githubConnected()}
                            fallback={
                              <button
                                type="button"
                                onClick={() => void githubOAuth.connect()}
                                class="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
                              >
                                <Github class="h-3.5 w-3.5 text-primary" />
                                Connect
                              </button>
                            }
                          >
                            <button
                              type="button"
                              onClick={openRepo}
                              disabled={!repoUrlToHtmlUrl(repoUrl())}
                              class="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35 disabled:opacity-50"
                            >
                              <ExternalLink class="h-3.5 w-3.5 text-primary" />
                              Open Repo
                            </button>
                          </Show>
                        </div>
                      </div>
                    </Match>
                    <Match when={activeDetailPanel() === "repos"}>
                      <div class="code-workspace-repos-body space-y-3 p-4">
                        <RepoList
                          title="Recent"
                          repos={recentRepos()
                            .slice(0, props.embedded ? 3 : recentRepos().length)
                            .map((repo) => ({
                              label: repo.fullName,
                              url: repo.url,
                              meta: repo.private ? "Private" : "Recent",
                            }))}
                        />
                        <RepoList
                          title="GitHub"
                          repos={repos()
                            .slice(0, props.embedded ? 3 : 5)
                            .map((repo) => ({
                              label: repo.fullName,
                              url: repo.htmlUrl,
                              meta: repo.language || repo.defaultBranch,
                            }))}
                        />
                      </div>
                    </Match>
                    <Match when={activeDetailPanel() === "events"}>
                      <div class="code-workspace-events-body space-y-1 p-4 font-mono text-[11px] text-muted-foreground">
                        <Show
                          when={events().length > 0}
                          fallback={
                            <div class="rounded-md bg-background px-2.5 py-2">
                              Select a run with agent activity.
                            </div>
                          }
                        >
                          <For each={events().slice(-5)}>
                            {(event) => {
                              const summary = eventSummary(
                                event.payload as Record<string, unknown>
                              )
                              return (
                                <div class="rounded-md bg-background px-2.5 py-2">
                                  <span class="text-primary">
                                    {event.eventType}
                                  </span>
                                  <Show when={summary}>
                                    <span class="text-muted-foreground">
                                      {" "}
                                      {summary}
                                    </span>
                                  </Show>
                                </div>
                              )
                            }}
                          </For>
                        </Show>
                      </div>
                    </Match>
                    <Match when={activeDetailPanel() === "plan"}>
                      <RunPlanPanel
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

function ReviewFocusSummary(props: {
  job?: AgentJob
  selectedChange?: CodeWorkspaceFileChange
  fileChanges: CodeWorkspaceFileChange[]
  repoLabel: string
  eventCount: number
  totalAdditions: number
  totalDeletions: number
  embedded?: boolean
  onSelectFile: (path: string) => void
}) {
  const visibleFiles = createMemo(() => props.fileChanges.slice(0, 4))

  return (
    <div class="code-workspace-review-body p-4">
      <Show
        when={props.job}
        fallback={
          <EmptyPanel
            icon={Terminal}
            title="No run selected"
            body="Start or select an Agent Task to review its status, files, and output."
          />
        }
      >
        {(job) => (
          <div class="space-y-3">
            <div class="grid gap-3 lg:grid-cols-[minmax(0,1fr)_220px]">
              <div class="min-w-0 rounded-md border border-border bg-background p-3">
                <div class="flex flex-wrap items-center gap-2">
                  <StatusBadge status={job().status} />
                  <span class="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {formatTimeAgo(job().updatedAt)}
                  </span>
                </div>
                <div class="mt-2 min-w-0">
                  <div class="truncate font-mono text-sm font-semibold text-foreground">
                    <Show
                      when={props.selectedChange}
                      fallback={props.repoLabel}
                    >
                      {(change) => fileNameFromPath(change().path)}
                    </Show>
                  </div>
                  <div class="mt-1 truncate font-mono text-[11px] text-muted-foreground">
                    <Show
                      when={props.selectedChange}
                      fallback={props.repoLabel}
                    >
                      {(change) => directoryFromPath(change().path)}
                    </Show>
                  </div>
                </div>
                <p
                  class={cn(
                    "mt-3 text-xs leading-relaxed text-muted-foreground",
                    props.embedded && "line-clamp-2"
                  )}
                >
                  {job().prompt}
                </p>
              </div>

              <div class="grid grid-cols-2 gap-2">
                <ReviewMetric
                  icon={FileCode2}
                  label="Files"
                  value={props.fileChanges.length}
                />
                <ReviewMetric
                  icon={History}
                  label="Events"
                  value={props.eventCount}
                />
                <ReviewMetric
                  icon={Timer}
                  label="Runtime"
                  value={formatRuntime(job().runtimeSeconds)}
                />
                <div class="rounded-md border border-border bg-background px-2.5 py-2">
                  <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Delta
                  </div>
                  <div class="mt-1">
                    <DiffStatLabel
                      additions={props.totalAdditions}
                      deletions={props.totalDeletions}
                    />
                  </div>
                </div>
              </div>
            </div>

            <Show when={visibleFiles().length > 0}>
              <div class="code-workspace-review-queue rounded-md border border-border bg-background">
                <div class="flex items-center justify-between border-b border-border px-3 py-2">
                  <div class="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <FileCode2 class="h-3.5 w-3.5 text-primary" />
                    Review queue
                  </div>
                  <Show when={props.fileChanges.length > visibleFiles().length}>
                    <span class="text-[10px] text-muted-foreground">
                      +{props.fileChanges.length - visibleFiles().length} more
                    </span>
                  </Show>
                </div>
                <div class="grid gap-1 p-2 sm:grid-cols-2">
                  <For each={visibleFiles()}>
                    {(change) => (
                      <button
                        type="button"
                        onClick={() => props.onSelectFile(change.path)}
                        class={cn(
                          "flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
                          props.selectedChange?.path === change.path
                            ? "bg-primary/10 text-primary"
                            : "hover:bg-muted"
                        )}
                      >
                        <FileCode2 class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground">
                          {change.path}
                        </span>
                        <Show
                          when={
                            change.additions !== undefined &&
                            change.deletions !== undefined
                          }
                        >
                          <DiffStatLabel
                            additions={change.additions ?? 0}
                            deletions={change.deletions ?? 0}
                          />
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </div>
  )
}

function ReviewMetric(props: {
  icon: LucideIcon
  label: string
  value: string | number
}) {
  return (
    <div class="rounded-md border border-border bg-background px-2.5 py-2">
      <div class="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        <props.icon class="h-3.5 w-3.5 text-primary" />
        {props.label}
      </div>
      <div class="mt-1 truncate text-sm font-semibold tabular-nums text-foreground">
        {props.value}
      </div>
    </div>
  )
}

function MemoryContextPanel(props: {
  subjects: Subject[]
  isLoading: boolean
  totalCount: number
  onSelectSubject: (subject: Subject) => void
}) {
  const visibleSubjects = createMemo(() => props.subjects.slice(0, 6))
  const totalPairs = createMemo(() =>
    visibleSubjects().reduce(
      (count, subject) => count + (subject.pairCount ?? 0),
      0
    )
  )
  const maxPairCount = createMemo(() =>
    Math.max(1, ...visibleSubjects().map((subject) => subject.pairCount ?? 0))
  )

  return (
    <div class="space-y-3 p-4">
      <Show when={props.isLoading || props.totalCount > 0}>
        <div class="rounded-md bg-muted/45 px-2.5 py-2 text-[11px] leading-snug text-muted-foreground">
          <Show
            when={!props.isLoading}
            fallback="Syncing workspace subjects from memory."
          >
            {props.totalCount} memory subjects available for review.
          </Show>
        </div>
      </Show>
      <div class="rounded-md border border-border bg-background">
        <div class="flex items-start gap-2 border-b border-border px-3 py-2.5">
          <ShieldCheck class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          <div class="min-w-0">
            <div class="text-xs font-semibold text-foreground">
              Private memory scope
            </div>
            <div class="mt-0.5 text-[11px] leading-snug text-muted-foreground">
              Memory subjects stay scoped to this authenticated workspace and
              are used as review context, not as public project metadata.
            </div>
          </div>
        </div>
        <div class="grid grid-cols-3 divide-x divide-border">
          <ContextMetric label="Subjects" value={visibleSubjects().length} />
          <ContextMetric label="Records" value={totalPairs()} />
          <ContextMetric label="Scope" value="Private" />
        </div>
      </div>

      <div class="rounded-md border border-border bg-background">
        <div class="flex items-center justify-between border-b border-border px-3 py-2">
          <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Context index
          </div>
          <div class="text-[10px] font-medium text-muted-foreground">
            review evidence
          </div>
        </div>
        <div class="space-y-2 px-3 py-2.5">
          <For each={visibleSubjects().slice(0, 4)}>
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
        </div>
      </div>

      <div class="space-y-1.5">
        <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Governed subjects
        </div>
        <For each={visibleSubjects().slice(0, 5)}>
          {(subject) => (
            <button
              type="button"
              class="flex w-full min-w-0 items-center gap-2 rounded-md border border-border bg-background px-2.5 py-2 text-left transition-colors hover:border-primary/35 hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
              onClick={() => props.onSelectSubject(subject)}
            >
              <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-muted text-[10px] font-semibold text-foreground">
                {initialsForSubject(subject.subjectText)}
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-xs font-medium text-foreground">
                  {subject.subjectText}
                </span>
                <Show when={subject.description}>
                  <span class="mt-0.5 block truncate text-[10px] text-muted-foreground">
                    {subject.description}
                  </span>
                </Show>
              </span>
              <Show when={subject.pairCount}>
                <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {subject.pairCount}
                </span>
              </Show>
            </button>
          )}
        </For>
      </div>

      <button
        type="button"
        class="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
        onClick={requestMemories}
      >
        <Network class="h-3.5 w-3.5 text-primary" />
        Inspect Memory
      </button>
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

function RunPlanPanel(props: {
  steps: PlanStep[]
  canStop: boolean
  onStop: () => void
}) {
  return (
    <div class="code-workspace-plan-list space-y-1 p-3">
      <Show when={props.canStop}>
        <button
          type="button"
          onClick={props.onStop}
          class="mb-2 inline-flex h-7 items-center gap-1.5 rounded-md border border-destructive/35 bg-destructive/10 px-2.5 text-[11px] font-semibold text-destructive transition-colors hover:bg-destructive/15 focus:outline-none focus:ring-2 focus:ring-destructive/30"
        >
          Stop run
        </button>
      </Show>
      <For each={props.steps}>
        {(step) => (
          <div
            class={cn(
              "code-workspace-plan-step flex items-start gap-3 rounded-lg px-3 py-2.5 transition-colors",
              step.status === "inProgress" && "bg-primary/10",
              step.status === "completed" && "bg-muted/60"
            )}
          >
            <PlanStatusIcon status={step.status} />
            <p
              class={cn(
                "text-sm leading-snug",
                step.status === "completed"
                  ? "text-muted-foreground line-through decoration-muted-foreground/25"
                  : "text-foreground"
              )}
            >
              {step.label}
            </p>
          </div>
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
  compact?: boolean
}) {
  return (
    <button
      type="button"
      onClick={props.onSelect}
      class={cn(
        "w-full rounded-md border text-left transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
        props.compact ? "p-2" : "p-3",
        props.selected
          ? "border-primary/35 bg-primary/10"
          : "border-border bg-background hover:bg-muted"
      )}
    >
      <div class="flex items-center justify-between gap-2">
        <StatusBadge status={props.job.status} />
        <span class="text-[10px] text-muted-foreground">
          {formatTimeAgo(props.job.updatedAt)}
        </span>
      </div>
      <p
        class={cn(
          "line-clamp-2 leading-snug text-foreground",
          props.compact ? "mt-1 text-[11px]" : "mt-2 text-xs"
        )}
      >
        {props.job.prompt}
      </p>
      <Show when={props.job.repoUrl}>
        <div
          class={cn(
            "truncate font-mono text-[10px] text-muted-foreground",
            props.compact ? "mt-1" : "mt-2"
          )}
        >
          {deriveRepoFullName(props.job.repoUrl!)}
        </div>
      </Show>
    </button>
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

function WorkspaceAction(props: {
  icon: LucideIcon
  label: string
  description: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      title={props.description}
      aria-label={`${props.label}: ${props.description}`}
      class="code-workspace-action inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-left text-xs font-semibold text-foreground transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary/35"
    >
      <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-primary/10 text-primary">
        <props.icon class="h-3.5 w-3.5" />
      </span>
      <span class="truncate">{props.label}</span>
    </button>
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

function EmptyPanel(props: { icon: LucideIcon; title: string; body: string }) {
  return (
    <div class="code-workspace-empty-panel flex flex-col items-center justify-center rounded-md border border-dashed border-border bg-background/70 px-4 py-8 text-center">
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

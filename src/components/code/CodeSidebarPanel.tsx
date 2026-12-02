import "./Code.css"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import type { AgentJob, AgentJobStatus } from "@/api/agentJobs"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { BrandIcon } from "@/components/shell/Brand"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { ModalId, useModal } from "@/hooks/useModal"
import { useProjects } from "@/hooks/useProjects"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  activeCodeThreadId,
  codeThreadJobId,
  rememberCodeThread,
} from "@/lib/codeThreads"
import { msg, T, useT } from "@/i18n"
import {
  codeTaskPrefs,
  type CodeWorkspace,
  openCodeTask,
  selectedCodeTask,
  startCodeTask,
  updateCodeTaskPrefs,
} from "./codeModeState"
import {
  type CodeTaskGroup,
  type CodeTaskPrefs,
  type CodeTaskSort,
  codeTaskTitle,
  type CodeTaskView,
  groupCodeTasksByRepo,
  groupWorkflowTasks,
  isActiveCodeTask,
  latestRunPerTask,
  moveRepoInOrder,
  NO_REPO_KEY,
  repoRefFromUrl,
  sortCodeTasks,
  togglePinnedRepo,
} from "./codeTasks"
import { useCodeTaskList } from "./useCodeTasks"
import { CodeProjectEditor } from "./CodeProjectEditor"
import {
  CodeRemoteSessionsSection,
  type RemoteSessionsStatus,
} from "./CodeRemotePanel"
import type { JSX } from "@solidjs/web"

// Short enough for the rail's right-hand column; the dot's accessible name
// carries the full status.
const STATUS_SHORT: Partial<Record<AgentJobStatus, string>> = {
  awaiting_approval: msg("Approval"),
}

const STATUS_LABEL: Record<AgentJobStatus, string> = {
  awaiting_approval: msg("Awaiting approval"),
  pending: msg("Starting"),
  running: msg("Running"),
  completed: msg("Completed"),
  failed: msg("Failed"),
  cancelled: msg("Cancelled"),
}

function shortAge(iso: string, now: number): string {
  const ms = now - (Date.parse(iso) || now)
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "now"
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d`
  return `${Math.floor(days / 7)}w`
}

/**
 * Code mode's context panel: code tasks grouped by repository, with the same
 * section / organize-menu grammar as the Chats panel. Designed to sit in the
 * icon rail's context pane; the Code page also renders it inline until the
 * rail hosts it.
 */
export function CodeSidebarPanel(props: {
  /** Called after a navigation, e.g. to close a mobile drawer. */
  onNavigate?: () => void
  /** Heading; the page's own list under the composer says "Your tasks". */
  title?: string
  /** In the rail the context pane already names the mode: show only actions. */
  hideHeading?: boolean
}): JSX.Element {
  const t = useT()
  const modal = useModal()
  const openWorkflow = modal.createOpenHandler(ModalId.newAgent, "workflow")
  const { user } = useAuth()
  const graph = useActiveGraphState()
  const list = useCodeTaskList()
  const projects = useProjects()
  const surfaces = useSurfaceCoordinator()
  const [editingProject, setEditingProject] = createSignal<string | null>(null)
  const [remoteSessionsStatus, setRemoteSessionsStatus] =
    createSignal<RemoteSessionsStatus>("pending")
  const [workflowExpanded, setWorkflowExpanded] = createSignal<
    Record<string, boolean>
  >({})
  const uid = () => user()?.uid ?? ""
  const prefs = () => codeTaskPrefs(uid())
  const setPrefs = (patch: Partial<CodeTaskPrefs>) =>
    updateCodeTaskPrefs(uid(), patch)
  const [now, setNow] = createSignal(Date.now())
  const tick = setInterval(() => setNow(Date.now()), 60_000)
  onCleanup(() => clearInterval(tick))

  // One row per task: a Router task's follow-up runs share its thread.
  const tasks = createMemo(() => latestRunPerTask(list.jobs()))
  // Pinned repositories show even with no tasks; prefer a task's spelling of
  // the repo so the label keeps its casing.
  const pinnedRefs = createMemo(() =>
    prefs().pinned.map((key) => {
      const job = list
        .jobs()
        .find((row) => repoRefFromUrl(row.repoUrl).key === key)
      return repoRefFromUrl(job?.repoUrl ?? key)
    })
  )
  const groups = createMemo(() =>
    groupCodeTasksByRepo(tasks(), {
      sort: prefs().sort,
      pinned: prefs().pinned,
      order: prefs().order,
      extraRepos: pinnedRefs(),
      projects: projects.byId(),
    })
  )
  // With projects on the backend, a group is a project (one or more
  // repositories); the organize menu says so.
  const groupNoun = () =>
    projects.available() ? t(msg("By project")) : t(msg("By repository"))
  const flat = createMemo(() => sortCodeTasks(tasks()))
  // A Router task is open as its chat thread; highlight it from there.
  const selectedId = () =>
    codeThreadJobId(activeCodeThreadId()) ??
    selectedCodeTask(uid(), graph().kgID)
  // Teach the shell which threads are code tasks, so a thread opened from
  // anywhere (a link, a reload) is framed as Code.
  createEffect(list.jobs, (jobs) => {
    for (const job of jobs) {
      if (job.threadId) rememberCodeThread(job.threadId, job.id, job.createdAt)
    }
  })
  const scope = () => ({ uid: uid(), kgID: graph().kgID })

  const open = (job: AgentJob) => {
    openCodeTask(job, { uid: uid(), kgID: graph().kgID }, surfaces)
    props.onNavigate?.()
  }
  const newTask = (target: string | CodeWorkspace | null = null) => {
    startCodeTask(scope(), target)
    props.onNavigate?.()
  }
  /** "New task here" for a group: its project, its repository, or none. */
  const groupWorkspace = (group: CodeTaskGroup): string | CodeWorkspace =>
    group.repo.projectId
      ? { repos: group.repo.repoUrls ?? [], projectId: group.repo.projectId }
      : group.repo.key === NO_REPO_KEY
        ? ""
        : group.repo.url
  const toggleCollapsed = (key: string) => {
    const collapsed = new Set(prefs().collapsed)
    if (collapsed.has(key)) collapsed.delete(key)
    else collapsed.add(key)
    setPrefs({ collapsed: [...collapsed] })
  }
  const move = (key: string, direction: -1 | 1) => {
    const visible = groups()
      .filter((group) => !group.pinned)
      .map((group) => group.repo.key)
    setPrefs({
      sort: "manual",
      order: moveRepoInOrder(visible, key, direction),
    })
  }

  const OrganizeMenu = () => (
    <DropdownMenu modal={false} placement="bottom-end">
      <DropdownMenuTrigger
        class="studio-icon-button studio-section-action"
        aria-label={t(msg("Organize code tasks"))}
        title={t(msg("Organize code tasks"))}
      >
        <BrandIcon name="more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="floating-menu portal-scope">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger class="composer-context-menu-item">
            <span>
              <T>Group tasks</T>
            </span>
            <span class="composer-menu-value">
              {prefs().view === "list" ? t(msg("One list")) : groupNoun()}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent class="floating-menu portal-scope">
            <DropdownMenuRadioGroup
              value={prefs().view}
              onChange={(value) => setPrefs({ view: value as CodeTaskView })}
            >
              <DropdownMenuRadioItem value="repo" closeOnSelect>
                {groupNoun()}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="list" closeOnSelect>
                <T>One list</T>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger class="composer-context-menu-item">
            <span>
              <Show
                when={projects.available()}
                fallback={<T>Sort repositories by</T>}
              >
                <T>Sort projects by</T>
              </Show>
            </span>
            <span class="composer-menu-value">
              {prefs().sort === "manual"
                ? t(msg("Manual"))
                : t(msg("Recent activity"))}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent class="floating-menu portal-scope">
            <DropdownMenuRadioGroup
              value={prefs().sort}
              onChange={(value) => setPrefs({ sort: value as CodeTaskSort })}
            >
              <DropdownMenuRadioItem value="recent" closeOnSelect>
                <T>Recent activity</T>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="manual" closeOnSelect>
                <T>Manual</T>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => newTask()}>
          <BrandIcon name="plus" size={16} />
          <T>New task</T>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openWorkflow()}>
          <BrandIcon name="workflow" size={16} />
          <T>New workflow…</T>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const RepoMenu = (menu: {
    group: CodeTaskGroup
    index: number
    count: number
  }) => {
    const repo = () => menu.group.repo
    const isBucket = () => repo().key === NO_REPO_KEY
    const isProject = () => !!repo().projectId
    return (
      <DropdownMenu modal={false} placement="bottom-end">
        <DropdownMenuTrigger
          class="studio-icon-button studio-section-action"
          aria-label={t(msg("Options for {{name}}"), {
            name: isBucket() ? t(msg("No repository")) : repo().fullName,
          })}
        >
          <BrandIcon name="more" />
        </DropdownMenuTrigger>
        <DropdownMenuContent class="floating-menu portal-scope">
          <DropdownMenuItem
            onSelect={() => newTask(groupWorkspace(menu.group))}
          >
            <T>New task here</T>
          </DropdownMenuItem>
          <Show when={isProject()}>
            <DropdownMenuItem
              onSelect={() => setEditingProject(repo().projectId ?? null)}
              data-testid="code-project-edit"
            >
              <T>Edit project…</T>
            </DropdownMenuItem>
          </Show>
          <Show when={!isBucket()}>
            <DropdownMenuItem
              onSelect={() =>
                setPrefs({
                  pinned: togglePinnedRepo(prefs().pinned, repo().key),
                })
              }
            >
              <Show
                when={menu.group.pinned}
                fallback={
                  isProject() ? <T>Pin project</T> : <T>Pin repository</T>
                }
              >
                {isProject() ? <T>Unpin project</T> : <T>Unpin repository</T>}
              </Show>
            </DropdownMenuItem>
            <Show when={!menu.group.pinned}>
              <DropdownMenuItem
                disabled={menu.index === 0}
                onSelect={() => move(repo().key, -1)}
              >
                <T>Move up</T>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={menu.index >= menu.count - 1}
                onSelect={() => move(repo().key, 1)}
              >
                <T>Move down</T>
              </DropdownMenuItem>
            </Show>
            <Show
              when={
                /^https?:/i.test(repo().url) &&
                (repo().repoUrls?.length ?? 1) === 1
              }
            >
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() =>
                  window.open(repo().url, "_blank", "noopener,noreferrer")
                }
              >
                <T>Open on GitHub</T>
              </DropdownMenuItem>
            </Show>
          </Show>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  const TaskRow = (row: { job: AgentJob; showRepo?: boolean }) => {
    const selected = () => selectedId() === row.job.id
    const active = () => isActiveCodeTask(row.job)
    return (
      <div
        class={[
          "studio-recent-row code-task-row",
          { "is-selected": selected() },
        ]}
      >
        <button
          type="button"
          class="studio-recent"
          aria-current={selected() ? "page" : undefined}
          onClick={() => open(row.job)}
          data-code-task-id={row.job.id}
        >
          <span
            class="code-status-dot"
            data-status={row.job.status}
            role="img"
            aria-label={t(STATUS_LABEL[row.job.status])}
          />
          <span class="code-task-title">
            {codeTaskTitle(row.job, t(msg("Task")))}
            <Show when={row.job.workflowId || row.job.workflowSource}>
              <span class="code-task-origin">
                <T>Workflow run</T>
                {" · "}
                <time datetime={row.job.createdAt}>
                  {new Date(row.job.createdAt).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </time>
              </span>
            </Show>
          </span>
          <Show when={row.showRepo && row.job.repoUrl}>
            <span class="code-task-repo">
              {repoRefFromUrl(row.job.repoUrl).name}
            </span>
          </Show>
          <span class={["code-task-age", { "is-active": active() }]}>
            {active()
              ? t(STATUS_SHORT[row.job.status] ?? STATUS_LABEL[row.job.status])
              : shortAge(row.job.updatedAt || row.job.createdAt, now())}
          </span>
        </button>
      </div>
    )
  }

  const WorkflowSection = (props: {
    entry: Extract<
      ReturnType<typeof groupWorkflowTasks>[number],
      { kind: "workflow" }
    >
    showRepo?: boolean
  }) => {
    const expanded = () =>
      workflowExpanded()[props.entry.key] ??
      props.entry.tasks.some(
        (job) => isActiveCodeTask(job) || selectedId() === job.id
      )
    const toggleExpanded = () =>
      setWorkflowExpanded((current) => ({
        ...current,
        [props.entry.key]: !expanded(),
      }))
    const activeCount = () => props.entry.tasks.filter(isActiveCodeTask).length
    const label = () => props.entry.name || t(msg("Workflow run"))
    return (
      <section aria-label={label()}>
        <button
          type="button"
          class="code-workflow-toggle"
          aria-expanded={expanded() ? "true" : "false"}
          onClick={toggleExpanded}
        >
          <BrandIcon name="workflow" size={16} />
          <span class="code-workflow-name">
            {label()}
            <span class="code-task-origin">
              <T>Created by workflow</T>
              {" · "}
              {t(msg("{{count}} tasks"), { count: props.entry.tasks.length })}
              <Show when={activeCount() > 0}>
                {" · "}
                {t(msg("{{count}} active"), { count: activeCount() })}
              </Show>
            </span>
          </span>
          <BrandIcon name={expanded() ? "up" : "down"} size={12} />
        </button>
        <Show when={expanded()}>
          <Show when={props.entry.recipeId}>
            <a
              class="code-workflow-link"
              href={`/ai/workflows?r=${encodeURIComponent(props.entry.recipeId!)}`}
            >
              <T>Open workflow</T>
            </a>
          </Show>
          <For each={props.entry.tasks}>
            {(job) => <TaskRow job={job} showRepo={props.showRepo} />}
          </For>
        </Show>
      </section>
    )
  }

  const TaskEntries = (props: {
    jobs: readonly AgentJob[]
    showRepo?: boolean
  }) => (
    <For each={groupWorkflowTasks(props.jobs)}>
      {(entry) =>
        entry.kind === "task" ? (
          <TaskRow job={entry.job} showRepo={props.showRepo} />
        ) : (
          <WorkflowSection entry={entry} showRepo={props.showRepo} />
        )
      }
    </For>
  )

  const RepoSection = (section: {
    group: CodeTaskGroup
    index: number
    count: number
  }) => {
    const key = () => section.group.repo.key
    const collapsed = () => prefs().collapsed.includes(key())
    const label = () =>
      key() === NO_REPO_KEY
        ? projects.available()
          ? t(msg("No project"))
          : t(msg("No repository"))
        : section.group.repo.fullName
    // The rail is narrow: show the repository name, and the owner too only
    // when another group shares the name. Accessible names keep owner/repo.
    const shortLabel = () =>
      key() === NO_REPO_KEY ||
      !!section.group.repo.projectId ||
      ambiguousNames().has(section.group.repo.name.toLowerCase())
        ? label()
        : section.group.repo.name
    const bodyId = () => `code-repo-${key().replace(/[^a-zA-Z0-9_-]/g, "-")}`
    return (
      <section
        class="studio-section code-repo-section"
        aria-label={label()}
        data-repo-key={key()}
      >
        <div class="studio-section-head">
          <button
            type="button"
            class="studio-section-toggle"
            aria-expanded={!collapsed() ? "true" : "false"}
            aria-controls={bodyId()}
            aria-label={`${collapsed() ? t(msg("Expand")) : t(msg("Collapse"))} ${label()}`}
            onClick={() => toggleCollapsed(key())}
          >
            <Show when={section.group.pinned}>
              <BrandIcon name="pin" size={12} />
            </Show>
            <span title={label()}>{shortLabel()}</span>
            <Show when={section.group.activeCount > 0}>
              <span
                class="code-active-count"
                aria-label={t(msg("{{count}} active"), {
                  count: section.group.activeCount,
                })}
              >
                {section.group.activeCount}
              </span>
            </Show>
            <BrandIcon name="down" size={12} />
          </button>
          <span class="studio-section-actions">
            <button
              type="button"
              class="studio-icon-button studio-section-action"
              aria-label={t(msg("New task in {{name}}"), { name: label() })}
              title={t(msg("New task in {{name}}"), { name: label() })}
              onClick={() => newTask(groupWorkspace(section.group))}
            >
              <BrandIcon name="plus" />
            </button>
            <RepoMenu
              group={section.group}
              index={section.index}
              count={section.count}
            />
          </span>
        </div>
        <div id={bodyId()} class="studio-section-body" hidden={collapsed()}>
          <Show
            when={section.group.tasks.length > 0}
            fallback={
              <p class="studio-section-empty">
                <T>No tasks yet.</T>
              </p>
            }
          >
            <TaskEntries jobs={section.group.tasks} />
          </Show>
        </div>
      </section>
    )
  }

  const ambiguousNames = createMemo(() => {
    const seen = new Map<string, number>()
    for (const group of groups()) {
      const name = group.repo.name.toLowerCase()
      if (name) seen.set(name, (seen.get(name) ?? 0) + 1)
    }
    return new Set(
      [...seen].filter(([, count]) => count > 1).map(([name]) => name)
    )
  })
  const unpinnedCount = () => groups().filter((group) => !group.pinned).length
  const unpinnedIndex = (group: CodeTaskGroup) =>
    groups()
      .filter((entry) => !entry.pinned)
      .indexOf(group)

  return (
    <nav class="code-panel" aria-label={t(msg("Code tasks"))}>
      <Show
        when={!props.hideHeading}
        fallback={
          <div class="code-panel-toolbar">
            <button
              type="button"
              class="studio-create"
              onClick={() => newTask()}
              data-testid="code-panel-new-task"
            >
              <BrandIcon name="plus" />
              <span>
                <T>New task</T>
              </span>
            </button>
            <OrganizeMenu />
          </div>
        }
      >
        <div class="studio-section-head code-panel-head">
          <h2 class="code-panel-title">{props.title ?? t(msg("Code"))}</h2>
          <span class="studio-section-actions code-panel-actions">
            <button
              type="button"
              class="studio-icon-button studio-section-action"
              aria-label={t(msg("New code task"))}
              title={t(msg("New code task"))}
              onClick={() => newTask()}
              data-testid="code-panel-new-task"
            >
              <BrandIcon name="plus" />
            </button>
            <OrganizeMenu />
          </span>
        </div>
      </Show>
      <CodeRemoteSessionsSection
        onNavigate={props.onNavigate}
        onStatusChange={setRemoteSessionsStatus}
      />
      <Switch>
        <Match when={list.isError()}>
          <p class="studio-sidebar-status" role="status">
            <T>Couldn't load your code tasks.</T>{" "}
            <button
              type="button"
              class="code-link"
              onClick={() => list.refetch()}
            >
              <T>Retry</T>
            </button>
          </p>
        </Match>
        <Match when={list.isLoading()}>
          <p class="studio-sidebar-status" role="status">
            <T>Loading tasks…</T>
          </p>
        </Match>
        <Match
          when={groups().length === 0 && remoteSessionsStatus() === "empty"}
        >
          <p class="studio-sidebar-status">
            <T>
              No code tasks yet. Start one to see it here, grouped by project.
            </T>
          </p>
        </Match>
        <Match when={groups().length === 0}>{null}</Match>
        <Match when={prefs().view === "list"}>
          <section class="studio-section" aria-label={t(msg("All code tasks"))}>
            <TaskEntries jobs={flat()} showRepo />
          </section>
        </Match>
        <Match when={true}>
          <For each={groups()}>
            {(group) => (
              <RepoSection
                group={group}
                index={unpinnedIndex(group)}
                count={unpinnedCount()}
              />
            )}
          </For>
        </Match>
      </Switch>
      <Show when={editingProject()}>
        {(projectId) => (
          <CodeProjectEditor
            projectId={projectId()}
            projects={projects}
            onClose={() => setEditingProject(null)}
          />
        )}
      </Show>
    </nav>
  )
}

import "./Code.css"
import { Laptop } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import type { AgentJob } from "@/api/agentJobs"
import { Search, X } from "@/components/shell/AppIcons"
import { useAgentPaneDirectory } from "@/components/shell/agentPane"
import { BrandIcon } from "@/components/shell/Brand"
import { routerEndpointName } from "@/components/shell/dittoCodeFilter"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import { useAgentJobActions } from "@/hooks/useAgentJobs"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { ModalId, useModal } from "@/hooks/useModal"
import { useProjects } from "@/hooks/useProjects"
import { useRemoteSessionsDirectory } from "@/hooks/useRemoteSessionsDirectory"
import { useHosts } from "@/hooks/useSessionControl"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import {
  activeCodeThreadId,
  activePersonalPRThreadId,
  codeThreadJobId,
  personalPRThreadSummary,
  rememberCodeThreads,
} from "@/lib/codeThreads"
import { notifyError } from "@/lib/errors"
import { moveFocusFromPressed } from "@/lib/restoreFocusIfDropped"
import { activeTodoRoute } from "@/lib/todoRoute"
import {
  clearCodeTask,
  type CodeStartPanel,
  codeTaskPrefs,
  codeWorkFilter,
  type CodeWorkspace,
  openCodeTask,
  selectedCodeTask,
  showCodeStartPanel,
  startCodeTask,
  updateCodeTaskPrefs,
  updateCodeWorkFilter,
} from "./codeModeState"
import { CodeProjectEditor } from "./CodeProjectEditor"
import { CodeRoutersSection } from "./CodeRoutersSection"
import {
  type CodeGroup,
  type CodeTaskPrefs,
  groupByRepo,
  moveRepoInOrder,
  NO_REPO_KEY,
  repoRefFromUrl,
  togglePinnedRepo,
} from "./codeTasks"
import { CodeFilterChips, CodeWorkFilter } from "./CodeWorkFilter"
import {
  buildWorkItems,
  EMPTY_WORK_FILTER,
  filterWork,
  isWorkFiltered,
  moveWorkItem,
  sortWork,
  splitPinned,
  type WorkFilter,
  type WorkItem,
} from "./codeWorkList"
import {
  CodeWorkRow,
  type CodeWorkRowActions,
  WORK_STATUS_LABEL,
} from "./CodeWorkRow"
import { useCodeTaskList } from "./useCodeTasks"
import { usePersonalPRLists } from "./usePersonalPRLists"
import type { JSX } from "@solidjs/web"

// Rows placed by hand are remembered up to here; older ones fall back to the
// top, like a row that was never placed.
const MAX_ITEM_ORDER = 500

/**
 * Code mode's one list. Tasks, workflows, pull requests, remote sessions and
 * unread router chats share it, grouped by whether they need you, are working,
 * or are finished. Search, sort and filter sit in one row above it. The icon
 * rail's context pane hosts it on desktop; on narrow screens the Code page
 * shows it above the composer.
 */
export function CodeSidebarPanel(props: {
  /** Called after a navigation, e.g. to close a mobile drawer. */
  onNavigate?: () => void
  /**
   * The Code page's own list on narrow screens: this heading leads it, and the
   * composer below the list takes the place of New task.
   */
  heading?: JSX.Element
  /** In the rail the context pane already names the mode. */
  hideHeading?: boolean
}): JSX.Element {
  const t = useT()
  const modal = useModal()
  const openWorkflow = modal.createOpenHandler(ModalId.newAgent, "workflow")
  const { user } = useAuth()
  const graph = useActiveGraphState()
  const showTodos = useCachedFeature("todo_boards")
  const list = useCodeTaskList()
  const projects = useProjects()
  const prs = usePersonalPRLists()
  const remote = useRemoteSessionsDirectory()
  const hosts = useHosts()
  const pane = useAgentPaneDirectory()
  const surfaces = useSurfaceCoordinator()
  const { approveJob } = useAgentJobActions()
  const [approving, setApproving] = createSignal<ReadonlySet<string>>(new Set())
  const [editingProject, setEditingProject] = createSignal<string | null>(null)
  const [showEmpty, setShowEmpty] = createSignal(false)
  const [finishedChoice, setFinishedChoice] = createSignal<boolean>()
  let search: HTMLInputElement | undefined
  const uid = () => user()?.uid ?? ""
  const scope = () => ({ uid: uid(), kgID: graph().kgID })
  const prefs = () => codeTaskPrefs(uid())
  const setPrefs = (patch: Partial<CodeTaskPrefs>) =>
    updateCodeTaskPrefs(uid(), patch)
  const filter = () => codeWorkFilter(uid(), graph().kgID)
  const setFilter = (patch: Partial<WorkFilter>) =>
    updateCodeWorkFilter(uid(), graph().kgID, patch)
  const isFiltered = () => isWorkFiltered(filter())
  const [now, setNow] = createSignal(Date.now())
  const tick = setInterval(() => setNow(Date.now()), 60_000)
  onCleanup(() => clearInterval(tick))

  const items = createMemo(() =>
    buildWorkItems({
      jobs: list.jobs(),
      reviewRequested: prs.reviewRequested(),
      authored: prs.authored(),
      conversations: prs.conversations(),
      sessions: remote.rows().map((row) => ({
        ...row,
        title: remote.sessionForRow(row).title,
      })),
      routers: pane
        .routers()
        .filter((router) => (router.unreadMessages ?? 0) > 0)
        .map((router) => ({
          id: router.id,
          name: routerEndpointName(router) || t(msg("Router")),
          threadId: router.mainThreadId || router.id,
          lastActivityAt: router.lastActivityAt,
        })),
      projects: projects.byId(),
    })
  )
  const filtered = createMemo(() =>
    sortWork(
      filterWork(items(), filter(), (status) => t(WORK_STATUS_LABEL[status])),
      prefs().listSort,
      prefs().itemOrder
    )
  )
  const split = createMemo(() => splitPinned(filtered(), prefs().pinnedItems))
  const inState = (state: WorkItem["state"]) =>
    split().rest.filter((item) => item.state === state)
  const finishedOpen = () => finishedChoice() ?? isFiltered()

  const projectOptions = createMemo(() => {
    const repos = new Map<string, WorkItem["repo"]>()
    for (const { repo } of items())
      if (repo.key !== NO_REPO_KEY) repos.set(repo.key, repo)
    const names = [...repos.values()].map(({ name }) => name.toLowerCase())
    const shared = (name: string) =>
      names.filter((other) => other === name.toLowerCase()).length > 1
    return [...repos.values()]
      .map(({ key, name, fullName }) => ({
        key,
        name: shared(name) ? fullName || name : name,
      }))
      .sort((left, right) => left.name.localeCompare(right.name))
  })

  // Projects, when the list is sorted by project. Pinned projects show even
  // with nothing in them; prefer a task's spelling so the label keeps its case.
  const pinnedRefs = createMemo(() =>
    prefs().pinned.map((key) => {
      const job = list
        .jobs()
        .find((row) => repoRefFromUrl(row.repoUrl).key === key)
      return repoRefFromUrl(job?.repoUrl ?? key)
    })
  )
  const groupItems = (rows: readonly WorkItem[], everything: boolean) =>
    groupByRepo(
      rows.map((item) => ({
        item,
        repo: item.repo,
        at: item.at,
        active: item.state !== "finished",
      })),
      {
        sort: prefs().sort,
        pinned: prefs().pinned,
        order: prefs().order,
        extraRepos: everything ? pinnedRefs() : [],
        projects: everything ? projects.byId() : undefined,
      }
    )
  const groups = createMemo(() => groupItems(split().rest, !isFiltered()))
  const shownGroups = createMemo(() =>
    groups().filter(
      (group) => group.tasks.length || group.pinned || showEmpty()
    )
  )
  const movable = createMemo(() =>
    shownGroups()
      .filter((g) => !g.pinned && g.repo.key !== NO_REPO_KEY)
      .map((g) => g.repo.key)
  )
  const move = (key: string, direction: -1 | 1) => {
    const all = groupItems(items(), true)
      .filter((group) => !group.pinned)
      .map((group) => group.repo.key)
    setPrefs({
      sort: "manual",
      order: moveRepoInOrder(all, key, direction, movable()),
    })
  }

  // A Router task is open as its chat thread; highlight it from there.
  const selectedId = () =>
    codeThreadJobId(activeCodeThreadId()) ??
    selectedCodeTask(uid(), graph().kgID)
  const selectedPR = () => {
    const pr = personalPRThreadSummary(uid(), activePersonalPRThreadId())
    return pr && `${pr.repository}#${pr.number}`.toLowerCase()
  }
  // Teach the shell which threads are code tasks, so a thread opened from
  // anywhere (a link, a reload) is framed as Code.
  createEffect(list.jobs, (jobs) => rememberCodeThreads(jobs))

  const openJob = (job: AgentJob) => {
    openCodeTask(job, scope(), surfaces)
    props.onNavigate?.()
  }
  const newTask = (target: string | CodeWorkspace | null = null) => {
    startCodeTask(scope(), target)
    props.onNavigate?.()
  }
  const showPanel = (panel: CodeStartPanel) => {
    showCodeStartPanel(scope(), panel)
    props.onNavigate?.()
  }
  const openItem = ({ id, source }: WorkItem) => {
    if (source.kind === "task") openJob(source.job)
    else if (source.kind === "session")
      remote.openRow(source.row, props.onNavigate)
    else if (source.kind === "router") {
      clearCodeTask(uid(), graph().kgID)
      surfaces.openThread(source.router.threadId)
      props.onNavigate?.()
    } else if (source.kind === "pr") {
      const reviews = [...split().pinned, ...split().rest].filter(
        (item) => item.status === "review"
      )
      const index = reviews.findIndex((item) => item.id === id)
      const next = index < 0 ? [] : reviews.slice(index + 1)
      void prs.open(
        source.pr,
        next.flatMap((item) =>
          item.source.kind === "pr" ? item.source.pr : []
        ),
        props.onNavigate
      )
    }
  }
  const canApprove = ({ source }: WorkItem) =>
    source.kind === "task" &&
    source.job.status === "awaiting_approval" &&
    Boolean(writableActiveGraphTarget(graph())) &&
    source.job.kgId === graph().kgID
  const approve = async (item: WorkItem) => {
    if (item.source.kind !== "task" || !canApprove(item)) return
    const { id } = item.source.job
    if (approving().has(id)) return
    setApproving((prev) => new Set([...prev, id]))
    try {
      await approveJob(id)
    } catch (err) {
      notifyError(err, t, {
        operation: t(msg("Couldn't approve the task")),
        where: "Code › list",
      })
    } finally {
      setApproving((prev) => new Set([...prev].filter((job) => job !== id)))
    }
  }

  const isPinned = (item: WorkItem) => prefs().pinnedItems.includes(item.id)
  const actions: CodeWorkRowActions = {
    isSelected: ({ source }) => {
      switch (source.kind) {
        case "task":
          return selectedId() === source.job.id
        case "workflow":
          return source.tasks.some((job) => job.id === selectedId())
        case "pr":
          return (
            selectedPR() ===
            `${source.pr.repository}#${source.pr.number}`.toLowerCase()
          )
        case "session":
          return remote.activeThreadId() === source.row.threadId
        default:
          return remote.activeThreadId() === source.router.threadId
      }
    },
    isJobSelected: (job) => selectedId() === job.id,
    isPinned,
    canMove: (item) => isPinned(item) || prefs().listSort === "manual",
    canApprove: (item) =>
      canApprove(item) &&
      item.source.kind === "task" &&
      !approving().has(item.source.job.id),
    isBusy: ({ source }) => source.kind === "pr" && prs.openingId() !== null,
    open: openItem,
    openJob,
    togglePin: (item) =>
      setPrefs({
        pinnedItems: isPinned(item)
          ? prefs().pinnedItems.filter((id) => id !== item.id)
          : [...prefs().pinnedItems, item.id],
      }),
    move: (item, target) => {
      const pins = prefs().pinnedItems
      if (pins.includes(item.id) && pins.includes(target)) {
        setPrefs({ pinnedItems: moveWorkItem(pins, item.id, target) })
        return
      }
      if (prefs().listSort !== "manual") return
      // Place it among every row, so a filter hides rows without losing them.
      const order = prefs().itemOrder
      const all = sortWork(items(), "manual", order).map((row) => row.id)
      const known = new Set(all)
      setPrefs({
        itemOrder: [
          ...moveWorkItem(all, item.id, target),
          ...order.filter((id) => !known.has(id)),
        ].slice(0, MAX_ITEM_ORDER),
      })
    },
    approve: (item) => void approve(item),
  }

  /** "New task here" for a group: its project, its repository, or none. */
  const groupWorkspace = (group: CodeGroup<WorkItem>): string | CodeWorkspace =>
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

  const Rows = (rows: { items: readonly WorkItem[]; inProject?: boolean }) => (
    <For each={rows.items} keyed={(item) => item.id}>
      {(item, index) => (
        <CodeWorkRow
          item={item()}
          above={rows.items[index() - 1]?.id}
          below={rows.items[index() + 1]?.id}
          now={now()}
          inProject={rows.inProject}
          actions={actions}
        />
      )}
    </For>
  )

  const Group = (group: { label: string; items: readonly WorkItem[] }) => (
    <Show when={group.items.length > 0}>
      <section class="code-work-group" aria-label={group.label}>
        <h3 class="code-work-heading">
          {group.label} <span>{group.items.length}</span>
        </h3>
        <Rows items={group.items} />
      </section>
    </Show>
  )

  const hostCount = () => hosts.hosts()?.length ?? 0
  const MoreMenu = () => (
    <DropdownMenu modal={false} placement="bottom-end">
      <DropdownMenuTrigger
        class="studio-icon-button code-more"
        aria-label={t(msg("More in Code"))}
        title={t(msg("More in Code"))}
      >
        <BrandIcon name="more" size={18} />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="floating-menu portal-scope">
        <Show when={prs.enabled()}>
          <DropdownMenuItem onSelect={() => showPanel("pull-requests")}>
            <T>Pull request inbox</T>
          </DropdownMenuItem>
        </Show>
        <DropdownMenuItem onSelect={() => showPanel("computers")}>
          <T>Your computers</T>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => openWorkflow()}>
          <T>New workflow…</T>
        </DropdownMenuItem>
        <Show when={showTodos() && activeTodoRoute(graph())}>
          <DropdownMenuItem
            onSelect={() => {
              const url = activeTodoRoute(graph())
              if (url) window.location.assign(url)
            }}
          >
            <T>Open to-dos</T>
          </DropdownMenuItem>
        </Show>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const RepoMenu = (menu: {
    group: CodeGroup<WorkItem>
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
            <Show when={prefs().sort === "manual"}>
              <DropdownMenuItem onSelect={() => setPrefs({ sort: "recent" })}>
                <T>Sort projects by recent activity</T>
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

  const RepoSection = (section: {
    group: CodeGroup<WorkItem>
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
                <T>Nothing here yet.</T>
              </p>
            }
          >
            <Rows items={section.group.tasks} inProject />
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
  const Problem = (problem: { text: string; retry: () => void }) => (
    <p class="studio-sidebar-status" role="status">
      {problem.text}{" "}
      <button type="button" class="code-link" onClick={problem.retry}>
        <T>Retry</T>
      </button>
    </p>
  )
  const settling = () =>
    list.isLoading() ||
    remote.isPending() ||
    prs.isPending() ||
    !!pane.directory?.isPending?.()
  const failing = () => list.isError() || remote.query.isError || prs.isError()

  return (
    <nav class="code-panel" aria-label={t(msg("Code tasks"))}>
      <Show
        when={props.heading}
        fallback={
          <>
            <Show when={!props.hideHeading}>
              <h2 class="code-panel-title">
                <T>Code</T>
              </h2>
            </Show>
            <button
              type="button"
              class="code-new-task"
              onClick={() => newTask()}
              data-testid="code-panel-new-task"
            >
              <BrandIcon name="plus" size={16} />
              <T>New task</T>
            </button>
          </>
        }
      >
        <div class="code-panel-page-head">
          {props.heading}
          <MoreMenu />
        </div>
      </Show>
      <div class="code-search-row">
        <Search class="h-4 w-4 shrink-0" aria-hidden="true" />
        <input
          ref={search}
          type="search"
          value={filter().query}
          placeholder={t(msg("Search"))}
          aria-label={t(msg("Search code tasks"))}
          data-testid="code-task-search"
          onInput={(e) => setFilter({ query: e.currentTarget.value })}
        />
        <Show when={filter().query}>
          <button
            type="button"
            class="studio-icon-button"
            aria-label={t(msg("Clear search"))}
            onClick={(event) => {
              moveFocusFromPressed(event, { field: search })
              setFilter({ query: "" })
            }}
          >
            <X class="h-3 w-3" aria-hidden="true" />
          </button>
        </Show>
        <CodeWorkFilter
          sort={prefs().listSort}
          onSort={(listSort) => setPrefs({ listSort })}
          filter={filter()}
          onFilter={setFilter}
          projects={projectOptions()}
        />
      </div>
      <CodeFilterChips
        filter={filter()}
        onFilter={setFilter}
        projects={projectOptions()}
      />

      <Show when={list.isError()}>
        <Problem
          text={t(msg("Couldn't load your code tasks."))}
          retry={() => list.refetch()}
        />
      </Show>
      <Show when={remote.query.isError}>
        <Problem
          text={
            remote.rows().length > 0
              ? t(
                  msg(
                    "Couldn't refresh remote sessions. Showing their last known status."
                  )
                )
              : t(msg("Couldn't load remote sessions."))
          }
          retry={() => void remote.query.refetch()}
        />
      </Show>
      <Show when={prs.isError()}>
        <Problem
          text={t(msg("Couldn't load pull requests."))}
          retry={prs.refetch}
        />
      </Show>

      <Group label={t(msg("Pinned"))} items={split().pinned} />
      <Show when={prefs().listSort === "needs"}>
        <Group label={t(msg("Needs you"))} items={inState("needs")} />
        <Group label={t(msg("Working"))} items={inState("working")} />
        <Show when={inState("finished").length > 0}>
          <section class="code-work-group" aria-label={t(msg("Finished"))}>
            <h3 class="code-work-heading">
              <button
                type="button"
                aria-expanded={finishedOpen() ? "true" : "false"}
                onClick={() => setFinishedChoice(!finishedOpen())}
              >
                <T>Finished</T> <span>{inState("finished").length}</span>
                <BrandIcon name={finishedOpen() ? "up" : "down"} size={14} />
              </button>
            </h3>
            <Show when={finishedOpen()}>
              <Rows items={inState("finished")} />
            </Show>
          </section>
        </Show>
      </Show>
      <Show when={prefs().listSort === "recent"}>
        <Group label={t(msg("Most recent"))} items={split().rest} />
      </Show>
      <Show when={prefs().listSort === "manual"}>
        <Group label={t(msg("My order"))} items={split().rest} />
      </Show>
      <Show when={prefs().listSort === "project"}>
        <For each={shownGroups()} keyed={(group) => group.repo.key}>
          {(group) => (
            <RepoSection
              group={group()}
              index={movable().indexOf(group().repo.key)}
              count={movable().length}
            />
          )}
        </For>
        <Show
          when={groups().some((group) => !group.pinned && !group.tasks.length)}
        >
          <button
            type="button"
            class="code-link min-h-11"
            aria-expanded={showEmpty() ? "true" : "false"}
            onClick={() => setShowEmpty((v) => !v)}
          >
            {showEmpty()
              ? t(msg("Hide empty projects"))
              : t(msg("Show empty projects"))}
          </button>
        </Show>
      </Show>

      <Show when={filtered().length === 0}>
        <Show
          when={!settling()}
          fallback={
            <p class="studio-sidebar-status" role="status">
              <T>Loading your work…</T>
            </p>
          }
        >
          <Show
            when={isFiltered()}
            fallback={
              <Show when={!failing()}>
                <p class="studio-sidebar-status">
                  <T>Nothing here yet. Start a task and it shows up here.</T>
                </p>
              </Show>
            }
          >
            <p
              class="studio-sidebar-status"
              role="status"
              data-testid="code-filter-empty"
            >
              <T>Nothing matches.</T>{" "}
              <button
                type="button"
                class="code-link"
                data-testid="code-filter-reset"
                onClick={(event) => {
                  moveFocusFromPressed(event, { field: search })
                  setFilter(EMPTY_WORK_FILTER)
                }}
              >
                <T>Clear filters</T>
              </button>
            </p>
          </Show>
        </Show>
      </Show>
      <Show when={prs.enabled() && filter().kind === "pr"}>
        <button
          type="button"
          class="code-link min-h-11"
          onClick={() => showPanel("pull-requests")}
        >
          <T>Open the full pull request inbox</T>
        </button>
      </Show>

      <Show
        when={
          (filter().kind === "all" || filter().kind === "router") &&
          filter().where !== "computer" &&
          !filter().project
        }
      >
        <CodeRoutersSection
          onNavigate={props.onNavigate}
          searchQuery={() => filter().query}
        />
      </Show>
      <Show when={!props.heading}>
        <div class="code-panel-footer">
          <button
            type="button"
            class="code-computers"
            onClick={() => showPanel("computers")}
          >
            <Laptop class="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {hostCount() > 0
                ? t(msg("{{online}} of {{total}} computers online"), {
                    online: hosts.hosts()?.filter((h) => h.online).length ?? 0,
                    total: hostCount(),
                  })
                : t(msg("Your computers"))}
            </span>
          </button>
          <MoreMenu />
        </div>
      </Show>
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

import { clearQueue, queueIdentity, readQueue, saveQueue } from "./prQueue"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  Archive,
  ArchiveRestore,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  MessageSquare,
  RefreshCw,
  Search,
  X,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  GitHubPRConversationDeletedError,
  listPersonalPRConversations,
  listPersonalPullRequests,
  openPersonalPullRequest,
  type PersonalPullRequest,
  type PersonalPullRequestKind,
} from "@/api/github"
import { Button } from "@/components/ui/button"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useGitHubOAuth, useGitHubStatus } from "@/hooks/useGitHub"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { rememberPersonalPRThread } from "@/lib/codeThreads"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import {
  type PersonalPRVisualState,
  resolvePersonalPRVisualState,
} from "./usePersonalPRConversation"
import type { JSX } from "@solidjs/web"

function formatRelativeAge(
  iso: string | undefined,
  t: ReturnType<typeof useT>
): string {
  if (!iso) return ""
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ""
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (diffSec < 60) return t(msg("just now"))
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return t(msg("{{count}}m ago"), { count: diffMin })
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return t(msg("{{count}}h ago"), { count: diffHr })
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 30) return t(msg("{{count}}d ago"), { count: diffDay })
  const diffMo = Math.floor(diffDay / 30)
  if (diffMo < 12) return t(msg("{{count}}mo ago"), { count: diffMo })
  return t(msg("{{count}}y ago"), { count: Math.floor(diffMo / 12) })
}

function PRRowStateIcon(props: { state: PersonalPRVisualState }) {
  return (
    <span class="personal-prs-state-icon" data-pr-state={props.state}>
      <Switch>
        <Match when={props.state === "merged"}>
          <GitMerge class="h-4 w-4" aria-hidden="true" />
        </Match>
        <Match when={props.state === "closed"}>
          <GitPullRequestClosed class="h-4 w-4" aria-hidden="true" />
        </Match>
        <Match when={props.state === "draft"}>
          <GitPullRequestDraft class="h-4 w-4" aria-hidden="true" />
        </Match>
        <Match when={props.state === "open"}>
          <GitPullRequest class="h-4 w-4" aria-hidden="true" />
        </Match>
      </Switch>
    </span>
  )
}

function matchesFilter(pr: PersonalPullRequest, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (pr.title.toLowerCase().includes(q)) return true
  if (pr.repository.toLowerCase().includes(q)) return true
  if (`#${pr.number}`.includes(q) || String(pr.number) === q) return true
  if (pr.author?.login.toLowerCase().includes(q)) return true
  if (pr.labels?.some((l) => l.name.toLowerCase().includes(q))) return true
  return false
}

function PRListItem(props: {
  pr: PersonalPullRequest
  kind: PersonalPullRequestKind | "conversations" | "archived"
  opening: number | string | null
  archiving: boolean
  onOpen: (pr: PersonalPullRequest) => void
  onToggleArchive: (pr: PersonalPullRequest) => void
}): JSX.Element {
  const t = useT()
  const visualState = () => resolvePersonalPRVisualState(props.pr)
  const hasDiff = () =>
    (props.pr.additions ?? 0) > 0 || (props.pr.deletions ?? 0) > 0
  const updatedAge = () => formatRelativeAge(props.pr.updatedAt, t)
  const labels = () => (props.pr.labels ?? []).slice(0, 3)
  const isOpeningThis = () => props.opening === props.pr.id
  const safeUrl = () =>
    props.pr.url && props.pr.url.startsWith("https://github.com/")
      ? props.pr.url
      : null

  return (
    <li class="personal-prs-item">
      <button
        type="button"
        class="personal-prs-row"
        disabled={props.opening !== null}
        onClick={() => props.onOpen(props.pr)}
      >
        <PRRowStateIcon state={visualState()} />
        <span class="personal-prs-row-body">
          <span class="personal-prs-title-line">
            <span class="personal-prs-title">{props.pr.title}</span>
            <Show when={props.pr.draft && visualState() === "draft"}>
              <span class="personal-prs-draft-tag">
                <T>Draft</T>
              </span>
            </Show>
            <Show when={labels().length > 0}>
              <span class="personal-prs-labels">
                <For each={labels()}>
                  {(label) => (
                    <span
                      class="personal-prs-label"
                      style={
                        label.color
                          ? {
                              "--pr-label-color": `#${label.color}`,
                            }
                          : undefined
                      }
                    >
                      {label.name}
                    </span>
                  )}
                </For>
              </span>
            </Show>
          </span>
          <span class="personal-prs-meta">
            <span class="personal-prs-repo">
              {props.pr.repository} #{props.pr.number}
            </span>
            <Show when={props.pr.author?.login}>
              {(login) => <span>@{login()}</span>}
            </Show>
            <Show when={props.pr.state}>
              <span>
                <Show
                  when={props.pr.state === "merged"}
                  fallback={
                    <Show
                      when={props.pr.state === "closed"}
                      fallback={<T>Open</T>}
                    >
                      <T>Closed</T>
                    </Show>
                  }
                >
                  <T>Merged</T>
                </Show>
              </span>
            </Show>
            <Show when={hasDiff()}>
              <span class="personal-pr-diffstat">
                <span class="personal-pr-diff-add">
                  +{props.pr.additions ?? 0}
                </span>{" "}
                <span class="personal-pr-diff-del">
                  -{props.pr.deletions ?? 0}
                </span>
              </span>
            </Show>
            <Show when={(props.pr.comments ?? 0) > 0}>
              <span class="personal-prs-comments">
                <MessageSquare class="h-3 w-3" aria-hidden="true" />
                {props.pr.comments}
              </span>
            </Show>
            <Show when={updatedAge()}>
              <span>{updatedAge()}</span>
            </Show>
            <Show when={isOpeningThis()}>
              <span class="personal-prs-opening-inline">
                <T>Opening…</T>
              </span>
            </Show>
          </span>
        </span>
      </button>
      <div class="personal-prs-row-actions">
        <Show when={safeUrl()}>
          {(url) => (
            <a
              class="personal-prs-icon-link"
              href={url()}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t(msg("Open #{{number}} on GitHub"), {
                number: props.pr.number,
              })}
              title={t(msg("Open on GitHub"))}
            >
              <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
        </Show>
        <Show
          when={
            (props.kind === "conversations" || props.kind === "archived") &&
            typeof props.pr.id === "string"
          }
        >
          <Button
            variant="outline"
            size="sm"
            disabled={props.archiving}
            onClick={() => props.onToggleArchive(props.pr)}
            aria-label={
              props.kind === "archived"
                ? t(msg("Restore {{title}}"), {
                    title: props.pr.title,
                  })
                : t(msg("Archive {{title}}"), {
                    title: props.pr.title,
                  })
            }
          >
            <Show
              when={props.kind === "archived"}
              fallback={
                <>
                  <Archive class="h-3.5 w-3.5" aria-hidden="true" />
                  <T>Archive</T>
                </>
              }
            >
              <ArchiveRestore class="h-3.5 w-3.5" aria-hidden="true" />
              <T>Restore</T>
            </Show>
          </Button>
        </Show>
      </div>
    </li>
  )
}

/** Personal GitHub results are kept separate from the current Code workspace. */
export function PersonalPullRequests(): JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const { user, accountScopedStateVersion } = useAuth()
  const graph = useActiveGraphState()
  const surfaces = useSurfaceCoordinator()
  const threads = useThreads()
  const status = useGitHubStatus()
  const oauth = useGitHubOAuth()
  const connection = createMemo(() => {
    void user()?.uid
    void accountScopedStateVersion()
    void status.dataUpdatedAt
    if (status.status !== "success" || status.isPlaceholderData) return null
    const data = untrackedQueryData(status)
    return data?.connected && !data.reauthorizationRequired
      ? (data.connection ?? null)
      : null
  })
  const needsReauth = () => {
    void user()?.uid
    void accountScopedStateVersion()
    void status.dataUpdatedAt
    if (status.status !== "success" || status.isPlaceholderData) return false
    return Boolean(untrackedQueryData(status)?.reauthorizationRequired)
  }
  const identity = () =>
    queueIdentity(user()?.uid, accountScopedStateVersion(), connection())
  const saved = readQueue(queryClient, identity())
  let inbox: HTMLElement | undefined
  let restore = saved
  const [focused, setFocused] = createSignal(saved?.focused ?? false)
  const [peopleOnly, setPeopleOnly] = createSignal(saved?.peopleOnly ?? false)
  const [kind, setKind] = createSignal<
    PersonalPullRequestKind | "conversations" | "archived"
  >(saved?.kind ?? "review-requested")
  const [page, setPage] = createSignal(saved?.page ?? 1)
  const [filter, setFilter] = createSignal(saved?.filter ?? "")
  const [refreshing, setRefreshing] = createSignal(false)
  const [opening, setOpening] = createSignal<number | string | null>(null)
  const [openError, setOpenError] = createSignal(false)
  const [archiveError, setArchiveError] = createSignal(false)
  const [archiving, setArchiving] = createSignal(false)
  const [deleted, setDeleted] = createSignal<{
    pr: PersonalPullRequest
    uid: string
    version: number
    actor: number
    connectionId: string | undefined
  } | null>(null)
  createEffect(
    () =>
      [
        user()?.uid,
        accountScopedStateVersion(),
        connection()?.id,
        connection()?.githubUserId,
      ] as const,
    (identity, previous) => {
      if (!previous || identity.every((value, i) => value === previous[i]))
        return
      const last = readQueue(
        queryClient,
        queueIdentity(
          identity[0],
          identity[1],
          identity[3]
            ? { id: identity[2], githubUserId: identity[3] }
            : undefined
        )
      )
      if (last && !previous[3]) {
        restore = last
        setPage(last.page)
        setFilter(last.filter)
        setKind(last.kind)
        setPeopleOnly(last.peopleOnly)
        setFocused(last.focused ?? false)
        return
      }
      clearQueue(queryClient)
      restore = undefined
      setFocused(false)
      setPeopleOnly(false)
      setKind("review-requested")
      setPage(1)
      setFilter("")
      setOpenError(false)
      setArchiveError(false)
      setDeleted(null)
    }
  )
  const deletedCurrent = () => {
    const saved = deleted()
    return saved &&
      saved.uid === user()?.uid &&
      saved.version === accountScopedStateVersion() &&
      saved.actor === connection()?.githubUserId &&
      saved.connectionId === connection()?.id &&
      graph().status === "main"
      ? saved
      : null
  }
  const query = useQuery(() => {
    const uid = user()?.uid ?? ""
    const version = accountScopedStateVersion()
    const actor = connection()?.githubUserId
    const connectionId = connection()?.id
    const selectedKind = kind()
    const selectedPage = page()
    return {
      queryKey: [
        "personal-github-prs",
        uid,
        version,
        connectionId,
        actor,
        selectedKind,
        selectedPage,
      ],
      queryFn: async () => ({
        uid,
        version,
        connectionId,
        actor,
        kind: selectedKind,
        page: selectedPage,
        data: await (selectedKind === "conversations" ||
        selectedKind === "archived"
          ? listPersonalPRConversations(
              uid,
              selectedPage,
              selectedKind === "archived"
            )
          : listPersonalPullRequests(uid, selectedKind, selectedPage)),
      }),
      enabled: !!uid && !!actor && graph().status === "main",
      retry: false,
      staleTime: 30_000,
    }
  })
  const result = () => {
    // Query payloads are read untracked to avoid detaching the chat boundary;
    // also track every key field so equal cache timestamps cannot keep an old
    // account or page on screen after a switch.
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    const connectionId = connection()?.id
    const actor = connection()?.githubUserId
    const selectedKind = kind()
    const selectedPage = page()
    void query.dataUpdatedAt
    const cached =
      query.status === "success" ? untrackedQueryData(query) : undefined
    if (
      !cached ||
      cached.uid !== uid ||
      cached.version !== version ||
      cached.connectionId !== connectionId ||
      cached.actor !== actor ||
      cached.kind !== selectedKind ||
      cached.page !== selectedPage
    )
      return undefined
    return cached.data
  }
  const allItems = () => result()?.items ?? []
  createEffect(
    () => result()?.items.length,
    (count) => {
      if (!count || restore === undefined) return
      const { top, listTop, settledTop } = restore
      restore = undefined
      const frame = requestAnimationFrame(() => {
        const host = inbox?.closest(".code-surface-main")
        if (host) host.scrollTop = top
        const list = inbox?.querySelector(".personal-prs-list")
        if (list) list.scrollTop = listTop
        const settled = inbox?.querySelectorAll(".personal-prs-list")[1]
        if (settled) settled.scrollTop = settledTop ?? 0
      })
      return () => cancelAnimationFrame(frame)
    }
  )
  const filteredItems = () => {
    const q = filter()
    return allItems().filter(
      (pr) =>
        matchesFilter(pr, q) &&
        (kind() !== "review-requested" ||
          !peopleOnly() ||
          !/(?:\[bot\]$|^dependabot$)/i.test(pr.author?.login ?? ""))
    )
  }
  const conversationGroups = () => {
    const list = filteredItems()
    if (kind() !== "conversations") {
      return { active: list, settled: [] as PersonalPullRequest[] }
    }
    const active: PersonalPullRequest[] = []
    const settled: PersonalPullRequest[] = []
    for (const item of list) {
      if (item.state === "merged" || item.state === "closed") {
        settled.push(item)
      } else {
        active.push(item)
      }
    }
    return { active, settled }
  }
  const refreshList = async () => {
    if (refreshing()) return
    setRefreshing(true)
    try {
      await query.refetch()
    } finally {
      setRefreshing(false)
    }
  }
  const selectKind = (
    next: PersonalPullRequestKind | "conversations" | "archived"
  ) => {
    setPage(1)
    setFilter("")
    setPeopleOnly(false)
    setKind(next)
    setOpenError(false)
    setArchiveError(false)
    setDeleted(null)
  }
  const toggleArchive = async (pr: PersonalPullRequest) => {
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    const selectedKind = kind()
    if (
      !uid ||
      typeof pr.id !== "string" ||
      archiving() ||
      graph().status !== "main"
    )
      return
    setArchiving(true)
    setArchiveError(false)
    try {
      await threads.updateThread(
        pr.id,
        selectedKind === "archived"
          ? { status: "active" }
          : { status: "archived", pinned: false }
      )
      if (user()?.uid === uid && accountScopedStateVersion() === version) {
        if (page() > 1 && (result()?.items.length ?? 0) <= 1) setPage(1)
        await queryClient.invalidateQueries({
          queryKey: ["personal-github-prs", uid],
        })
      }
    } catch {
      if (user()?.uid === uid && accountScopedStateVersion() === version)
        setArchiveError(true)
    } finally {
      setArchiving(false)
    }
  }
  const open = async (pr: PersonalPullRequest, startNew = false) => {
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    const actor = connection()?.githubUserId
    const connectionId = connection()?.id
    const selectedKind = kind()
    const selectedPage = page()
    const selectedFilter = filter(),
      selectedPeople = peopleOnly()
    if (!uid || !actor || graph().status !== "main" || opening() !== null)
      return
    if (startNew && deletedCurrent()?.pr !== pr) return
    if (!startNew) setDeleted(null)
    setOpening(pr.id)
    setOpenError(false)
    try {
      const opened = await openPersonalPullRequest(uid, pr, startNew)
      if (startNew) setDeleted(null)
      if (
        user()?.uid !== uid ||
        accountScopedStateVersion() !== version ||
        graph().status !== "main" ||
        kind() !== selectedKind ||
        page() !== selectedPage ||
        filter() !== selectedFilter ||
        peopleOnly() !== selectedPeople ||
        connection()?.id !== connectionId ||
        connection()?.githubUserId !== actor ||
        opened.actor.id !== actor
      )
        return
      setDeleted(null)
      rememberPersonalPRThread(uid, opened.threadId, {
        repository: opened.pullRequest?.repository ?? pr.repository,
        number: opened.pullRequest?.number ?? pr.number,
        title: opened.pullRequest?.title ?? pr.title,
        url:
          opened.pullRequest?.url ??
          pr.url ??
          `https://github.com/${pr.repository}/pull/${pr.number}`,
        state: opened.pullRequest?.mergedAt
          ? "merged"
          : (opened.pullRequest?.state ?? pr.state),
        draft: opened.pullRequest?.draft ?? pr.draft,
        authorLogin: opened.pullRequest?.author?.login ?? pr.author?.login,
        baseRef: opened.pullRequest?.baseRef ?? pr.baseRef,
        headRef: opened.pullRequest?.headRef ?? pr.headRef,
        headSha: opened.pullRequest?.headSha ?? pr.headSha,
        additions: opened.pullRequest?.additions ?? pr.additions,
        deletions: opened.pullRequest?.deletions ?? pr.deletions,
        changedFiles: opened.pullRequest?.changedFiles ?? pr.changedFiles,
      })
      const groups = conversationGroups()
      const items = [...groups.active, ...groups.settled]
      const index = items.findIndex((item) => item.id === pr.id)
      const remaining =
        index < 0
          ? []
          : items.slice(index + 1).map((item) => ({
              id: item.id,
              repository: item.repository,
              number: item.number,
              title: item.title,
              url: item.url,
              updatedAt: item.updatedAt,
            }))
      saveQueue(queryClient, {
        identity: identity(),
        kind: selectedKind,
        filter: filter(),
        page: selectedPage,
        peopleOnly: peopleOnly(),
        focused: focused(),
        threadId: opened.threadId,
        settledTop:
          inbox?.querySelectorAll(".personal-prs-list")[1]?.scrollTop ?? 0,
        listTop: inbox?.querySelector(".personal-prs-list")?.scrollTop ?? 0,
        top: inbox?.closest(".code-surface-main")?.scrollTop ?? 0,
        remaining,
      })
      if (opened.pullRequest)
        queryClient.setQueryData(
          [
            "personal-github-pr-conversation",
            uid,
            version,
            connectionId,
            actor,
            opened.threadId,
          ],
          {
            uid,
            version,
            connectionId,
            actor,
            threadId: opened.threadId,
            data: opened,
          }
        )
      surfaces.openThread(opened.threadId)
    } catch (err) {
      if (
        user()?.uid === uid &&
        accountScopedStateVersion() === version &&
        kind() === selectedKind &&
        page() === selectedPage &&
        connection()?.id === connectionId &&
        connection()?.githubUserId === actor &&
        graph().status === "main"
      ) {
        if (!startNew && err instanceof GitHubPRConversationDeletedError) {
          setDeleted({ pr, uid, version, actor, connectionId })
        } else {
          setOpenError(true)
        }
      }
    } finally {
      setOpening(null)
    }
  }

  return (
    <section
      ref={inbox}
      class="personal-prs"
      data-focused={focused() ? "true" : undefined}
      aria-labelledby="personal-prs-title"
    >
      <div class="personal-prs-heading">
        <div class="personal-prs-heading-copy">
          <h2 id="personal-prs-title">
            <T>Pull requests</T>
          </h2>
          <p>
            <T>
              Review and discuss your GitHub pull requests in Personal Space.
            </T>
          </p>
        </div>
        <Show when={graph().status === "main" && connection()}>
          <div class="personal-prs-heading-meta">
            <button
              type="button"
              class="code-link pr-expand"
              aria-pressed={focused() ? "true" : "false"}
              onClick={() => setFocused(!focused())}
            >
              <Show when={focused()} fallback={<T>Expand inbox</T>}>
                <T>Show tasks</T>
              </Show>
            </button>
            <Show when={connection()?.githubLogin}>
              {(login) => (
                <span class="personal-prs-account">
                  {t(msg("Connected as {{login}}"), { login: login() })}
                </span>
              )}
            </Show>
            <button
              type="button"
              class="personal-prs-refresh"
              aria-label={t(msg("Refresh pull requests"))}
              title={t(msg("Refresh pull requests"))}
              disabled={refreshing()}
              onClick={() => void refreshList()}
            >
              <RefreshCw
                class={
                  refreshing() ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"
                }
                aria-hidden="true"
              />
            </button>
          </div>
        </Show>
      </div>
      <Show
        when={graph().status === "main"}
        fallback={
          <div class="personal-prs-callout">
            <p class="personal-prs-message">
              <T>Switch to Personal Space to see your pull requests.</T>
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveGraphAlias("main")}
            >
              <T>Switch to Personal Space</T>
            </Button>
          </div>
        }
      >
        <Show
          when={connection()}
          fallback={
            <div class="personal-prs-callout">
              <p class="personal-prs-message">
                <Show
                  when={needsReauth()}
                  fallback={
                    <T>
                      Connect GitHub to review and discuss your pull requests
                      here.
                    </T>
                  }
                >
                  <T>
                    Reconnect GitHub to refresh access to your pull requests.
                  </T>
                </Show>
              </p>
              <Button
                variant="outline"
                size="sm"
                disabled={oauth.isConnecting()}
                onClick={() => void oauth.connect()}
              >
                <Show when={needsReauth()} fallback={<T>Connect GitHub</T>}>
                  <T>Reconnect GitHub</T>
                </Show>
              </Button>
            </div>
          }
        >
          <div class="personal-prs-bar">
            <div
              class="personal-prs-tabs"
              role="group"
              aria-label={t(msg("Pull request list"))}
            >
              <button
                type="button"
                aria-pressed={kind() === "review-requested" ? "true" : "false"}
                onClick={() => selectKind("review-requested")}
              >
                <T>Needs your review</T>
              </button>
              <button
                type="button"
                aria-pressed={kind() === "authored" ? "true" : "false"}
                onClick={() => selectKind("authored")}
              >
                <T>Your pull requests</T>
              </button>
              <button
                type="button"
                aria-pressed={kind() === "conversations" ? "true" : "false"}
                onClick={() => selectKind("conversations")}
              >
                <T>Conversations</T>
              </button>
              <button
                type="button"
                aria-pressed={kind() === "archived" ? "true" : "false"}
                onClick={() => selectKind("archived")}
              >
                <T>Archived</T>
              </button>
            </div>
          </div>
          <Show when={kind() === "conversations"}>
            <p class="personal-prs-message">
              <T>
                PR conversations you've opened in Ditto, with current GitHub
                access checked.
              </T>
            </p>
          </Show>
          <Show
            when={!query.isPending && (query.isError || !!result())}
            fallback={
              <p class="personal-prs-message" role="status">
                <T>Loading pull requests…</T>
              </p>
            }
          >
            <Show
              when={!query.isError}
              fallback={
                <div class="personal-prs-callout" role="alert">
                  <p class="personal-prs-message">
                    <T>Couldn't load pull requests.</T>
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void query.refetch()}
                  >
                    <T>Try again</T>
                  </Button>
                </div>
              }
            >
              <Show
                when={allItems().length > 0}
                fallback={
                  <p class="personal-prs-message">
                    <Show
                      when={kind() === "conversations" || kind() === "archived"}
                      fallback={
                        <T>
                          No open pull requests in this list. Only repositories
                          accessible to your GitHub connection appear here.
                        </T>
                      }
                    >
                      <T>No available conversations on this page.</T>
                    </Show>
                  </p>
                }
              >
                <div class="pr-filters">
                  <div class="personal-prs-filter">
                    <Search
                      class="personal-prs-filter-icon h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      class="personal-prs-filter-input"
                      value={filter()}
                      onInput={(e) => setFilter(e.currentTarget.value)}
                      placeholder={t(msg("Filter by title, repo, or author…"))}
                      aria-label={t(msg("Filter pull requests"))}
                    />
                    <Show when={filter().length > 0}>
                      <button
                        type="button"
                        class="personal-prs-filter-clear"
                        aria-label={t(msg("Clear filter"))}
                        onClick={() => setFilter("")}
                      >
                        <X class="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </Show>
                  </div>
                  <Show when={kind() === "review-requested"}>
                    <button
                      type="button"
                      class="code-task-bar-button"
                      aria-pressed={peopleOnly() ? "true" : "false"}
                      onClick={() => setPeopleOnly((v) => !v)}
                    >
                      {peopleOnly() ? t(msg("Show bots")) : t(msg("Hide bots"))}
                    </button>
                  </Show>
                </div>
                <Show
                  when={filteredItems().length > 0}
                  fallback={
                    <p class="personal-prs-message">
                      <Show
                        when={page() > 1 || result()?.hasMore}
                        fallback={<T>No pull requests match that filter.</T>}
                      >
                        <T>No pull requests on this page match that filter.</T>
                      </Show>
                    </p>
                  }
                >
                  <Show
                    when={
                      kind() === "conversations" &&
                      conversationGroups().settled.length > 0
                    }
                    fallback={
                      <ul class="personal-prs-list">
                        <For each={filteredItems()}>
                          {(pr) => (
                            <PRListItem
                              pr={pr}
                              kind={kind()}
                              opening={opening()}
                              archiving={archiving()}
                              onOpen={(item) => void open(item)}
                              onToggleArchive={(item) =>
                                void toggleArchive(item)
                              }
                            />
                          )}
                        </For>
                      </ul>
                    }
                  >
                    <Show when={conversationGroups().active.length > 0}>
                      <ul class="personal-prs-list">
                        <For each={conversationGroups().active}>
                          {(pr) => (
                            <PRListItem
                              pr={pr}
                              kind={kind()}
                              opening={opening()}
                              archiving={archiving()}
                              onOpen={(item) => void open(item)}
                              onToggleArchive={(item) =>
                                void toggleArchive(item)
                              }
                            />
                          )}
                        </For>
                      </ul>
                    </Show>
                    <div class="personal-prs-subsection">
                      <h3 class="personal-prs-subsection-title">
                        <T>Settled</T>
                      </h3>
                      <ul class="personal-prs-list">
                        <For each={conversationGroups().settled}>
                          {(pr) => (
                            <PRListItem
                              pr={pr}
                              kind={kind()}
                              opening={opening()}
                              archiving={archiving()}
                              onOpen={(item) => void open(item)}
                              onToggleArchive={(item) =>
                                void toggleArchive(item)
                              }
                            />
                          )}
                        </For>
                      </ul>
                    </div>
                  </Show>
                </Show>
              </Show>
              <Show when={result()?.incomplete}>
                <p class="personal-prs-message">
                  <Show
                    when={kind() === "conversations" || kind() === "archived"}
                    fallback={
                      <T>
                        GitHub couldn't complete this search. Some pull requests
                        may be missing.
                      </T>
                    }
                  >
                    <T>
                      Some conversations couldn't be checked. They may be
                      temporarily unavailable or you may no longer have access.
                    </T>
                  </Show>
                </p>
              </Show>
              <Show when={page() > 1 || result()?.hasMore}>
                <div class="personal-prs-pagination">
                  <Button
                    variant="outline"
                    disabled={page() <= 1}
                    onClick={() => {
                      setOpenError(false)
                      setDeleted(null)
                      setPage(page() - 1)
                    }}
                  >
                    <T>Previous</T>
                  </Button>
                  <span>{page()}</span>
                  <Button
                    variant="outline"
                    disabled={!result()?.hasMore}
                    onClick={() => {
                      setOpenError(false)
                      setDeleted(null)
                      setPage(page() + 1)
                    }}
                  >
                    <T>Next</T>
                  </Button>
                </div>
              </Show>
            </Show>
          </Show>
          <Show when={opening() !== null}>
            <p class="personal-prs-message" role="status">
              <T>Opening conversation…</T>
            </p>
          </Show>
          <Show when={openError()}>
            <p class="personal-prs-message" role="alert">
              <T>
                Couldn't open this pull request. Check your GitHub access and
                try again.
              </T>
            </p>
          </Show>
          <Show when={archiveError()}>
            <p class="personal-prs-message" role="alert">
              <T>Couldn't update this conversation. Try again.</T>
            </p>
          </Show>
          <Show when={deletedCurrent()}>
            {(saved) => (
              <div class="personal-prs-callout" role="status">
                <p class="personal-prs-message">
                  <T>
                    This conversation was deleted. A new conversation won't
                    restore deleted history.
                  </T>
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={opening() !== null}
                  onClick={() => void open(saved().pr, true)}
                >
                  <T>Start a new conversation</T>
                </Button>
              </div>
            )}
          </Show>
        </Show>
      </Show>
    </section>
  )
}

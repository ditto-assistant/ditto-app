import { useCachedFeature } from "@/hooks/useFeatures"
import "./Code.css"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import "./PRPanel.css"
import { NextPR } from "./NextPR"
import { queueIdentity, readQueue } from "./prQueue"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Archive,
  ArchiveRestore,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  ListTodo,
  RefreshCw,
} from "lucide-solid"
import {
  createMemo,
  createSignal,
  lazy,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { GitHubPRConversationDeletedError } from "@/api/github"
import { BrandIcon } from "@/components/shell/Brand"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useGitHubOAuth } from "@/hooks/useGitHub"
import { requestCode } from "@/hooks/useHomeScreen"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { toast } from "@/lib/toast"
import { deletedChatMessage } from "@/lib/deletedChats"
import {
  type PersonalPRVisualState,
  resolvePersonalPRVisualState,
  usePersonalPRConversation,
} from "./usePersonalPRConversation"
import type { JSX } from "@solidjs/web"

const PRPanel = lazy(() => import("./PRPanel"), { export: "PRPanel" })

function PRStateIcon(props: { state: PersonalPRVisualState; size?: number }) {
  const cls = () =>
    props.size === 16 ? "h-4 w-4 shrink-0" : "h-3.5 w-3.5 shrink-0"
  return (
    <Switch>
      <Match when={props.state === "merged"}>
        <GitMerge class={cls()} aria-hidden="true" />
      </Match>
      <Match when={props.state === "closed"}>
        <GitPullRequestClosed class={cls()} aria-hidden="true" />
      </Match>
      <Match when={props.state === "draft"}>
        <GitPullRequestDraft class={cls()} aria-hidden="true" />
      </Match>
      <Match when={props.state === "open"}>
        <GitPullRequest class={cls()} aria-hidden="true" />
      </Match>
    </Switch>
  )
}

/**
 * Strip above a personal PR review conversation: back to Code, live GitHub PR
 * title/status/branches/diff stats/head SHA, refresh, Open on GitHub, and
 * archive/restore. Shares the calm hairline grammar of CodeTaskBar.
 */
export function PersonalPRBar(props: {
  threadId: string
  reviewing?: boolean
}): JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const { user, accountScopedStateVersion } = useAuth()
  const graph = useActiveGraphState()
  const showTodos = useCachedFeature("todo_boards")
  const threads = useThreads()
  const oauth = useGitHubOAuth()
  const { githubStatusResolved, connection, query, detail, summary, refetch } =
    usePersonalPRConversation(() => props.threadId)
  const [archiving, setArchiving] = createSignal(false)

  const session = createMemo(() =>
    threads.sessions().find((s) => s.id === props.threadId)
  )
  const isArchived = () => session()?.status === "archived"

  const pr = createMemo(() => {
    const live = detail()?.pullRequest
    if (live) {
      return {
        title: live.title,
        repository: live.repository,
        number: live.number,
        url:
          live.url ||
          `https://github.com/${live.repository}/pull/${live.number}`,
        visualState: resolvePersonalPRVisualState(live),
        authorLogin: live.author?.login ?? "",
        baseRef: live.baseRef ?? "",
        headRef: live.headRef ?? "",
        headSha: live.headSha,
        additions: live.additions ?? 0,
        deletions: live.deletions ?? 0,
        changedFiles: live.changedFiles ?? 0,
      }
    }
    const cached = summary()
    if (cached) {
      return {
        title: cached.title,
        repository: cached.repository,
        number: cached.number,
        url:
          cached.url ||
          `https://github.com/${cached.repository}/pull/${cached.number}`,
        visualState: resolvePersonalPRVisualState(cached),
        authorLogin: cached.authorLogin ?? "",
        baseRef: cached.baseRef ?? "",
        headRef: cached.headRef ?? "",
        headSha: cached.headSha ?? "",
        additions: cached.additions ?? 0,
        deletions: cached.deletions ?? 0,
        changedFiles: cached.changedFiles ?? 0,
      }
    }
    return null
  })

  const stateLabel = () => {
    switch (pr()?.visualState) {
      case "merged":
        return t(msg("Merged"))
      case "closed":
        return t(msg("Closed"))
      case "draft":
        return t(msg("Draft"))
      default:
        return t(msg("Open"))
    }
  }

  const back = () => {
    // ChatFeed clears the active PR when the surface actually changes.
    // Clearing it here invalidates every mounted card before navigation.
    requestCode()
  }

  const toggleArchive = async () => {
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    if (!uid || archiving() || graph().status !== "main") return
    setArchiving(true)
    const nextArchived = !isArchived()
    try {
      await threads.updateThread(
        props.threadId,
        nextArchived
          ? { status: "archived", pinned: false }
          : { status: "active" }
      )
      if (user()?.uid !== uid || accountScopedStateVersion() !== version) return
      await queryClient.invalidateQueries({
        queryKey: ["personal-github-prs", uid],
      })
      if (user()?.uid !== uid || accountScopedStateVersion() !== version) return
      toast.success(
        nextArchived
          ? t(msg("PR conversation archived"))
          : t(msg("PR conversation restored"))
      )
    } catch (error) {
      if (user()?.uid === uid && accountScopedStateVersion() === version) {
        toast.error(
          t(
            deletedChatMessage(error) ??
              msg("Couldn't update this conversation. Try again.")
          )
        )
      }
    } finally {
      setArchiving(false)
    }
  }

  const shortSha = () => {
    const sha = pr()?.headSha ?? ""
    return sha.length >= 7 ? sha.slice(0, 7) : ""
  }

  const hasDiffStats = () => {
    const item = pr()
    return (
      !!item &&
      (item.changedFiles > 0 || item.additions > 0 || item.deletions > 0)
    )
  }

  return (
    <div class="code-task-bar personal-pr-bar" data-testid="personal-pr-bar">
      <button
        type="button"
        class="studio-icon-button"
        aria-label={t(msg("Back to Code"))}
        title={t(msg("Back to Code"))}
        onClick={back}
      >
        <BrandIcon name="back" />
      </button>

      <div class="code-task-bar-heading">
        <div class="personal-pr-bar-title-row">
          <Show when={pr()}>
            {(current) => (
              <span
                class="personal-pr-status-pill"
                data-pr-state={current().visualState}
              >
                <PRStateIcon state={current().visualState} />
                <span>{stateLabel()}</span>
              </span>
            )}
          </Show>
          <strong
            class="code-task-bar-title"
            title={pr()?.title ?? session()?.title ?? t(msg("Pull request"))}
          >
            {pr()?.title ?? session()?.title ?? t(msg("Pull request"))}
          </strong>
        </div>

        <div class="code-task-bar-meta">
          <Show when={pr()}>
            {(current) => (
              <>
                <span class="personal-pr-bar-repo">
                  {current().repository} #{current().number}
                </span>
                <Show when={current().authorLogin}>
                  <span>@{current().authorLogin}</span>
                </Show>
                <Show when={current().headRef && current().baseRef}>
                  <span
                    class="personal-pr-bar-branches"
                    title={`${current().headRef} → ${current().baseRef}`}
                  >
                    {current().headRef} → {current().baseRef}
                  </span>
                </Show>
                <Show when={hasDiffStats()}>
                  <span class="personal-pr-diffstat">
                    <span class="personal-pr-diffstat-add">
                      +{current().additions}
                    </span>{" "}
                    <span class="personal-pr-diffstat-del">
                      -{current().deletions}
                    </span>
                    <Show when={current().changedFiles > 0}>
                      {" · "}
                      {current().changedFiles === 1
                        ? t(msg("1 file"))
                        : t(msg("{{count}} files"), {
                            count: current().changedFiles,
                          })}
                    </Show>
                  </span>
                </Show>
                <Show when={shortSha()}>
                  {(sha) => (
                    <code class="personal-pr-sha" title={current().headSha}>
                      {sha()}
                    </code>
                  )}
                </Show>
              </>
            )}
          </Show>
          <Show
            when={!pr() && query.isPending && query.fetchStatus === "fetching"}
          >
            <span>
              <T>Loading pull request…</T>
            </span>
          </Show>
          <Show
            when={!pr() && query.isPending && query.fetchStatus === "paused"}
          >
            <span>
              <T>Waiting for a network connection…</T>
            </span>
          </Show>
        </div>
      </div>

      <div class="code-task-bar-actions">
        <Show
          when={
            graph().status === "main" &&
            readQueue(
              queryClient,
              queueIdentity(
                user()?.uid,
                accountScopedStateVersion(),
                connection()
              )
            )?.threadId === props.threadId &&
            connection()
          }
        >
          {(conn) => <NextPR threadId={props.threadId} connection={conn()} />}
        </Show>
        <Show when={connection() && graph().status === "main"}>
          <button
            type="button"
            class="studio-icon-button"
            aria-label={t(msg("Refresh pull request"))}
            title={t(msg("Refresh pull request"))}
            disabled={query.isFetching}
            onClick={() => void refetch()}
            data-testid="personal-pr-bar-refresh"
          >
            <RefreshCw
              class={query.isFetching ? "h-4 w-4 animate-spin" : "h-4 w-4"}
              aria-hidden="true"
            />
          </button>
        </Show>
        <Show when={showTodos() && graph().status === "main" && pr()}>
          {(pull) => (
            <a
              href={`/todos?pull=${encodeURIComponent(pull().repository + "/" + pull().number)}`}
              class="studio-icon-button"
              title={t(msg("Track this pull request"))}
              aria-label={t(msg("Track this pull request"))}
            >
              <ListTodo class="h-4 w-4" aria-hidden="true" />
            </a>
          )}
        </Show>
        <Show when={pr()?.url && /^https:\/\//i.test(pr()!.url)}>
          <a
            class="code-task-bar-button"
            href={pr()!.url}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="personal-pr-bar-github"
          >
            <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
            <span class="max-sm:sr-only">
              <T>GitHub</T>
            </span>
          </a>
        </Show>
        <Show when={graph().status === "main"}>
          <button
            type="button"
            class="studio-icon-button"
            aria-label={
              isArchived()
                ? t(msg("Restore conversation"))
                : t(msg("Archive conversation"))
            }
            title={
              isArchived()
                ? t(msg("Restore conversation"))
                : t(msg("Archive conversation"))
            }
            disabled={archiving()}
            onClick={() => void toggleArchive()}
            data-testid="personal-pr-bar-archive"
          >
            <Show
              when={isArchived()}
              fallback={<Archive class="h-4 w-4" aria-hidden="true" />}
            >
              <ArchiveRestore class="h-4 w-4" aria-hidden="true" />
            </Show>
          </button>
        </Show>
      </div>

      <div class="code-task-bar-below">
        <Show when={props.reviewing}>
          <ReviewTimer />
        </Show>
        <Show when={detail()?.pullRequest}>
          {(live) => (
            <OptionalLazyBoundary name="PRPanel">
              <Loading fallback={null}>
                <PRPanel
                  source={{ ...live(), threadId: props.threadId }}
                  actor={connection()?.githubUserId}
                  connectionId={connection()?.id}
                />
              </Loading>
            </OptionalLazyBoundary>
          )}
        </Show>
        <Show
          when={
            pr()?.visualState === "merged" || pr()?.visualState === "closed"
          }
        >
          <p class="personal-pr-bar-notice" role="status">
            <Show
              when={pr()?.visualState === "merged"}
              fallback={
                <T>
                  This pull request is closed. Your review conversation is
                  preserved.
                </T>
              }
            >
              <T>
                This pull request is merged. Your review conversation is
                preserved.
              </T>
            </Show>
          </p>
        </Show>
        <Show
          when={
            githubStatusResolved() && !connection() && graph().status === "main"
          }
        >
          <div class="personal-pr-bar-notice is-warning" role="alert">
            <span>
              <T>
                GitHub needs to be connected to refresh this pull request or
                submit reviews.
              </T>
            </span>
            <button
              type="button"
              class="code-link"
              disabled={oauth.isConnecting()}
              onClick={() => void oauth.connect()}
            >
              <T>Connect GitHub</T>
            </button>
          </div>
        </Show>
        <Show when={connection() && query.isError}>
          <div class="personal-pr-bar-notice is-warning" role="alert">
            <span>
              <Show
                when={query.error instanceof GitHubPRConversationDeletedError}
                fallback={
                  <T>
                    Couldn't verify live GitHub access for this pull request.
                  </T>
                }
              >
                <T>
                  This pull request conversation was deleted. Open the pull
                  request from Code to start a new one.
                </T>
              </Show>
            </span>
            <Show
              when={!(query.error instanceof GitHubPRConversationDeletedError)}
            >
              <button
                type="button"
                class="code-link"
                onClick={() => void refetch()}
              >
                <T>Try again</T>
              </button>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  )
}

function ReviewTimer() {
  const started = performance.now()
  const [seconds, setSeconds] = createSignal(0)
  const handle = setInterval(
    () => setSeconds(Math.floor((performance.now() - started) / 1000)),
    1000
  )
  onCleanup(() => clearInterval(handle))
  return (
    <span class="personal-pr-bar-notice">
      <T>Review in progress</T> · {seconds()}s
    </span>
  )
}

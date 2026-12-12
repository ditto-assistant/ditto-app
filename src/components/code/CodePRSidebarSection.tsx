import { useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
} from "lucide-solid"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { FLAG_PERSONAL_PR_INBOX } from "@/api/features"
import {
  GitHubPRConversationDeletedError,
  listPersonalPRConversations,
  openPersonalPullRequest,
  type PersonalPullRequest,
} from "@/api/github"
import { BrandIcon } from "@/components/shell/Brand"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { useGitHubStatus } from "@/hooks/useGitHub"
import { requestCode } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import {
  activePersonalPRThreadId,
  forgetPersonalPRThread,
  rememberPersonalPRThread,
  setActivePersonalPRThreadId,
} from "@/lib/codeThreads"
import { toast } from "@/lib/toast"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import {
  type PersonalPRVisualState,
  resolvePersonalPRVisualState,
} from "./usePersonalPRConversation"
import type { JSX } from "@solidjs/web"

function SidebarPRIcon(props: { state: PersonalPRVisualState }) {
  return (
    <span class="code-pr-sidebar-icon" data-pr-state={props.state}>
      <Switch>
        <Match when={props.state === "merged"}>
          <GitMerge class="h-3.5 w-3.5" aria-hidden="true" />
        </Match>
        <Match when={props.state === "closed"}>
          <GitPullRequestClosed class="h-3.5 w-3.5" aria-hidden="true" />
        </Match>
        <Match when={props.state === "draft"}>
          <GitPullRequestDraft class="h-3.5 w-3.5" aria-hidden="true" />
        </Match>
        <Match when={props.state === "open"}>
          <GitPullRequest class="h-3.5 w-3.5" aria-hidden="true" />
        </Match>
      </Switch>
    </span>
  )
}

/**
 * Active personal GitHub PR conversations inside CodeSidebarPanel so a person
 * reviewing PRs can switch directly between open PR chats without losing the
 * Code sidebar.
 */
export function CodePRSidebarSection(props: {
  onNavigate?: () => void
}): JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const { user, accountScopedStateVersion } = useAuth()
  const graph = useActiveGraphState()
  const surfaces = useSurfaceCoordinator()
  const enabled = useFeature(FLAG_PERSONAL_PR_INBOX)
  const status = useGitHubStatus()
  const [collapsed, setCollapsed] = createSignal(false)
  const [openingId, setOpeningId] = createSignal<string | null>(null)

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

  const query = useQuery(() => {
    const uid = user()?.uid ?? ""
    const version = accountScopedStateVersion()
    const connectionId = connection()?.id
    const actor = connection()?.githubUserId
    return {
      queryKey: [
        "personal-github-prs",
        uid,
        version,
        connectionId,
        actor,
        "conversations",
        1,
      ],
      queryFn: async () => ({
        uid,
        version,
        connectionId,
        actor,
        kind: "conversations" as const,
        page: 1,
        data: await listPersonalPRConversations(uid, 1, false),
      }),
      enabled: enabled() && !!uid && !!actor && graph().status === "main",
      retry: false,
      staleTime: 30_000,
    }
  })

  const items = createMemo(() => {
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    const connectionId = connection()?.id
    const actor = connection()?.githubUserId
    void query.dataUpdatedAt
    const cached =
      query.status === "success" ? untrackedQueryData(query) : undefined
    if (
      !cached ||
      cached.uid !== uid ||
      cached.version !== version ||
      cached.connectionId !== connectionId ||
      cached.actor !== actor
    ) {
      return []
    }
    return cached.data.items
  })

  const openPR = async (pr: PersonalPullRequest) => {
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    const actor = connection()?.githubUserId
    const connectionId = connection()?.id
    if (!uid || !actor || graph().status !== "main" || openingId() !== null)
      return
    const rowId = String(pr.id)
    setOpeningId(rowId)
    try {
      const opened = await openPersonalPullRequest(uid, pr, false)
      if (
        user()?.uid !== uid ||
        accountScopedStateVersion() !== version ||
        graph().status !== "main" ||
        connection()?.id !== connectionId ||
        connection()?.githubUserId !== actor ||
        opened.actor.id !== actor
      ) {
        return
      }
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
      surfaces.openThread(opened.threadId)
      props.onNavigate?.()
    } catch (err) {
      if (err instanceof GitHubPRConversationDeletedError) {
        if (typeof pr.id === "string") forgetPersonalPRThread(uid, pr.id)
        toast.error(
          t(
            msg(
              "This pull request conversation was deleted. Open the pull request from the inbox to start a new one."
            )
          )
        )
        if (user()?.uid === uid && accountScopedStateVersion() === version) {
          void queryClient.invalidateQueries({
            queryKey: ["personal-github-prs", uid],
          })
        }
      } else {
        toast.error(
          t(
            msg(
              "Couldn't open this pull request. Check your GitHub access and try again."
            )
          )
        )
      }
    } finally {
      setOpeningId(null)
    }
  }

  const openInbox = () => {
    setActivePersonalPRThreadId(null)
    requestCode()
    props.onNavigate?.()
  }

  const repoShort = (fullName: string) => {
    const idx = fullName.indexOf("/")
    return idx >= 0 ? fullName.slice(idx + 1) : fullName
  }

  return (
    <Show
      when={
        enabled() &&
        graph().status === "main" &&
        connection() &&
        items().length > 0
      }
    >
      <section
        class="studio-section code-pr-sidebar-section"
        aria-label={t(msg("Pull requests"))}
        data-testid="code-pr-sidebar-section"
      >
        <div class="studio-section-head">
          <button
            type="button"
            class="studio-section-toggle"
            aria-expanded={!collapsed() ? "true" : "false"}
            onClick={() => setCollapsed((v) => !v)}
          >
            <span>
              <T>Pull requests</T>
            </span>
            <span class="code-active-count">{items().length}</span>
            <BrandIcon name="down" size={12} />
          </button>
          <span class="studio-section-actions">
            <button
              type="button"
              class="code-pr-sidebar-all"
              onClick={openInbox}
            >
              <T>Inbox</T>
            </button>
          </span>
        </div>
        <div class="studio-section-body" hidden={collapsed()}>
          <For each={items()}>
            {(pr) => {
              const selected = () =>
                activePersonalPRThreadId() === String(pr.id)
              const visualState = () => resolvePersonalPRVisualState(pr)
              return (
                <div
                  class={
                    selected()
                      ? "studio-recent-row code-task-row is-selected"
                      : "studio-recent-row code-task-row"
                  }
                >
                  <button
                    type="button"
                    class="studio-recent"
                    aria-current={selected() ? "page" : undefined}
                    disabled={openingId() !== null}
                    onClick={() => void openPR(pr)}
                    data-pr-thread-id={String(pr.id)}
                  >
                    <SidebarPRIcon state={visualState()} />
                    <span class="code-task-title">{pr.title}</span>
                    <span class="code-task-repo">
                      {repoShort(pr.repository)}#{pr.number}
                    </span>
                  </button>
                </div>
              )
            }}
          </For>
        </div>
      </section>
    </Show>
  )
}

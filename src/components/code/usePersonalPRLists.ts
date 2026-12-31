import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo, createSignal } from "solid-js"
import { FLAG_PERSONAL_PR_INBOX } from "@/api/features"
import {
  GitHubPRConversationDeletedError,
  listPersonalPRConversations,
  listPersonalPullRequests,
  openPersonalPullRequest,
  type PersonalPullRequest,
  type PersonalPullRequestKind,
} from "@/api/github"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { useGitHubStatus } from "@/hooks/useGitHub"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import {
  forgetPersonalPRThread,
  rememberPersonalPRThread,
} from "@/lib/codeThreads"
import { toast } from "@/lib/toast"
import {
  untrackedQueryData,
  withCachedQueryData,
} from "@/lib/untrackedQueryData"
import { queueIdentity, saveQueue } from "./prQueue"

type ListKind = PersonalPullRequestKind | "conversations"

interface PRPage {
  items: PersonalPullRequest[]
  hasMore: boolean
}

const EMPTY: readonly PersonalPullRequest[] = []

export interface PersonalPRLists {
  /** The inbox exists for this account, whatever space is open. */
  enabled: Accessor<boolean>
  /** Pull requests belong to Personal Space; other spaces list none. */
  available: Accessor<boolean>
  reviewRequested: Accessor<readonly PersonalPullRequest[]>
  authored: Accessor<readonly PersonalPullRequest[]>
  conversations: Accessor<readonly PersonalPullRequest[]>
  isPending: Accessor<boolean>
  isError: Accessor<boolean>
  hasMore: Accessor<boolean>
  refetch: () => void
  /** The row being opened, by pull request id. */
  openingId: Accessor<string | null>
  open: (
    pr: PersonalPullRequest,
    /** The review rows after this one, for the pull request's Next button. */
    next: readonly PersonalPullRequest[],
    onNavigate?: () => void
  ) => Promise<void>
}

/**
 * The first page of each personal pull request list, for Code's one list. The
 * keys and payloads match the full inbox, so the two share one request. Lists
 * are read from the cache, never through the query: a background refetch must
 * not suspend the shell around the sidebar.
 */
export function usePersonalPRLists(): PersonalPRLists {
  const t = useT()
  const client = useQueryClient()
  const { user, accountScopedStateVersion } = useAuth()
  const graph = useActiveGraphState()
  const surfaces = useSurfaceCoordinator()
  const enabled = useFeature(FLAG_PERSONAL_PR_INBOX)
  const status = useGitHubStatus()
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
  const available = createMemo(
    () =>
      enabled() &&
      !!user()?.uid &&
      !!connection()?.githubUserId &&
      graph().status === "main"
  )

  const useList = (kind: ListKind) => {
    const key = () =>
      [
        "personal-github-prs",
        user()?.uid ?? "",
        accountScopedStateVersion(),
        connection()?.id,
        connection()?.githubUserId,
        kind,
        1,
      ] as const
    const query = useQuery(() => {
      const uid = user()?.uid ?? ""
      const version = accountScopedStateVersion()
      const connectionId = connection()?.id
      const actor = connection()?.githubUserId
      return {
        queryKey: key(),
        queryFn: async () => ({
          uid,
          version,
          connectionId,
          actor,
          kind,
          page: 1,
          data: await (kind === "conversations"
            ? listPersonalPRConversations(uid, 1, false)
            : listPersonalPullRequests(uid, kind, 1)),
        }),
        enabled: available(),
        retry: false,
        staleTime: 30_000,
      }
    })
    // Holds on to the key it last read: the connection can be settling when
    // the answer lands, and a key read at that moment would miss it.
    const cached = withCachedQueryData(query, key)
    const page = createMemo<PRPage | undefined>(() =>
      available() ? cached.data?.data : undefined
    )
    return { query, page }
  }
  const review = useList("review-requested")
  const authored = useList("authored")
  const conversations = useList("conversations")
  const lists = [review, authored, conversations]

  const open: PersonalPRLists["open"] = async (pr, next, onNavigate) => {
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    const actor = connection()?.githubUserId
    const connectionId = connection()?.id
    if (!uid || !actor || !available() || openingId() !== null) return
    const current = () =>
      user()?.uid === uid &&
      accountScopedStateVersion() === version &&
      graph().status === "main" &&
      connection()?.id === connectionId &&
      connection()?.githubUserId === actor
    setOpeningId(String(pr.id))
    try {
      const opened = await openPersonalPullRequest(uid, pr, false)
      if (!current() || opened.actor.id !== actor) return
      const detail = opened.pullRequest
      rememberPersonalPRThread(uid, opened.threadId, {
        repository: detail?.repository ?? pr.repository,
        number: detail?.number ?? pr.number,
        title: detail?.title ?? pr.title,
        url:
          detail?.url ??
          pr.url ??
          `https://github.com/${pr.repository}/pull/${pr.number}`,
        state: detail?.mergedAt ? "merged" : (detail?.state ?? pr.state),
        draft: detail?.draft ?? pr.draft,
        authorLogin: detail?.author?.login ?? pr.author?.login,
        baseRef: detail?.baseRef ?? pr.baseRef,
        headRef: detail?.headRef ?? pr.headRef,
        headSha: detail?.headSha ?? pr.headSha,
        additions: detail?.additions ?? pr.additions,
        deletions: detail?.deletions ?? pr.deletions,
        changedFiles: detail?.changedFiles ?? pr.changedFiles,
      })
      if (next.length > 0) {
        saveQueue(client, {
          identity: queueIdentity(uid, version, connection()),
          kind: "review-requested",
          filter: "",
          page: 1,
          peopleOnly: false,
          top: 0,
          listTop: 0,
          threadId: opened.threadId,
          remaining: next.map((item) => ({
            id: item.id,
            repository: item.repository,
            number: item.number,
            title: item.title,
            url: item.url,
            updatedAt: item.updatedAt,
          })),
        })
      }
      surfaces.openThread(opened.threadId)
      onNavigate?.()
    } catch (err) {
      const deleted = err instanceof GitHubPRConversationDeletedError
      if (deleted) {
        if (typeof pr.id === "string") forgetPersonalPRThread(uid, pr.id)
        if (current()) {
          void client.invalidateQueries({
            queryKey: ["personal-github-prs", uid],
          })
        }
      }
      toast.error(
        deleted
          ? t(
              msg(
                "This pull request conversation was deleted. Open the pull request from the inbox to start a new one."
              )
            )
          : t(
              msg(
                "Couldn't open this pull request. Check your GitHub access and try again."
              )
            )
      )
    } finally {
      setOpeningId(null)
    }
  }

  return {
    enabled,
    available,
    reviewRequested: () => review.page()?.items ?? EMPTY,
    authored: () => authored.page()?.items ?? EMPTY,
    conversations: () => conversations.page()?.items ?? EMPTY,
    isPending: () =>
      available() &&
      lists.some((list) => !list.page() && list.query.status === "pending"),
    isError: () =>
      available() &&
      lists.some((list) => !list.page() && list.query.status === "error"),
    hasMore: () => lists.some((list) => list.page()?.hasMore === true),
    refetch: () => {
      for (const list of lists) void list.query.refetch()
    },
    openingId,
    open,
  }
}

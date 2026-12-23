import { useQuery } from "@tanstack/solid-query"
import { type Accessor, createEffect, createMemo } from "solid-js"
import {
  getPersonalPRConversation,
  GitHubPRConversationDeletedError,
  type PersonalPRConversationDetail,
} from "@/api/github"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useGitHubStatus } from "@/hooks/useGitHub"
import {
  forgetPersonalPRThread,
  personalPRThreadSummary,
  rememberPersonalPRThread,
} from "@/lib/codeThreads"
import { untrackedQueryData } from "@/lib/untrackedQueryData"

export type PersonalPRVisualState = "open" | "draft" | "merged" | "closed"

export function resolvePersonalPRVisualState(input: {
  state?: "open" | "closed" | "merged"
  draft?: boolean
  mergedAt?: string | null
}): PersonalPRVisualState {
  if (input.mergedAt || input.state === "merged") return "merged"
  if (input.state === "closed") return "closed"
  if (input.draft) return "draft"
  return "open"
}

export function usePersonalPRConversation(threadId: Accessor<string>) {
  const { user, accountScopedStateVersion } = useAuth()
  const graph = useActiveGraphState()
  const status = useGitHubStatus()

  const githubStatusResolved = createMemo(() => {
    void user()?.uid
    void accountScopedStateVersion()
    void status.dataUpdatedAt
    return status.status === "success" && !status.isPlaceholderData
  })

  const connection = createMemo(() => {
    void user()?.uid
    void accountScopedStateVersion()
    void status.dataUpdatedAt
    if (!githubStatusResolved()) return null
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
    const tid = threadId()
    return {
      queryKey: [
        "personal-github-pr-conversation",
        uid,
        version,
        connectionId,
        actor,
        tid,
      ],
      queryFn: async () => ({
        uid,
        version,
        connectionId,
        actor,
        threadId: tid,
        data: await getPersonalPRConversation(uid, tid),
      }),
      enabled: !!uid && !!actor && !!tid && graph().status === "main",
      retry: false,
      staleTime: 30_000,
    }
  })

  const detail = createMemo<PersonalPRConversationDetail | undefined>(() => {
    if (graph().status !== "main") return undefined
    const uid = user()?.uid
    const version = accountScopedStateVersion()
    const connectionId = connection()?.id
    const actor = connection()?.githubUserId
    const tid = threadId()
    void query.dataUpdatedAt
    const cached =
      query.status === "success" ? untrackedQueryData(query) : undefined
    if (
      !cached ||
      cached.uid !== uid ||
      cached.version !== version ||
      cached.connectionId !== connectionId ||
      cached.actor !== actor ||
      cached.threadId !== tid
    ) {
      return undefined
    }
    return cached.data
  })

  // Evict stale cached PR framing when the server reports the conversation deleted (410).
  createEffect(
    () => ({
      uid: user()?.uid ?? "",
      tid: threadId(),
      deleted:
        graph().status === "main" &&
        query.isError &&
        query.error instanceof GitHubPRConversationDeletedError,
    }),
    ({ uid, tid, deleted }) => {
      if (deleted && uid && tid) forgetPersonalPRThread(uid, tid)
    }
  )

  // Keep the lightweight sessionStorage summary synced with the live GitHub
  // response so switching back to the thread or reloading paints immediately.
  createEffect(
    () => {
      const uid = user()?.uid ?? ""
      const tid = threadId()
      const pr = detail()?.pullRequest
      if (!uid || !tid || !pr) return null
      return {
        uid,
        tid,
        summary: {
          repository: pr.repository,
          number: pr.number,
          title: pr.title,
          url:
            pr.url || `https://github.com/${pr.repository}/pull/${pr.number}`,
          state: pr.mergedAt ? ("merged" as const) : pr.state,
          draft: pr.draft,
          authorLogin: pr.author?.login,
          baseRef: pr.baseRef,
          headRef: pr.headRef,
          headSha: pr.headSha,
          additions: pr.additions,
          deletions: pr.deletions,
          changedFiles: pr.changedFiles,
        },
      }
    },
    (next) => {
      if (!next) return
      rememberPersonalPRThread(next.uid, next.tid, next.summary)
    }
  )

  const summary = createMemo(() =>
    graph().status === "main"
      ? personalPRThreadSummary(user()?.uid, threadId())
      : null
  )

  return {
    githubStatusResolved,
    connection,
    query,
    detail,
    summary,
    refetch: () => query.refetch(),
  }
}

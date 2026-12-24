import { useQueryClient } from "@tanstack/solid-query"
import { createSignal, Show } from "solid-js"
import { openPersonalPullRequest } from "@/api/github"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { T } from "@/i18n"
import {
  activePersonalPRThreadId,
  rememberPersonalPRThread,
} from "@/lib/codeThreads"
import { queueIdentity, readQueue, saveQueue } from "./prQueue"

export function NextPR(props: {
  threadId: string
  connection: { id?: string; githubUserId: number }
}) {
  const client = useQueryClient()
  const { user, accountScopedStateVersion } = useAuth()
  const graph = useActiveGraphState()
  const queue = () =>
    readQueue(
      client,
      queueIdentity(user()?.uid, accountScopedStateVersion(), props.connection)
    )
  const surfaces = useSurfaceCoordinator()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal(false)
  async function next() {
    const q = queue(),
      uid = user()?.uid
    if (
      !uid ||
      !q ||
      q.threadId !== props.threadId ||
      busy() ||
      graph().status !== "main"
    )
      return
    const [pr, ...remaining] = q.remaining
    if (!pr) return
    setBusy(true)
    setError(false)
    try {
      const opened = await openPersonalPullRequest(uid, pr)
      if (
        queue() !== q ||
        graph().status !== "main" ||
        activePersonalPRThreadId() !== q.threadId ||
        opened.actor.id !== props.connection.githubUserId
      )
        return
      const item = opened.pullRequest ?? pr
      rememberPersonalPRThread(uid, opened.threadId, {
        repository: item.repository,
        number: item.number,
        title: item.title,
        headSha: item.headSha,
        url: item.url,
        authorLogin: item.author?.login,
      })
      if (opened.pullRequest)
        client.setQueryData(
          [
            "personal-github-pr-conversation",
            uid,
            accountScopedStateVersion(),
            props.connection.id,
            opened.actor.id,
            opened.threadId,
          ],
          {
            uid,
            version: accountScopedStateVersion(),
            connectionId: props.connection.id,
            actor: opened.actor.id,
            threadId: opened.threadId,
            data: opened,
          }
        )
      saveQueue(client, { ...q, remaining, threadId: opened.threadId })
      surfaces.openThread(opened.threadId)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Show
      when={queue()?.threadId === props.threadId && queue()?.remaining.length}
    >
      <button
        type="button"
        class="code-task-bar-button"
        title={queue()?.remaining[0]?.title}
        disabled={busy()}
        onClick={() => void next()}
      >
        <Show when={!busy()} fallback={<T>Opening…</T>}>
          <T>Next PR</T> #{queue()?.remaining[0]?.number} →
        </Show>
      </button>
      <Show when={error()}>
        <span role="alert">
          <T>Couldn’t open the next PR. Return to the list to refresh.</T>
        </span>
      </Show>
    </Show>
  )
}

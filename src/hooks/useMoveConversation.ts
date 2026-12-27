import { type InfiniteData, useQueryClient } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import {
  moveConversationBack,
  moveConversationToNewChat,
} from "@/api/conversationMove"
import { generateThreadTitle } from "@/api/threadTitles"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { refreshSessionsKeepingDirectoryPages } from "@/hooks/useChatAgentDirectory"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import {
  markThreadTitlePending,
  resolveThreadTitlePending,
} from "@/hooks/useThreadTitlePending"
import { msg, useT } from "@/i18n"
import type { ConversationPage } from "@/lib/conversationCacheUpdates"
import {
  conversationCacheFor,
  mergeCachedConversation,
  splitCachedConversation,
} from "@/lib/conversationMove"
import { notifyError } from "@/lib/errors"
import { getErrorCode } from "@/types/errors"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import {
  conversationMoveHeldIn,
  conversationMoveScope,
} from "@/lib/queuedConversationMove"

/**
 * Moves a conversation out of the chat it is in and into a new one.
 *
 * Chat placement puts a message sent from Home where it seems to belong. When
 * it guessed wrong, the divider above that conversation offers this: the
 * backend creates a chat under the same agent and re-homes the messages, and
 * the new chat opens holding them.
 *
 * The caches are updated from what is already on screen, so the conversation
 * leaves the old chat and appears in the new one without a loading state; both
 * feeds are then refetched for the server's own answer.
 *
 * A chat created this way remembers where it came from, and `moveBack` undoes
 * the move: everything in it returns to that chat and the emptied chat goes.
 */
/**
 * A move carried out the moment a reply finishes can arrive while the backend
 * still counts that turn as running. It answers `move_busy`; a short wait
 * clears it, so that one refusal is retried instead of shown.
 */
const BUSY_RETRIES = 4
const BUSY_RETRY_DELAY_MS = 600

export function useMoveConversation() {
  const t = useT()
  const threads = useThreads()
  const surfaces = useSurfaceCoordinator()
  const activeKgID = useActiveGraphKgID()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [movingPairId, setMovingPairId] = createSignal<string | null>(null)
  const [movingBack, setMovingBack] = createSignal(false)

  const nameThread = async (
    threadId: string,
    agentId: string,
    prompt: string,
    kgID: string
  ) => {
    try {
      const res = await generateThreadTitle(agentId, threadId, prompt, kgID)
      const title = res.ok?.title?.trim() ?? ""
      const renamed = res.ok?.status === "renamed" && title !== ""
      if (renamed) threads.applyThreadTitle(threadId, title)
      resolveThreadTitlePending(threadId, renamed)
    } catch {
      resolveThreadTitlePending(threadId, false)
    }
  }

  /**
   * Move the conversation that starts at `pairId`. `firstPrompt` is its first
   * message, which names the new chat. `afterReply` marks a move carried out
   * as its reply finished, which waits out a turn the backend has not closed.
   * `sourceThreadId` is the chat a held request was made in (null for Main);
   * without it the move is made from the open chat.
   */
  const move = async (
    pairId: string,
    firstPrompt: string,
    options: { afterReply?: boolean; sourceThreadId?: string | null } = {}
  ): Promise<void> => {
    const uid = user()?.uid
    const kgID = activeKgID()
    if (!uid || kgID === undefined || movingPairId() || movingBack()) return
    const sourceThreadId =
      options.sourceThreadId !== undefined
        ? options.sourceThreadId
        : threads.activeThreadId()
    const main = resolveMainAgentIdentity(
      kgID,
      threads.sidebarAgents(),
      threads.sessions()
    )
    // A thread names its agent. One from before agents existed carries no
    // agent id and is its own agent; only Main itself falls back to Main.
    const source = sourceThreadId
      ? threads.sessions().find((session) => session.id === sourceThreadId)
      : undefined
    const agentId = source ? source.agentId || source.id : main.agentId
    const sourceKey = ["conversations", uid, kgID, sourceThreadId ?? "main"]

    setMovingPairId(pairId)
    flush()
    try {
      let result = await moveConversationToNewChat(
        agentId,
        sourceThreadId ?? "main",
        pairId,
        kgID
      )
      for (
        let attempt = 0;
        options.afterReply &&
        attempt < BUSY_RETRIES &&
        result.err &&
        getErrorCode(result.err) === "move_busy";
        attempt++
      ) {
        await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_DELAY_MS))
        result = await moveConversationToNewChat(
          agentId,
          sourceThreadId ?? "main",
          pairId,
          kgID
        )
      }
      if (result.err || !result.ok) {
        notifyError(result.err, t, {
          operation: t(msg("Couldn't move the conversation")),
          where: "Chat",
        })
        return
      }
      const thread = result.ok.thread
      threads.registerThreadMetadata(thread)

      // Name the new chat from the conversation's first message, exactly as a
      // chat created from the composer is named. The request goes out before
      // the list refetch below is asked for, so that refetch cannot return
      // with the placeholder after the title has already been applied.
      const prompt = firstPrompt.trim()
      if (prompt) {
        markThreadTitlePending(thread.id, prompt)
        void nameThread(thread.id, agentId, prompt, kgID)
      }

      // Show the move from what is already loaded, then let both feeds settle
      // against the server.
      const split = splitCachedConversation(
        queryClient.getQueryData<InfiniteData<ConversationPage>>(sourceKey),
        pairId
      )
      if (split) {
        queryClient.setQueryData(sourceKey, split.remaining)
        queryClient.setQueryData(
          ["conversations", uid, kgID, thread.id],
          conversationCacheFor(split.moved),
          { updatedAt: 0 }
        )
      }
      void queryClient.invalidateQueries({ queryKey: sourceKey })
      void refreshSessionsKeepingDirectoryPages(queryClient)
      void queryClient.invalidateQueries({
        queryKey: ["chatAgentThreads", agentId],
      })

      // Open the new chat only if the reader is still where they asked from,
      // and nothing else is waiting to move out of that chat. Leaving a chat
      // drops the request held in it (see useHeldConversationMove), so opening
      // the new chat now would lose the next move the reader asked for.
      // Instead they stay, the held move runs as soon as this one has
      // finished, and it opens its own new chat.
      if (
        user()?.uid === uid &&
        activeKgID() === kgID &&
        threads.activeThreadId() === sourceThreadId &&
        !conversationMoveHeldIn(
          conversationMoveScope(uid, kgID, sourceThreadId)
        )
      ) {
        surfaces.openThread(thread.id)
      }
    } catch (error) {
      // A request that never got an answer (offline, say) is reported like a
      // refused one, so a press never ends in silence.
      notifyError(error, t, {
        operation: t(msg("Couldn't move the conversation")),
        where: "Chat",
      })
    } finally {
      setMovingPairId(null)
    }
  }

  /**
   * Undo the move that created the open chat: return everything in it to the
   * chat it came from, and open that chat.
   */
  const moveBack = async (): Promise<void> => {
    const uid = user()?.uid
    const kgID = activeKgID()
    const movedThreadId = threads.activeThreadId()
    if (!uid || kgID === undefined || !movedThreadId) return
    if (movingBack() || movingPairId()) return
    const main = resolveMainAgentIdentity(
      kgID,
      threads.sidebarAgents(),
      threads.sessions()
    )
    const agentId =
      threads.sessions().find((session) => session.id === movedThreadId)
        ?.agentId || main.agentId

    setMovingBack(true)
    flush()
    try {
      const result = await moveConversationBack(agentId, movedThreadId, kgID)
      if (result.err || !result.ok) {
        notifyError(result.err, t, {
          operation: t(msg("Couldn't move the conversation back")),
          where: "Chat",
        })
        return
      }
      const originId = result.ok.originThreadID
      // Main's feed is cached under "main", whichever id the server names it by.
      const originKey = [
        "conversations",
        uid,
        kgID,
        originId === "main" || originId === main.mainThreadId
          ? "main"
          : originId,
      ]

      // Show the conversation back where it was from what is already loaded,
      // then let that feed settle against the server.
      const returning =
        queryClient
          .getQueryData<InfiniteData<ConversationPage>>([
            "conversations",
            uid,
            kgID,
            movedThreadId,
          ])
          ?.pages.flatMap((page) => page.items) ?? []
      const merged = mergeCachedConversation(
        queryClient.getQueryData<InfiniteData<ConversationPage>>(originKey),
        returning
      )
      if (merged) queryClient.setQueryData(originKey, merged)
      void queryClient.invalidateQueries({ queryKey: originKey })
      void queryClient.invalidateQueries({
        queryKey: ["chatAgentThreads", agentId],
      })

      // Open the chat it returned to only if the reader is still where they
      // asked from. This comes before the emptied chat is dropped, so the
      // reader never falls through to Main on the way.
      if (
        user()?.uid === uid &&
        activeKgID() === kgID &&
        threads.activeThreadId() === movedThreadId
      ) {
        if (originId === "main" || originId === main.mainThreadId) {
          surfaces.openMainAgent()
        } else {
          surfaces.openThread(originId)
        }
      }
      threads.forgetThread(movedThreadId)
    } finally {
      setMovingBack(false)
    }
  }

  return { move, movingPairId, moveBack, movingBack }
}

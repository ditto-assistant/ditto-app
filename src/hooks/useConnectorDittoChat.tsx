/**
 * Private "silent Ditto" chat on a connector thread.
 *
 * Connector threads are ordinary sessions (`type:"external"`), so the normal
 * Ditto machinery already works on them: prompts stream through the same
 * /api/v2/prompt SSE flow the main composer uses (src/api/LLM.ts `prompt`),
 * memory pairs persist on the session, and the synced transcript windows in
 * the same session give Ditto its context automatically. Nothing here touches
 * the platform-send path.
 *
 * This hook owns the two halves the surface needs:
 *  - the stored private exchanges for the session (conversation-history API,
 *    guarded reads, legacy batch-window pairs filtered out), and
 *  - the streaming send: an optimistic pending exchange whose response text
 *    accumulates live from the SSE `textCallback`, reconciled against the
 *    refetched history when the turn completes.
 */

import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal, type Setter } from "solid-js"
import { toast } from "sonner-solid"
import { z } from "zod"
import { prompt, type PromptV2Content, type TokenUsage } from "@/api/LLM"
import { MemorySchema } from "@/api/memories"
import { useAuth } from "@/hooks/useAuth"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import {
  type ConnectorPrivateExchange,
  connectorPrivateExchangeFromMemory,
} from "@/lib/connectorChat"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { uploadPromptAttachments } from "@/lib/promptAttachments"

/** Memory pairs fetched per page while filling the private rail; older
 *  history stays reachable through the legacy fallback view. */
const PRIVATE_PAIRS_LIMIT = 50

/**
 * Starvation guard: the conversations API applies `limit` server-side BEFORE
 * any batch-pair filtering, and on a busy connector thread the newest pairs
 * can be ENTIRELY legacy synced-transcript batch windows — a single page
 * could yield zero private exchanges even though older ones exist, leaving
 * the rail empty on reload. Page deeper (bounded) until at least one private
 * pair surfaces. The real fix is a server-side filter that excludes batch
 * pairs from this query; this client-side scan only mitigates.
 */
const PRIVATE_PAIRS_MAX_PAGES = 4

// Same envelope as the main conversation feed (items newest-first).
const PrivatePairsResponseSchema = z.object({
  items: z.array(MemorySchema),
  nextCursor: z.string().optional().default(""),
})

const privatePairsQueryKey = (sessionID: string | null) =>
  ["connector-ditto-pairs", sessionID] as const

interface ConnectorDittoRun {
  prompt: string
  attachmentCount: number
  sentAt: Date
  streamText: Accessor<string>
  setStreamText: Setter<string>
  tokenUsage: Accessor<TokenUsage | undefined>
  setTokenUsage: Setter<TokenUsage | undefined>
  settledPairID: Accessor<string | null>
  setSettledPairID: Setter<string | null>
}

// A private Ditto stream outlives the mounted connector surface. Keeping the
// active run by user and session means switching chats and coming back
// reattaches to the same optimistic card instead of forgetting the request and
// allowing a duplicate submit that the backend rejects as "already streaming".
const [connectorDittoRuns, setConnectorDittoRuns] = createSignal(
  new Map<string, ConnectorDittoRun>()
)

const connectorDittoRunKey = (uid: string, sessionID: string): string =>
  `${uid}\0${sessionID}`

const newConnectorDittoRun = (
  promptText: string,
  attachmentCount: number
): ConnectorDittoRun => {
  const [streamText, setStreamText] = createSignal("")
  const [tokenUsage, setTokenUsage] = createSignal<TokenUsage>()
  const [settledPairID, setSettledPairID] = createSignal<string | null>(null)
  return {
    prompt: promptText,
    attachmentCount,
    sentAt: new Date(),
    streamText,
    setStreamText,
    tokenUsage,
    setTokenUsage,
    settledPairID,
    setSettledPairID,
  }
}

const setConnectorDittoRun = (
  uid: string,
  sessionID: string,
  run: ConnectorDittoRun | null
): void => {
  const key = connectorDittoRunKey(uid, sessionID)
  setConnectorDittoRuns((current) => {
    if (run === null && !current.has(key)) return current
    if (run !== null && current.get(key) === run) return current
    const next = new Map(current)
    if (run === null) next.delete(key)
    else next.set(key, run)
    return next
  })
}

const connectorDittoErrorMessage = (error: unknown): string => {
  const message = error instanceof Error ? error.message : ""
  if (/already (?:answering|streaming)/i.test(message)) {
    return "Ditto is already answering this chat. Its reply will appear when it finishes."
  }
  return message || "Ditto could not answer. Try again."
}

export interface UseConnectorDittoChatResult {
  /** Stored private exchanges, oldest→newest. [] while loading or on error. */
  exchanges: Accessor<ConnectorPrivateExchange[]>
  /** The in-flight optimistic exchange (streaming response), or null. */
  pendingExchange: Accessor<ConnectorPrivateExchange | null>
  /** Stream a private prompt into this session, with optional files to look
   *  at. No-op while one is in flight. */
  send: (text: string, files?: readonly File[]) => void
  isSending: Accessor<boolean>
}

export function useConnectorDittoChat(
  sessionID: Accessor<string | null>,
  opts?: {
    /** Called when a send fails, with the prompt text and the session it
     *  targeted (to restore the draft — into that thread only). */
    onSendError?: (text: string, sessionID: string) => void
  }
): UseConnectorDittoChatResult {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const pairsQuery = useQuery(() => {
    const currentUser = user()
    const uid = currentUser?.uid
    const id = sessionID()
    return {
      // Same shape useDittoQuery builds: base key + uid for cache isolation.
      // The invalidations in send()/useConnectorMessages use the base key as
      // a prefix, which still matches.
      queryKey: [...privatePairsQueryKey(id), uid],
      enabled: !!uid && !!id,
      staleTime: 60 * 1000,
      queryFn: async ({
        signal,
      }: {
        signal: AbortSignal
      }): Promise<ConnectorPrivateExchange[]> => {
        const exchanges: ConnectorPrivateExchange[] = []
        let cursor = ""
        for (let page = 0; page < PRIVATE_PAIRS_MAX_PAGES; page++) {
          const params = new URLSearchParams({
            limit: String(PRIVATE_PAIRS_LIMIT),
            session_id: id ?? "",
          })
          if (cursor) params.set("cursor", cursor)
          const data = await fetchDittoAPIOrThrow(
            (userId) => `/api/v2/users/${userId}/conversations?${params}`,
            PrivatePairsResponseSchema,
            { signal, user: currentUser ?? undefined }
          )
          // Legacy synced-transcript batch pairs are excluded (the
          // per-message stream already renders that content).
          for (const pair of data.items) {
            const exchange = connectorPrivateExchangeFromMemory(pair)
            if (exchange) exchanges.push(exchange)
          }
          // Stop once the rail has content, or when history is exhausted.
          if (exchanges.length > 0 || !data.nextCursor) break
          cursor = data.nextCursor
        }
        // Newest-first API order → oldest-first for the stream.
        return exchanges.reverse()
      },
    }
  })

  // ------------------------------------------------------- streaming send
  const activeRun = (): ConnectorDittoRun | null => {
    const uid = user()?.uid
    const id = sessionID()
    return uid && id
      ? (connectorDittoRuns().get(connectorDittoRunKey(uid, id)) ?? null)
      : null
  }

  const exchanges = () => {
    // Guarded AND untracked: `.data` only after isPending, and never as a
    // tracked read — an unguarded read would suspend the surface's boundary
    // on every cold open, and a tracked one would flip it on every refetch.
    void sessionID()
    void user()?.uid
    const stored = pairsQuery.isPending
      ? []
      : (untrackedQueryData(pairsQuery) ?? [])
    const run = activeRun()
    const duplicate = run?.settledPairID()
    return duplicate && run
      ? stored.filter((exchange) => exchange.id !== duplicate)
      : stored
  }

  const pendingExchange = (): ConnectorPrivateExchange | null => {
    const run = activeRun()
    if (!run) return null
    return {
      id: "connector-ditto-pending",
      // An attachment-only ask has no words of its own; say what was sent so
      // the optimistic card is not a blank bubble.
      prompt:
        run.prompt ||
        (run.attachmentCount === 1
          ? "1 attachment"
          : `${run.attachmentCount} attachments`),
      response: run.streamText(),
      sentAt: run.sentAt,
      pending: true,
      tokenUsage: run.tokenUsage(),
    }
  }

  const send = (text: string, files: readonly File[] = []): void => {
    const trimmed = text.trim()
    // A file with no words is still a question ("what is this?"), so an
    // attachment-only ask is allowed — only an entirely empty one is a no-op.
    if ((!trimmed && files.length === 0) || activeRun() !== null) return
    const currentUser = user()
    const uid = currentUser?.uid
    const id = sessionID()
    if (!currentUser || !uid || !id) return
    const run = newConnectorDittoRun(trimmed, files.length)
    const key = connectorDittoRunKey(uid, id)
    setConnectorDittoRun(uid, id, run)

    // No files, no upload round trip: the ordinary ask must reach the stream
    // in the same tick it was submitted, not a microtask later.
    if (files.length === 0) {
      sendPrompt(currentUser, id, run, [])
      return
    }

    void uploadPromptAttachments(files, {
      user: currentUser,
      onError: (message) => toast.error(message),
    })
      .then((attachments) => sendPrompt(currentUser, id, run, attachments))
      .catch((error: unknown) => {
        if (connectorDittoRuns().get(key) === run) {
          setConnectorDittoRun(uid, id, null)
        }
        if (user()?.uid !== uid) return
        toast.error(connectorDittoErrorMessage(error))
        opts?.onSendError?.(trimmed, id)
      })
  }

  /** The streaming half, once anything attached has a URL. */
  const sendPrompt = (
    currentUser: NonNullable<ReturnType<typeof user>>,
    id: string,
    run: ConnectorDittoRun,
    attachments: PromptV2Content[]
  ): void => {
    const uid = currentUser.uid
    const key = connectorDittoRunKey(uid, id)
    const trimmed = run.prompt

    void prompt({
      user: currentUser,
      input: [
        ...(trimmed ? [{ type: "text" as const, content: trimmed }] : []),
        ...attachments,
      ],
      sessionId: id,
      source: "connector_private",
      textCallback: (chunk) => run.setStreamText((current) => current + chunk),
      revealTextCallback: (full) => run.setStreamText(full),
      onPairID: (pairID) => run.setSettledPairID(pairID),
      onUsage: (usage) => run.setTokenUsage(usage),
    })
      .then(async () => {
        // Refetch the durable pair BEFORE dropping the optimistic card so the
        // exchange never blinks out of the stream.
        await queryClient.invalidateQueries({
          queryKey: privatePairsQueryKey(id),
        })
        if (connectorDittoRuns().get(key) === run) {
          setConnectorDittoRun(uid, id, null)
        }
      })
      .catch((error: unknown) => {
        if (connectorDittoRuns().get(key) === run) {
          setConnectorDittoRun(uid, id, null)
        }
        // Auth can change while an async request is in flight. Never surface
        // user A's private prompt or error in user B's mounted composer.
        if (user()?.uid !== uid) return
        toast.error(connectorDittoErrorMessage(error))
        opts?.onSendError?.(trimmed, id)
      })
  }

  return {
    exchanges,
    pendingExchange,
    send,
    isSending: () => activeRun() !== null,
  }
}

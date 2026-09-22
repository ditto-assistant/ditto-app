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
import { type Accessor, batch, createSignal, type Setter } from "solid-js"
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
import type { ConnectorPrivateResult } from "@/lib/connectorPrivateOutcome"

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
  id: string
  prompt: string
  files: readonly File[]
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
  files: readonly File[]
): ConnectorDittoRun => {
  const [streamText, setStreamText] = createSignal("")
  const [tokenUsage, setTokenUsage] = createSignal<TokenUsage>()
  const [settledPairID, setSettledPairID] = createSignal<string | null>(null)
  return {
    id: `connector-private-${crypto.randomUUID()}`,
    prompt: promptText,
    files: [...files],
    attachmentCount: files.length,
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

interface SettledConnectorDittoRun {
  exchange: ConnectorPrivateResult
  pairID: string | null
  prompt: string
  files: readonly File[]
}

// A failed stream may have produced useful partial text, and a successful
// stream may finish before history contains its pair. Retain those results in
// this app session rather than erasing them (or continuing to say Thinking).
// These are NOT claimed to be durable saves. History remains the durable
// source after a page reload. Scope includes the immutable authenticated uid.
const [settledConnectorDittoRuns, setSettledConnectorDittoRuns] = createSignal(
  new Map<string, readonly SettledConnectorDittoRun[]>()
)

const retainConnectorDittoResult = (
  key: string,
  run: ConnectorDittoRun,
  errorMessage?: string
): void => {
  const response = run.streamText()
  const result: SettledConnectorDittoRun = {
    exchange: {
      id: run.id,
      prompt:
        run.prompt ||
        (run.attachmentCount === 1
          ? "1 attachment"
          : `${run.attachmentCount} attachments`),
      response,
      sentAt: run.sentAt,
      tokenUsage: run.tokenUsage(),
      pending: false,
      outcome: errorMessage ? "failed" : response.trim() ? "answer" : "empty",
      ...(errorMessage ? { errorMessage } : {}),
    },
    pairID: run.settledPairID(),
    prompt: run.prompt,
    files: run.files,
  }
  setSettledConnectorDittoRuns((current) => {
    const next = new Map(current)
    next.set(key, [...(current.get(key) ?? []), result].slice(-20))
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
  exchanges: Accessor<ConnectorPrivateResult[]>
  /** The in-flight optimistic exchange (streaming response), or null. */
  pendingExchange: Accessor<ConnectorPrivateExchange | null>
  /** Stream a private prompt into this session, with optional files to look
   *  at. No-op while one is in flight. */
  send: (text: string, files?: readonly File[]) => boolean
  isSending: Accessor<boolean>
  historyError: Accessor<boolean>
  refreshHistory: () => Promise<void>
  recoveryDraft: (exchangeID: string) => {
    text: string
    files: readonly File[]
  } | null
}

export function useConnectorDittoChat(
  sessionID: Accessor<string | null>,
  opts?: {
    /** Called when a send fails, with the prompt text and the session it
     *  targeted (to restore the draft — into that thread only). */
    onSendError?: (
      text: string,
      sessionID: string,
      files: readonly File[]
    ) => void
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
    const uid = user()?.uid
    const id = sessionID()
    const settled =
      uid && id
        ? (settledConnectorDittoRuns().get(connectorDittoRunKey(uid, id)) ?? [])
        : []
    const representedPairIDs = new Set(
      settled.flatMap((result) => (result.pairID ? [result.pairID] : []))
    )
    const pendingPairID = run?.settledPairID()
    if (pendingPairID) representedPairIDs.add(pendingPairID)
    return [
      ...stored.filter((exchange) => !representedPairIDs.has(exchange.id)),
      ...settled.map((result) => {
        const saved = result.pairID
          ? stored.find((exchange) => exchange.id === result.pairID)
          : undefined
        // History can acquire the answer after SSE closes. Prefer readable
        // durable content while retaining the row ID used during streaming.
        // A transport failure remains explicit even if it saved partial text.
        return saved?.response.trim() && result.exchange.outcome !== "failed"
          ? {
              ...saved,
              id: result.exchange.id,
              pending: false,
              outcome: "answer" as const,
            }
          : result.exchange
      }),
    ]
  }

  const pendingExchange = (): ConnectorPrivateExchange | null => {
    const run = activeRun()
    if (!run) return null
    return {
      id: run.id,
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

  const send = (text: string, files: readonly File[] = []): boolean => {
    const trimmed = text.trim()
    // A file with no words is still a question ("what is this?"), so an
    // attachment-only ask is allowed — only an entirely empty one is a no-op.
    if ((!trimmed && files.length === 0) || activeRun() !== null) return false
    const currentUser = user()
    const uid = currentUser?.uid
    const id = sessionID()
    if (!currentUser || !uid || !id) return false
    const run = newConnectorDittoRun(trimmed, files)
    const key = connectorDittoRunKey(uid, id)
    setConnectorDittoRun(uid, id, run)

    // No files, no upload round trip: the ordinary ask must reach the stream
    // in the same tick it was submitted, not a microtask later.
    if (files.length === 0) {
      sendPrompt(currentUser, id, run, [])
      return true
    }

    void uploadPromptAttachments(files, {
      user: currentUser,
      onError: (message) => {
        if (user()?.uid === uid) toast.error(message)
      },
    })
      .then((attachments) => {
        // Upload is preparation, not a submitted prompt. An account switch
        // must not start fresh work under the principal that was just left.
        if (user()?.uid !== uid) {
          batch(() => {
            retainConnectorDittoResult(
              key,
              run,
              "Not sent: the account changed during upload."
            )
            setConnectorDittoRun(uid, id, null)
          })
          return
        }
        sendPrompt(currentUser, id, run, attachments)
      })
      .catch((error: unknown) => failRun(currentUser, id, run, error))
    return true
  }

  const failRun = (
    currentUser: NonNullable<ReturnType<typeof user>>,
    id: string,
    run: ConnectorDittoRun,
    error: unknown
  ): void => {
    const uid = currentUser.uid
    const key = connectorDittoRunKey(uid, id)
    if (connectorDittoRuns().get(key) !== run) return
    const message = connectorDittoErrorMessage(error)
    batch(() => {
      retainConnectorDittoResult(key, run, message)
      setConnectorDittoRun(uid, id, null)
    })
    // Neither a toast nor a failed draft from A belongs in B's current view.
    if (user()?.uid !== uid) return
    toast.error(message)
    opts?.onSendError?.(run.prompt, id, run.files)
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
      onPairID: (pairID) => {
        run.setSettledPairID(pairID)
        // The SSE parser can flush approved text before delivering pair ID.
        // If that callback arrives after settlement, still reconcile the
        // durable pair without swapping the row identity the reader is using.
        setSettledConnectorDittoRuns((current) => {
          const results = current.get(key)
          if (!results?.some((entry) => entry.exchange.id === run.id))
            return current
          const next = new Map(current)
          next.set(
            key,
            results.map((entry) =>
              entry.exchange.id === run.id ? { ...entry, pairID } : entry
            )
          )
          return next
        })
      },
      onUsage: (usage) => run.setTokenUsage(usage),
    })
      .then((answer) => {
        if (connectorDittoRuns().get(key) !== run) return
        // Some transports return the final prose without another text event.
        if (answer.trim()) run.setStreamText(answer)
        batch(() => {
          retainConnectorDittoResult(key, run)
          setConnectorDittoRun(uid, id, null)
        })
        // Finishing the stream and refreshing history are separate outcomes.
        // A history failure must not turn a completed send into a retry (which
        // could execute the same external effect twice).
        void queryClient
          .invalidateQueries({
            queryKey: [...privatePairsQueryKey(id), uid],
          })
          .catch(() => {})
      })
      .catch((error: unknown) => failRun(currentUser, id, run, error))
  }

  return {
    exchanges,
    pendingExchange,
    send,
    isSending: () => activeRun() !== null,
    historyError: () => pairsQuery.isError,
    refreshHistory: async () => {
      await pairsQuery.refetch()
    },
    recoveryDraft: (exchangeID) => {
      const uid = user()?.uid
      const id = sessionID()
      if (!uid || !id) return null
      const result = settledConnectorDittoRuns()
        .get(connectorDittoRunKey(uid, id))
        ?.find((entry) => entry.exchange.id === exchangeID)
      return result ? { text: result.prompt, files: result.files } : null
    },
  }
}

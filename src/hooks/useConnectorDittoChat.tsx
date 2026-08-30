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
import { type Accessor, createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { z } from "zod"
import { prompt } from "@/api/LLM"
import { MemorySchema } from "@/api/memories"
import { useAuth } from "@/hooks/useAuth"
import {
  type ConnectorPrivateExchange,
  connectorPrivateExchangeFromMemory,
} from "@/lib/connectorChat"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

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

export interface UseConnectorDittoChatResult {
  /** Stored private exchanges, oldest→newest. [] while loading or on error. */
  exchanges: Accessor<ConnectorPrivateExchange[]>
  /** The in-flight optimistic exchange (streaming response), or null. */
  pendingExchange: Accessor<ConnectorPrivateExchange | null>
  /** Stream a private prompt into this session. No-op while one is in flight. */
  send: (text: string) => void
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
    const uid = user()?.uid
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
            { signal }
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
  const [pendingPrompt, setPendingPrompt] = createSignal<string | null>(null)
  const [pendingSentAt, setPendingSentAt] = createSignal(new Date())
  const [streamText, setStreamText] = createSignal("")
  // The completed turn's durable pair id (from the SSE pair event): while the
  // pending card is still up, the refetched copy of the SAME pair is filtered
  // out so the exchange never renders twice during the handoff frame.
  const [settledPairID, setSettledPairID] = createSignal<string | null>(null)

  const exchanges = () => {
    // Guarded read: `.data` only after isPending — an unguarded read here
    // would suspend the surface's boundary on every cold open.
    const stored = pairsQuery.isPending ? [] : (pairsQuery.data ?? [])
    const duplicate = settledPairID()
    return duplicate && pendingPrompt() !== null
      ? stored.filter((exchange) => exchange.id !== duplicate)
      : stored
  }

  const pendingExchange = (): ConnectorPrivateExchange | null => {
    const promptText = pendingPrompt()
    if (promptText === null) return null
    return {
      id: "connector-ditto-pending",
      prompt: promptText,
      response: streamText(),
      sentAt: pendingSentAt(),
      pending: true,
    }
  }

  const send = (text: string): void => {
    const trimmed = text.trim()
    if (!trimmed || pendingPrompt() !== null) return
    const id = sessionID()
    if (!id) return
    setSettledPairID(null)
    setStreamText("")
    setPendingSentAt(new Date())
    setPendingPrompt(trimmed)

    void prompt({
      input: [{ type: "text", content: trimmed }],
      sessionId: id,
      textCallback: (chunk) => setStreamText((current) => current + chunk),
      revealTextCallback: (full) => setStreamText(full),
      onPairID: (pairID) => setSettledPairID(pairID),
    })
      .then(async () => {
        // Refetch the durable pair BEFORE dropping the optimistic card so the
        // exchange never blinks out of the stream.
        await queryClient.invalidateQueries({
          queryKey: privatePairsQueryKey(id),
        })
        setPendingPrompt(null)
        setStreamText("")
      })
      .catch((error: unknown) => {
        setPendingPrompt(null)
        setStreamText("")
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Ditto could not answer. Try again."
        toast.error(message)
        opts?.onSendError?.(trimmed, id)
      })
  }

  return {
    exchanges,
    pendingExchange,
    send,
    isSending: () => pendingPrompt() !== null,
  }
}

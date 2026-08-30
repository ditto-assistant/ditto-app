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

import { useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { z } from "zod"
import { prompt } from "@/api/LLM"
import { MemorySchema } from "@/api/memories"
import {
  type ConnectorPrivateExchange,
  connectorPrivateExchangeFromMemory,
} from "@/lib/connectorChat"
import { useDittoQuery } from "@/lib/useDittoQuery"

/** Memory pairs the private rail keeps in view; older history stays reachable
 *  through the legacy fallback view, so a single generous page is enough. */
const PRIVATE_PAIRS_LIMIT = 50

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
    /** Called when a send fails, with the prompt text (to restore the draft). */
    onSendError?: (text: string) => void
  }
): UseConnectorDittoChatResult {
  const queryClient = useQueryClient()

  const pairsQuery = useDittoQuery({
    queryKey: () => privatePairsQueryKey(sessionID()),
    url: (uid) => {
      const params = new URLSearchParams({
        limit: String(PRIVATE_PAIRS_LIMIT),
        session_id: sessionID() ?? "",
      })
      return `/api/v2/users/${uid}/conversations?${params}`
    },
    schema: PrivatePairsResponseSchema,
    // Newest-first API order → oldest-first for the stream, with legacy
    // synced-transcript batch pairs excluded (the per-message stream already
    // renders that content).
    transform: (data) =>
      data.items
        .map(connectorPrivateExchangeFromMemory)
        .filter((exchange): exchange is ConnectorPrivateExchange => !!exchange)
        .reverse(),
    enabled: () => !!sessionID(),
    staleTime: 60 * 1000,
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
        opts?.onSendError?.(trimmed)
      })
  }

  return {
    exchanges,
    pendingExchange,
    send,
    isSending: () => pendingPrompt() !== null,
  }
}

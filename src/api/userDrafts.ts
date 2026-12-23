import { z } from "zod"
import {
  getSharedAgentForThread,
  isSharedAgentsLoading,
  waitForSharedAgentsRegistry,
} from "@/api/agentShares"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

/**
 * One composer's persisted draft.
 *
 * `metadata` and `updatedAt` are written by the v5 endpoint and were
 * previously dropped on the floor here. They are load-bearing now:
 * `updatedAt` is how a late GET is compared against the local mirror
 * (see `resolveDraftHydration`), and `metadata` carries the reply context and
 * attachment references that make a restored draft usable rather than just
 * textual. Both stay tolerant — an older backend omits them.
 */
const DraftMetadataSchema = z.object({
  attachments: z
    .array(
      z.object({
        name: z.string(),
        size: z.number().optional().default(0),
        type: z.string().optional().default(""),
        sha256: z.string().optional(),
      })
    )
    .optional(),
  replyTo: z
    .object({
      messageId: z.string(),
      role: z.enum(["user", "assistant"]).optional(),
      available: z.boolean().optional(),
      preview: z.string().optional().default(""),
      author: z.string().optional(),
      authorUID: z.string().optional(),
    })
    .optional(),
  editingMessageId: z.string().optional(),
  // Local editor context for an owned target outside the currently loaded page.
  // Keep only identity/ownership/time; never persist attachment URLs or bodies.
  editingMessage: z
    .object({
      id: z.string(),
      messageId: z.string(),
      isFromSelf: z.literal(true),
      sentAt: z.string(),
      senderId: z.string(),
      senderName: z.string(),
      editedAt: z.string(),
    })
    .optional(),
  mentions: z
    .array(z.object({ userId: z.string(), label: z.string() }))
    .optional(),
  /**
   * Which composer the text was written for, on a surface that has more
   * than one. A connected-chat conversation has a PLATFORM composer (this
   * goes to Telegram) and a private "ask Ditto" composer (nobody else ever
   * sees it), and the choice is otherwise in-memory only. Restoring the
   * text without it could put a private question about a chat into the box
   * that posts to that chat — so the mode is part of the draft.
   */
  composerMode: z.enum(["thread", "ditto"]).optional(),
  // Written before a connector send starts, so a lost response or reload
  // retries the original operation rather than posting another message.
  connectorSend: z
    .object({ actionId: z.string(), payload: z.string() })
    .optional(),
  // A changed composer no longer belongs to the send, but may return to its
  // exact payload before the receipt is known. Keep its retry identity apart
  // from the ownership marker above.
  connectorRetry: z
    .object({ actionId: z.string(), payload: z.string() })
    .optional(),
})

export const AgentDraftSchema = z.object({
  agentID: z.string().optional().default("main"),
  kgID: z.string().optional().default(""),
  prompt: z.string(),
  metadata: DraftMetadataSchema.nullish()
    .transform((value) => value ?? undefined)
    .optional(),
  updatedAt: z
    .string()
    .nullish()
    .transform((value) => {
      if (!value) return 0
      const parsed = Date.parse(value)
      return Number.isFinite(parsed) ? parsed : 0
    }),
})
export type AgentDraft = z.infer<typeof AgentDraftSchema>
export type AgentDraftMetadata = z.infer<typeof DraftMetadataSchema>

/**
 * Draft storage is per-agent, keyed by the active thread/agent id ("main" for
 * the default thread). These hit the agent-scoped endpoints
 * (GET/PATCH/DELETE /api/v5/agents/{id}/draft) so each composer keeps its own
 * in-progress text; the GET side is fetched by `useComposerDraft` via
 * useDittoQuery.
 *
 * `kgID === null` OMITS the `kg` query parameter entirely, which is not the
 * same as passing "". An explicit `kg` must match the thread's own persisted
 * workspace or the server answers 409; omitting it lets the server derive the
 * workspace from the thread itself. Connected-chat sessions live under their
 * connection's graph rather than whatever graph the app has active, so they
 * must omit it.
 */
export const agentDraftPath = (agentID: string, kgID: string | null) => {
  const base = `/api/v5/agents/${encodeURIComponent(agentID)}/draft`
  if (kgID === null) return base
  if (!kgID) {
    const sharedOwner = getSharedAgentForThread(agentID)?.ownerUid
    if (sharedOwner) {
      return `${base}?agentOwner=${encodeURIComponent(sharedOwner)}`
    }
  }
  return `${base}?kg=${encodeURIComponent(kgID)}`
}

/** Persist a composer's draft (PATCH). */
export async function saveAgentDraft(
  agentID: string,
  kgID: string | null,
  prompt: string,
  metadata: AgentDraftMetadata | undefined,
  expectedUserID: string
) {
  if (
    kgID === "" &&
    agentID !== "main" &&
    !getSharedAgentForThread(agentID) &&
    isSharedAgentsLoading()
  ) {
    await waitForSharedAgentsRegistry()
  }
  return fetchDittoAPI(agentDraftPath(agentID, kgID), AgentDraftSchema, {
    method: "PATCH",
    body: metadata ? { prompt, metadata } : { prompt },
    expectedUserID,
    // The unload flush issues this while the document is going away; without
    // keepalive the browser cancels it and the server copy stays stale.
    keepalive: true,
  })
}

/** Clear a composer's draft (DELETE) — used when the composer is emptied/sent. */
export async function deleteAgentDraft(
  agentID: string,
  kgID: string | null,
  expectedUserID: string
) {
  if (
    kgID === "" &&
    agentID !== "main" &&
    !getSharedAgentForThread(agentID) &&
    isSharedAgentsLoading()
  ) {
    await waitForSharedAgentsRegistry()
  }
  return fetchDittoAPI(agentDraftPath(agentID, kgID), z.void(), {
    method: "DELETE",
    expectedUserID,
    keepalive: true,
  })
}

export const AgentDraftEmoteSchema = z.object({
  mood: z.string().optional().default(""),
  phase: z.string().optional().default("draft"),
  motion: z.string().optional().default(""),
  confidence: z.number().optional(),
  decided: z.boolean().optional().default(false),
})
export type AgentDraftEmote = z.infer<typeof AgentDraftEmoteSchema>

export const agentDraftEmotePath = (agentID: string) =>
  `/api/v5/agents/${encodeURIComponent(agentID || "main")}/draft/emote`

/**
 * REST fallback for live draft sentiment classification when the agent-chat
 * WebSocket is not open. Never persists or modifies the stored draft.
 */
export function classifyAgentDraftEmote(
  agentID: string,
  prompt: string,
  expectedUserID: string,
  signal?: AbortSignal
) {
  return fetchDittoAPI(agentDraftEmotePath(agentID), AgentDraftEmoteSchema, {
    method: "POST",
    body: { prompt },
    expectedUserID,
    signal,
  })
}

import type { InfiniteData, QueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal, type Setter } from "solid-js"
import { z } from "zod"
import { type ChatSocketEvent } from "@/api/chatSocket"
import { type ToolApproval, ToolApprovalSchema } from "@/api/chatToolApprovals"
import {
  type ComposioActionProposalResponse,
  ComposioActionProposalResponseSchema,
} from "@/api/composio"
import {
  type FeaturesResponse,
  FLAG_RECIPE_RUN_APPROVAL_NOTICES,
} from "@/api/features"
import { refreshAgentDirectoryHeads } from "@/hooks/useChatAgentDirectory"
import { featuresQueryKey } from "@/hooks/useFeatures"
import { toolApprovalQueryKey } from "@/hooks/useToolApproval"
import { registerGenUIAnswer } from "@/lib/genUIAnswers"
import { clearGenUIDraft } from "@/lib/genUIDrafts"
import type { ChatCardStatusRead } from "@/api/recipes"
import type { Memory } from "@/types/memory"

const composioProposalCacheKey = (uid: string, proposalId: string) =>
  ["composio-action-proposal", uid, proposalId] as const

export const CHAT_CARD_STATE_CAPABILITY = "chat_card_state_v1"
export const CHAT_CARD_UPDATED_EVENT = "chat.card.updated"

const MAX_HYDRATED_CARDS = 1000

export const QuestionAnswerSchema = z.object({
  uiId: z.string(),
  actionId: z.string().optional(),
  actionLabel: z.string().optional(),
  cardTitle: z.string().optional(),
  response: z.string(),
})

export type QuestionAnswer = z.infer<typeof QuestionAnswerSchema>

export const ChatCardStateSchema = z.object({
  cardKey: z.string(),
  kind: z.string(),
  cardId: z.string(),
  status: z.string(),
  decidedByUid: z.string().optional(),
  decidedAt: z.string().optional(),
  decisionMetadata: z.record(z.string(), z.unknown()).optional(),
  toolApproval: z.unknown().optional(),
  composioAction: z.unknown().optional(),
  recipeId: z.string().optional(),
  automationId: z.string().optional(),
  runId: z.string().optional(),
  answer: QuestionAnswerSchema.optional(),
  graphId: z.string().optional(),
  sessionId: z.string().optional(),
  pairId: z.string().optional(),
  updatedAt: z.string().optional(),
})

export type ChatCardState = z.infer<typeof ChatCardStateSchema>

export const toolApprovalCardKey = (approvalId: string) =>
  `tool_approval:${approvalId}`
export const composioActionCardKey = (proposalId: string) =>
  `composio_action:${proposalId}`
export const chatCardStateKey = (toolCallId: string) =>
  `chat_card:${toolCallId}`
export const genUICardKey = (uiId: string) => `gen_ui:${uiId}`
export const jobApprovalCardKey = (jobId: string) => `job_approval:${jobId}`
export const workflowApprovalCardKey = (workflowId: string) =>
  `workflow_approval:${workflowId}`

const scopedKey = (uid: string, cardKey: string) => `${uid}\x00${cardKey}`

// Synchronous + per-key reactive registry of server-authoritative card states
// hydrated from conversation history responses or live chat.card.updated
// WebSocket frames. Reading synchronously avoids a first-render GET race before
// Solid flushes signals, while per-key signals ensure updating one card never
// re-runs unrelated cards' memos or query option accessors.
const hydratedCardMap = new Map<string, ChatCardState>()
const cardKeySignals = new Map<string, [Accessor<number>, Setter<number>]>()
const [unhydratedVersion, setUnhydratedVersion] = createSignal(0)

function signalForHydratedKey(key: string): [Accessor<number>, Setter<number>] {
  let pair = cardKeySignals.get(key)
  if (!pair) {
    pair = createSignal(0)
    cardKeySignals.set(key, pair)
  }
  return pair
}

export function hydratedCardState(
  uid: string | undefined,
  cardKey: string | undefined
): ChatCardState | undefined {
  if (!uid || !cardKey) return undefined
  const key = scopedKey(uid, cardKey)
  const existing = hydratedCardMap.get(key)
  if (existing === undefined) {
    // Do not allocate a per-key signal for unhydrated probes; subscribe to a
    // single lightweight signal that fires only when a brand-new key enters
    // hydratedCardMap, keeping cardKeySignals strictly bounded to hydrated entries.
    unhydratedVersion()
    return hydratedCardMap.get(key)
  }
  signalForHydratedKey(key)[0]()
  return hydratedCardMap.get(key)
}

export function isCardHydrated(
  uid: string | undefined,
  cardKey: string | undefined
): boolean {
  return hydratedCardState(uid, cardKey) !== undefined
}

function recordHydratedCard(uid: string, state: ChatCardState): void {
  if (!uid || !state.cardKey) return
  const key = scopedKey(uid, state.cardKey)
  const previous = hydratedCardMap.get(key)
  const isNewKey = !previous
  hydratedCardMap.delete(key)
  // An update may leave out where the card is. It doesn't move.
  hydratedCardMap.set(key, {
    ...state,
    graphId: state.graphId ?? previous?.graphId,
    sessionId: state.sessionId ?? previous?.sessionId,
    pairId: state.pairId ?? previous?.pairId,
  })
  while (hydratedCardMap.size > MAX_HYDRATED_CARDS) {
    const oldestKey = hydratedCardMap.keys().next().value
    if (oldestKey === undefined) break
    hydratedCardMap.delete(oldestKey)
    const oldSig = cardKeySignals.get(oldestKey)
    if (oldSig) {
      oldSig[1]((v) => v + 1)
      cardKeySignals.delete(oldestKey)
    }
  }
  const existingSig = cardKeySignals.get(key)
  if (existingSig) {
    existingSig[1]((v) => v + 1)
  }
  if (isNewKey) {
    setUnhydratedVersion((v) => v + 1)
  }
}

/** Test-only reset. */
export function clearHydratedChatCardStates(): void {
  hydratedCardMap.clear()
  for (const [, setVersion] of cardKeySignals.values()) {
    setVersion((v) => v + 1)
  }
  cardKeySignals.clear()
  setUnhydratedVersion((v) => v + 1)
}

const PENDING_LIKE_STATUSES = new Set([
  "pending",
  "awaiting_confirmation",
  "awaiting_approval",
])

const SETTLED_STATUSES = new Set([
  "applied",
  "approved",
  "rejected",
  "denied",
  "dismissed",
  "answered",
  "failed",
  "expired",
  "cancelled",
])

const SETTLED_TOOL_STATUSES = new Set([
  "applied",
  "approved",
  "rejected",
  "denied",
  "failed",
  "expired",
  "cancelled",
])

export const RECIPE_RUN_STARTED_STATUSES: ReadonlySet<string> = new Set([
  "applied",
  "committed",
  "started",
  "ran",
  "confirmed",
])

function recipeRunApprovalNoticesEnabled(
  queryClient: QueryClient,
  uid: string
): boolean {
  if (!uid) return false
  const data = queryClient.getQueryData<FeaturesResponse>(featuresQueryKey(uid))
  return data?.features?.[FLAG_RECIPE_RUN_APPROVAL_NOTICES] === true
}

function normalizeIncomingCardState(
  existing: ChatCardState | undefined,
  incoming: ChatCardState,
  recipeRunNoticesEnabled: boolean
): ChatCardState {
  if (
    !recipeRunNoticesEnabled ||
    incoming.kind !== "recipe_run_proposal" ||
    !existing ||
    !RECIPE_RUN_STARTED_STATUSES.has(existing.status)
  ) {
    return incoming
  }
  // Once a workflow Run card has already started (started, applied, etc.),
  // never let an outcome frame with status "approved" (and no runId) or a late
  // "dismissed" frame downgrade it.
  if (
    incoming.status === "approved" ||
    incoming.status === "dismissed" ||
    incoming.status === "started"
  ) {
    return {
      ...incoming,
      status: existing.status,
      runId: incoming.runId || existing.runId,
      recipeId: incoming.recipeId || existing.recipeId,
    }
  }
  return incoming
}

function shouldAdoptCardState(
  existing: ChatCardState | undefined,
  incoming: ChatCardState,
  recipeRunNoticesEnabled = false
): boolean {
  if (!existing) return true
  const existingMs = existing.updatedAt
    ? Date.parse(existing.updatedAt)
    : Number.NaN
  const incomingMs = incoming.updatedAt
    ? Date.parse(incoming.updatedAt)
    : Number.NaN
  if (
    Number.isFinite(existingMs) &&
    Number.isFinite(incomingMs) &&
    existingMs > incomingMs
  ) {
    return false
  }
  const existingSettled =
    SETTLED_STATUSES.has(existing.status) ||
    (recipeRunNoticesEnabled &&
      RECIPE_RUN_STARTED_STATUSES.has(existing.status))
  // Never let a stale pending snapshot downgrade a settled state unless it
  // carries a strictly newer server timestamp.
  if (
    existingSettled &&
    PENDING_LIKE_STATUSES.has(incoming.status) &&
    !(
      Number.isFinite(existingMs) &&
      Number.isFinite(incomingMs) &&
      incomingMs > existingMs
    )
  ) {
    return false
  }
  return true
}

const VALID_TOOL_APPROVAL_STATUSES = new Set<ToolApproval["status"]>([
  "pending",
  "applying",
  "applied",
  "rejected",
  "failed",
  "expired",
])

const VALID_COMPOSIO_STATUSES = new Set<
  ComposioActionProposalResponse["status"]
>(["pending", "executing", "approved", "denied", "failed", "expired"])

function patchCardStateIntoQueryCaches(
  queryClient: QueryClient,
  uid: string,
  rawState: ChatCardState
): void {
  const recipeRunNoticesEnabled = recipeRunApprovalNoticesEnabled(
    queryClient,
    uid
  )
  const existing = hydratedCardMap.get(scopedKey(uid, rawState.cardKey))
  if (!shouldAdoptCardState(existing, rawState, recipeRunNoticesEnabled)) return
  const state = normalizeIncomingCardState(
    existing,
    rawState,
    recipeRunNoticesEnabled
  )

  switch (state.kind) {
    case "tool_approval_proposal": {
      if (state.toolApproval !== undefined) {
        const parsed = ToolApprovalSchema.safeParse(state.toolApproval)
        if (!parsed.success) {
          // Do not register as hydrated when payload validation fails, so the
          // fallback GET can still load the authoritative row.
          return
        }
        queryClient.setQueryData(
          [...toolApprovalQueryKey(state.cardId), uid],
          parsed.data
        )
        recordHydratedCard(uid, state)
        return
      }
      // Status-only frame (shared-thread mirror or `unavailable` from history):
      // record status in registry and patch any already-cached entitled row in
      // place without writing a synthetic row into a non-decider's cache.
      recordHydratedCard(uid, state)
      if (
        VALID_TOOL_APPROVAL_STATUSES.has(state.status as ToolApproval["status"])
      ) {
        const qk = [...toolApprovalQueryKey(state.cardId), uid]
        queryClient.setQueryData<ToolApproval>(qk, (cached) => {
          if (!cached || cached.status === state.status) return cached
          return {
            ...cached,
            status: state.status as ToolApproval["status"],
          }
        })
      }
      return
    }

    case "composio_action_proposal": {
      if (state.composioAction !== undefined) {
        const parsed = ComposioActionProposalResponseSchema.safeParse(
          state.composioAction
        )
        if (!parsed.success) {
          return
        }
        queryClient.setQueryData(
          composioProposalCacheKey(uid, state.cardId),
          parsed.data
        )
        recordHydratedCard(uid, state)
        return
      }
      recordHydratedCard(uid, state)
      if (
        VALID_COMPOSIO_STATUSES.has(
          state.status as ComposioActionProposalResponse["status"]
        )
      ) {
        const qk = composioProposalCacheKey(uid, state.cardId)
        queryClient.setQueryData<ComposioActionProposalResponse>(
          qk,
          (cached) => {
            if (!cached || cached.status === state.status) return cached
            return {
              ...cached,
              status: state.status as ComposioActionProposalResponse["status"],
            }
          }
        )
      }
      return
    }

    case "gen_ui": {
      recordHydratedCard(uid, state)
      if (state.status === "answered" && state.answer?.response) {
        registerGenUIAnswer(state.cardId, {
          label: state.answer.actionLabel ?? "",
          response: state.answer.response,
          actionId: state.answer.actionId,
        })
        clearGenUIDraft(state.cardId, uid)
      }
      return
    }

    case "job_approval_proposal": {
      recordHydratedCard(uid, state)
      queryClient.setQueriesData<Record<string, unknown>>(
        { queryKey: ["agent-job", state.cardId] },
        (cached) => {
          if (!cached || typeof cached !== "object") return cached
          if (cached.status === state.status) return cached
          return { ...cached, status: state.status }
        }
      )
      return
    }

    case "workflow_approval_proposal": {
      recordHydratedCard(uid, state)
      queryClient.setQueriesData<Record<string, unknown>>(
        { queryKey: ["agent-workflow", state.cardId] },
        (cached) => {
          if (!cached || typeof cached !== "object") return cached
          if (cached.status === state.status) return cached
          return { ...cached, status: state.status }
        }
      )
      return
    }

    default: {
      // recipe_proposal, recipe_update_proposal, recipe_run_proposal,
      // feedback_followup_proposal, workflow-authoring:* and other chat cards.
      recordHydratedCard(uid, state)
      const key = ["chat-card-status", uid, state.cardId]
      // A history refresh repeats the applied decision without its run IDs.
      // Keep the authorized status GET's receipt only for this same save.
      const previous =
        state.cardId.startsWith("workflow-authoring:") &&
        state.status === "applied" &&
        state.recipeId &&
        (!state.decidedByUid || state.decidedByUid === uid)
          ? queryClient.getQueryData<ChatCardStatusRead>(key)
          : undefined
      queryClient.setQueryData(key, {
        ...(previous?.status === "applied" &&
        previous.recipeId === state.recipeId
          ? {
              lastRunId: previous.lastRunId,
              overlappingRunIds: previous.overlappingRunIds,
            }
          : {}),
        status: state.status,
        recipeId: state.recipeId ?? "",
        automationId: state.automationId ?? "",
      })
      return
    }
  }
}

type ConversationPage = { items: Memory[]; nextCursor: string }

function patchCardEnvelopeOutput(
  output: string,
  state: ChatCardState
): string | null {
  let env: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(output)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null
    }
    env = parsed as Record<string, unknown>
  } catch {
    return null
  }
  const kind = typeof env.kind === "string" ? env.kind : ""
  if (!kind) return null

  const spec =
    env.spec && typeof env.spec === "object" && !Array.isArray(env.spec)
      ? (env.spec as Record<string, unknown>)
      : undefined

  let matches = false
  if (
    state.kind === "tool_approval_proposal" &&
    kind === "tool_approval_proposal"
  ) {
    const id =
      (typeof spec?.approvalId === "string" && spec.approvalId) ||
      (typeof env.approvalId === "string" && env.approvalId) ||
      ""
    matches = id === state.cardId
  } else if (
    state.kind === "composio_action_proposal" &&
    kind === "composio_action_proposal"
  ) {
    const id =
      (typeof env.proposalId === "string" && env.proposalId) ||
      (typeof spec?.proposalId === "string" && spec.proposalId) ||
      ""
    matches = id === state.cardId
  } else if (
    state.kind === "job_approval_proposal" &&
    kind === "job_approval_proposal"
  ) {
    matches = env.jobId === state.cardId
  } else if (
    state.kind === "workflow_approval_proposal" &&
    kind === "workflow_approval_proposal"
  ) {
    matches = env.workflowId === state.cardId
  } else if (
    kind === "recipe_proposal" ||
    kind === "recipe_update_proposal" ||
    kind === "recipe_run_proposal" ||
    kind === "feedback_followup_proposal"
  ) {
    const opId =
      typeof env.authoringOperationId === "string"
        ? `workflow-authoring:${env.authoringOperationId}`
        : ""
    matches = opId === state.cardId
  }

  if (!matches) return null

  const next: Record<string, unknown> = { ...env, status: state.status }
  if (state.recipeId) next.appliedRecipeId = state.recipeId
  if (state.automationId) next.appliedAutomationId = state.automationId
  if (state.runId) next.runId = state.runId
  return JSON.stringify(next)
}

function patchConversationFeedCaches(
  queryClient: QueryClient,
  uid: string,
  state: ChatCardState
): void {
  if (state.kind === "gen_ui") return
  const recipeRunNoticesEnabled = recipeRunApprovalNoticesEnabled(
    queryClient,
    uid
  )
  queryClient.setQueriesData<InfiniteData<ConversationPage>>(
    { queryKey: ["conversations", uid] },
    (existing) => {
      if (!existing || !Array.isArray(existing.pages)) return existing
      let changedAny = false
      const nextPages = existing.pages.map((page) => {
        let pageChanged = false
        const nextItems = page.items.map((item) => {
          if (!Array.isArray(item.output) || item.output.length === 0) {
            return item
          }
          let itemChanged = false
          const nextOutput = item.output.map((part) => {
            const tcr = part.toolCallResponse
            if (!tcr?.output) return part
            const isDirectChatCardMatch =
              state.cardKey.startsWith("chat_card:") && tcr.id === state.cardId
            let patched = patchCardEnvelopeOutput(tcr.output, state)
            if (!patched && isDirectChatCardMatch) {
              try {
                const parsed = JSON.parse(tcr.output) as Record<string, unknown>
                if (parsed && typeof parsed === "object") {
                  const existingStatus =
                    typeof parsed.status === "string" ? parsed.status : ""
                  const alreadyStartedRun =
                    recipeRunNoticesEnabled &&
                    parsed.kind === "recipe_run_proposal" &&
                    (RECIPE_RUN_STARTED_STATUSES.has(existingStatus) ||
                      (typeof parsed.runId === "string" &&
                        parsed.runId.length > 0))
                  const nextStatus =
                    alreadyStartedRun &&
                    (state.status === "approved" ||
                      state.status === "dismissed")
                      ? existingStatus || "started"
                      : state.status
                  const nextObj: Record<string, unknown> = {
                    ...parsed,
                    status: nextStatus,
                  }
                  if (state.recipeId) nextObj.appliedRecipeId = state.recipeId
                  if (state.automationId)
                    nextObj.appliedAutomationId = state.automationId
                  if (state.runId) nextObj.runId = state.runId
                  patched = JSON.stringify(nextObj)
                }
              } catch {
                patched = null
              }
            }
            if (!patched || patched === tcr.output) return part
            itemChanged = true
            return {
              ...part,
              toolCallResponse: { ...tcr, output: patched },
            }
          })
          if (!itemChanged) return item
          pageChanged = true
          return { ...item, output: nextOutput }
        })
        if (!pageChanged) return page
        changedAny = true
        return { ...page, items: nextItems }
      })
      if (!changedAny) return existing
      return { ...existing, pages: nextPages }
    }
  )
}

/**
 * Synchronize a server-returned ToolApproval row (from an approve/reject
 * response or a recovery refetch) into the query cache, hydrated card registry,
 * and cached conversation feed envelopes so sibling cards and remounts mirror
 * the settled state immediately even if WebSocket delivery is delayed or missed.
 */
export function syncToolApprovalCardState(
  queryClient: QueryClient,
  uid: string,
  approval: ToolApproval
): void {
  if (!uid || !approval?.id) return
  const cardKey = toolApprovalCardKey(approval.id)
  const existing = hydratedCardMap.get(scopedKey(uid, cardKey))
  // Never let a stale pending or applying refetch overwrite an already-settled
  // hydrated card state (for example after a realtime chat.card.updated event).
  if (
    existing &&
    SETTLED_STATUSES.has(existing.status) &&
    !SETTLED_TOOL_STATUSES.has(approval.status)
  ) {
    return
  }
  const existingMs = existing?.updatedAt
    ? Date.parse(existing.updatedAt)
    : Number.NaN
  const nextMs = Number.isFinite(existingMs)
    ? Math.max(Date.now(), existingMs + 1)
    : Date.now()
  const state: ChatCardState = {
    cardKey,
    kind: "tool_approval_proposal",
    cardId: approval.id,
    status: approval.status,
    toolApproval: approval,
    updatedAt: new Date(nextMs).toISOString(),
  }
  if (!shouldAdoptCardState(existing, state)) return
  queryClient.setQueryData(
    [...toolApprovalQueryKey(approval.id), uid],
    approval
  )
  recordHydratedCard(uid, state)
  patchConversationFeedCaches(queryClient, uid, state)
}

/**
 * Hydrate all server-authoritative card states returned on a conversation
 * history page directly into QueryClient caches and the reactive registry so
 * mounted cards render immediately with zero per-card GET requests.
 *
 * Preserves any newer realtime state already mirrored via WebSocket so a
 * late-resolving history fetch never reverts a decided card back to pending.
 *
 * A history page doesn't repeat which chat its cards are in, so the caller says
 * which one it read.
 */
export function hydrateChatCardStates(
  queryClient: QueryClient,
  uid: string,
  cardStates: Readonly<Record<string, ChatCardState>> | undefined,
  thread?: { graphId: string; sessionId: string }
): void {
  if (!uid || !cardStates) return
  for (const state of Object.values(cardStates)) {
    if (!state?.cardKey || !state.cardId) continue
    const known = hydratedCardMap.get(scopedKey(uid, state.cardKey))
    patchCardStateIntoQueryCaches(queryClient, uid, {
      ...state,
      graphId: state.graphId ?? known?.graphId ?? thread?.graphId,
      sessionId: state.sessionId ?? known?.sessionId ?? thread?.sessionId,
    })
  }
}

/**
 * Apply a live `chat.card.updated` WebSocket event to local card caches and
 * cached conversation feed pages so sibling clients mirror decisions and
 * question answers in realtime without polling or refresh.
 */
export function applyChatCardRealtimeEvent(
  event: ChatSocketEvent,
  uid: string,
  queryClient: QueryClient
): boolean {
  if (event.type !== CHAT_CARD_UPDATED_EVENT) return false
  const parsed = ChatCardStateSchema.safeParse(event.data)
  if (!parsed.success) return true
  const recipeRunNoticesEnabled = recipeRunApprovalNoticesEnabled(
    queryClient,
    uid
  )
  const existing = hydratedCardMap.get(scopedKey(uid, parsed.data.cardKey))
  if (!shouldAdoptCardState(existing, parsed.data, recipeRunNoticesEnabled)) {
    return true
  }
  const state = normalizeIncomingCardState(
    existing,
    parsed.data,
    recipeRunNoticesEnabled
  )
  patchCardStateIntoQueryCaches(queryClient, uid, state)
  patchConversationFeedCaches(queryClient, uid, state)
  const isWorkflowSaveCard =
    state.kind === "recipe_proposal" ||
    state.kind === "recipe_update_proposal" ||
    state.cardId.startsWith("workflow-authoring:")
  if (
    isWorkflowSaveCard &&
    state.status === "applied" &&
    (existing?.status !== "applied" ||
      existing?.recipeId !== state.recipeId ||
      existing?.automationId !== state.automationId)
  ) {
    // Live workflow saves (including chat.card.updated frames emitted before
    // the authoring HTTP response finishes) invalidate workflow/schedule lists
    // immediately so newly mounted WorkflowCards don't sit on stale caches.
    // Do not clear an existing deletion marker: a delayed applied frame can
    // arrive after the user already deleted that workflow in this session.
    void queryClient.invalidateQueries({ queryKey: ["recipes"] })
    void queryClient.invalidateQueries({ queryKey: ["automations"] })
    if (state.recipeId) {
      void queryClient.invalidateQueries({
        queryKey: ["recipe", state.recipeId],
      })
    }
  }
  if (
    (state.kind === "tool_approval_proposal" ||
      state.kind === "composio_action_proposal") &&
    SETTLED_TOOL_STATUSES.has(state.status)
  ) {
    void refreshAgentDirectoryHeads(queryClient)
  }
  return true
}

import type { InfiniteData, QueryClient } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { z } from "zod"
import { type ChatSocketEvent } from "@/api/chatSocket"
import { ToolApprovalSchema } from "@/api/chatToolApprovals"
import { ComposioActionProposalResponseSchema } from "@/api/composio"
import { refreshAgentDirectoryHeads } from "@/hooks/useChatAgentDirectory"
import { toolApprovalQueryKey } from "@/hooks/useToolApproval"
import { registerGenUIAnswer } from "@/lib/genUIAnswers"
import { clearGenUIDraft } from "@/lib/genUIDrafts"
import type { Memory } from "@/types/memory"

const composioProposalCacheKey = (uid: string, proposalId: string) =>
  ["composio-action-proposal", uid, proposalId] as const

export const CHAT_CARD_STATE_CAPABILITY = "chat_card_state_v1"
export const CHAT_CARD_UPDATED_EVENT = "chat.card.updated"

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

// Synchronous + reactive registry of server-authoritative card states hydrated
// from conversation history responses or live chat.card.updated WebSocket frames.
// Reading synchronously avoids a first-render GET race before Solid flushes
// signals, while tracking the version signal keeps memos/effects reactive.
const hydratedCardMap = new Map<string, ChatCardState>()
const [hydratedCardsVersion, setHydratedCardsVersion] = createSignal(0)

export function hydratedCardState(
  uid: string | undefined,
  cardKey: string | undefined
): ChatCardState | undefined {
  hydratedCardsVersion()
  if (!uid || !cardKey) return undefined
  return hydratedCardMap.get(scopedKey(uid, cardKey))
}

export function isCardHydrated(
  uid: string | undefined,
  cardKey: string | undefined
): boolean {
  return hydratedCardState(uid, cardKey) !== undefined
}

function recordHydratedCard(uid: string, state: ChatCardState): void {
  if (!uid || !state.cardKey) return
  hydratedCardMap.set(scopedKey(uid, state.cardKey), state)
  setHydratedCardsVersion((v) => v + 1)
}

/** Test-only reset. */
export function clearHydratedChatCardStates(): void {
  hydratedCardMap.clear()
  setHydratedCardsVersion((v) => v + 1)
}

const SETTLED_TOOL_STATUSES = new Set([
  "applied",
  "approved",
  "rejected",
  "denied",
  "failed",
  "expired",
  "cancelled",
])

function patchCardStateIntoQueryCaches(
  queryClient: QueryClient,
  uid: string,
  state: ChatCardState
): void {
  recordHydratedCard(uid, state)

  switch (state.kind) {
    case "tool_approval_proposal": {
      if (state.toolApproval !== undefined) {
        const parsed = ToolApprovalSchema.safeParse(state.toolApproval)
        if (parsed.success) {
          queryClient.setQueryData(
            [...toolApprovalQueryKey(state.cardId), uid],
            parsed.data
          )
        }
      }
      break
    }

    case "composio_action_proposal": {
      if (state.composioAction !== undefined) {
        const parsed = ComposioActionProposalResponseSchema.safeParse(
          state.composioAction
        )
        if (parsed.success) {
          queryClient.setQueryData(
            composioProposalCacheKey(uid, state.cardId),
            parsed.data
          )
        }
      }
      break
    }

    case "gen_ui": {
      if (state.status === "answered" && state.answer?.response) {
        registerGenUIAnswer(state.cardId, {
          label: state.answer.actionLabel ?? "",
          response: state.answer.response,
        })
        clearGenUIDraft(state.cardId)
      }
      break
    }

    case "job_approval_proposal": {
      queryClient.setQueriesData<Record<string, unknown>>(
        { queryKey: ["agent-job", state.cardId] },
        (existing) => {
          if (!existing || typeof existing !== "object") return existing
          if (existing.status === state.status) return existing
          return { ...existing, status: state.status }
        }
      )
      break
    }

    case "workflow_approval_proposal": {
      queryClient.setQueriesData<Record<string, unknown>>(
        { queryKey: ["agent-workflow", state.cardId] },
        (existing) => {
          if (!existing || typeof existing !== "object") return existing
          if (existing.status === state.status) return existing
          return { ...existing, status: state.status }
        }
      )
      break
    }

    default: {
      // recipe_proposal, recipe_update_proposal, recipe_run_proposal,
      // feedback_followup_proposal, workflow-authoring:* and other chat cards.
      queryClient.setQueryData(["chat-card-status", uid, state.cardId], {
        status: state.status,
        recipeId: state.recipeId ?? "",
        automationId: state.automationId ?? "",
      })
      break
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
                  const nextObj: Record<string, unknown> = {
                    ...parsed,
                    status: state.status,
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
 * Hydrate all server-authoritative card states returned on a conversation
 * history page directly into QueryClient caches and the reactive registry so
 * mounted cards render immediately with zero per-card GET requests.
 */
export function hydrateChatCardStates(
  queryClient: QueryClient,
  uid: string,
  cardStates: Readonly<Record<string, ChatCardState>> | undefined
): void {
  if (!uid || !cardStates) return
  for (const state of Object.values(cardStates)) {
    if (!state?.cardKey || !state.cardId) continue
    patchCardStateIntoQueryCaches(queryClient, uid, state)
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
  const state = parsed.data
  patchCardStateIntoQueryCaches(queryClient, uid, state)
  patchConversationFeedCaches(queryClient, uid, state)
  if (
    (state.kind === "tool_approval_proposal" ||
      state.kind === "composio_action_proposal") &&
    SETTLED_TOOL_STATUSES.has(state.status)
  ) {
    void refreshAgentDirectoryHeads(queryClient)
  }
  return true
}

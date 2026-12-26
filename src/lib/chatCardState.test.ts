import { QueryClient } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import { FLAG_RECIPE_RUN_APPROVAL_NOTICES } from "@/api/features"
import { featuresQueryKey } from "@/hooks/useFeatures"
import { toolApprovalQueryKey } from "@/hooks/useToolApproval"
import {
  applyChatCardRealtimeEvent,
  CHAT_CARD_UPDATED_EVENT,
  chatCardStateKey,
  clearHydratedChatCardStates,
  composioActionCardKey,
  genUICardKey,
  hydrateChatCardStates,
  hydratedCardState,
  isCardHydrated,
  jobApprovalCardKey,
  syncToolApprovalCardState,
  toolApprovalCardKey,
  workflowApprovalCardKey,
} from "@/lib/chatCardState"
import { composioActionProposalQueryKey } from "@/components/chat-message/ComposioActionApprovalCard"
import { clearGenUIAnswers, genUIAnswerFor } from "@/lib/genUIAnswers"
import {
  __resetDeletedRecipes,
  isRecipeDeleted,
  markRecipeDeleted,
} from "@/lib/deletedRecipes"

vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(async () => {}),
}))

const UID = "user-1"
const APPROVAL_ID = "11111111-1111-4111-8111-111111111111"
const COMPOSIO_ID = "22222222-2222-4222-8222-222222222222"
const JOB_ID = "33333333-3333-4333-8333-333333333333"
const WF_ID = "44444444-4444-4444-8444-444444444444"
const UI_ID = "ui_question_99"

function wsEvent(data: Record<string, unknown>): ChatSocketEvent {
  return {
    type: CHAT_CARD_UPDATED_EVENT,
    topic: `thread:${UID}\x00main`,
    eventID: "1",
    id: String(data.cardKey ?? ""),
    clientMessageID: "",
    messageID: "",
    streamID: "",
    graphID: "",
    threadID: "main",
    status: String(data.status ?? ""),
    seq: 0,
    sequence: 0,
    agentID: "main",
    authorUID: UID,
    agentTitle: "",
    role: "",
    content: "",
    error: "",
    code: "",
    retryable: false,
    createdAt: "",
    updatedAt: "",
    failedAt: "",
    data,
  }
}

describe("chatCardState realtime mirroring and history hydration", () => {
  beforeEach(() => {
    clearHydratedChatCardStates()
    clearGenUIAnswers()
  })

  it("mirrors tool approval approve and reject events across clients and patches the feed cache", () => {
    const clientA = new QueryClient()
    const clientB = new QueryClient()

    const initialEnvelope = JSON.stringify({
      kind: "tool_approval_proposal",
      status: "awaiting_confirmation",
      spec: { approvalId: APPROVAL_ID, toolName: "gmail_send" },
    })
    for (const qc of [clientA, clientB]) {
      qc.setQueryData(["conversations", UID, "", "main"], {
        pages: [
          {
            items: [
              {
                id: "pair-1",
                timestamp: 1,
                input: [],
                output: [
                  {
                    type: "tool_call_response",
                    toolCallResponse: {
                      id: "tc-1",
                      output: initialEnvelope,
                    },
                  },
                ],
              },
            ],
            nextCursor: "",
          },
        ],
        pageParams: [""],
      })
    }

    const approveEvent = wsEvent({
      cardKey: toolApprovalCardKey(APPROVAL_ID),
      kind: "tool_approval_proposal",
      cardId: APPROVAL_ID,
      status: "applied",
      decidedByUid: UID,
      decidedAt: "2026-12-02T20:00:00Z",
      toolApproval: {
        id: APPROVAL_ID,
        status: "applied",
        toolName: "gmail_send",
        toolTitle: "Send Email",
        arguments: { to: "alice@example.com" },
        result: { sent: true },
      },
    })

    expect(applyChatCardRealtimeEvent(approveEvent, UID, clientA)).toBe(true)
    expect(applyChatCardRealtimeEvent(approveEvent, UID, clientB)).toBe(true)

    for (const qc of [clientA, clientB]) {
      const cachedRow = qc.getQueryData<{ status: string }>([
        ...toolApprovalQueryKey(APPROVAL_ID),
        UID,
      ])
      expect(cachedRow?.status).toBe("applied")

      const feed = qc.getQueryData<{
        pages: Array<{
          items: Array<{
            output: Array<{ toolCallResponse?: { output: string } }>
          }>
        }>
      }>(["conversations", UID, "", "main"])
      const patchedEnv = JSON.parse(
        feed!.pages[0].items[0].output[0].toolCallResponse!.output
      ) as { status: string }
      expect(patchedEnv.status).toBe("applied")
    }
    expect(isCardHydrated(UID, toolApprovalCardKey(APPROVAL_ID))).toBe(true)

    // Reject event also mirrors cleanly.
    const rejectEvent = wsEvent({
      cardKey: toolApprovalCardKey(APPROVAL_ID),
      kind: "tool_approval_proposal",
      cardId: APPROVAL_ID,
      status: "rejected",
      decidedByUid: UID,
      toolApproval: {
        id: APPROVAL_ID,
        status: "rejected",
        toolName: "gmail_send",
        arguments: { to: "alice@example.com" },
      },
    })
    applyChatCardRealtimeEvent(rejectEvent, UID, clientB)
    expect(
      clientB.getQueryData<{ status: string }>([
        ...toolApprovalQueryKey(APPROVAL_ID),
        UID,
      ])?.status
    ).toBe("rejected")
  })

  it("mirrors answered question cards (gen_ui) immediately over websocket", () => {
    const qc = new QueryClient()
    const event = wsEvent({
      cardKey: genUICardKey(UI_ID),
      kind: "gen_ui",
      cardId: UI_ID,
      status: "answered",
      decidedByUid: UID,
      answer: {
        uiId: UI_ID,
        actionId: "confirm",
        actionLabel: "Confirm",
        cardTitle: "Release?",
        response: "Ship it now.",
      },
    })

    expect(applyChatCardRealtimeEvent(event, UID, qc)).toBe(true)
    flush()
    expect(genUIAnswerFor(UI_ID)).toEqual({
      label: "Confirm",
      response: "Ship it now.",
      actionId: "confirm",
    })
    expect(hydratedCardState(UID, genUICardKey(UI_ID))?.status).toBe("answered")
  })

  it("hydrates tool approvals, composio actions, question cards, jobs, workflows, and chat cards from history without extra GETs", () => {
    const qc = new QueryClient()
    hydrateChatCardStates(qc, UID, {
      [toolApprovalCardKey(APPROVAL_ID)]: {
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "applied",
        decidedByUid: UID,
        toolApproval: {
          id: APPROVAL_ID,
          status: "applied",
          toolName: "gmail_send",
          arguments: { to: "bob@example.com" },
        },
      },
      [composioActionCardKey(COMPOSIO_ID)]: {
        cardKey: composioActionCardKey(COMPOSIO_ID),
        kind: "composio_action_proposal",
        cardId: COMPOSIO_ID,
        status: "approved",
        composioAction: {
          proposalId: COMPOSIO_ID,
          status: "approved",
          toolkitSlug: "slack",
          appName: "Slack",
          toolSlug: "SLACK_SEND_MESSAGE",
          actionName: "Send Message",
          arguments: { channel: "#general", text: "Hi" },
          expiresAt: "2026-12-03T00:00:00Z",
          createdAt: "2026-12-02T00:00:00Z",
        },
      },
      [genUICardKey(UI_ID)]: {
        cardKey: genUICardKey(UI_ID),
        kind: "gen_ui",
        cardId: UI_ID,
        status: "answered",
        answer: {
          uiId: UI_ID,
          actionLabel: "Option B",
          response: "Use Option B",
        },
      },
      [chatCardStateKey("workflow-authoring:op-1")]: {
        cardKey: chatCardStateKey("workflow-authoring:op-1"),
        kind: "recipe_proposal",
        cardId: "workflow-authoring:op-1",
        status: "applied",
        recipeId: "recipe-1",
      },
      [jobApprovalCardKey(JOB_ID)]: {
        cardKey: jobApprovalCardKey(JOB_ID),
        kind: "job_approval_proposal",
        cardId: JOB_ID,
        status: "pending",
      },
      [workflowApprovalCardKey(WF_ID)]: {
        cardKey: workflowApprovalCardKey(WF_ID),
        kind: "workflow_approval_proposal",
        cardId: WF_ID,
        status: "fanning_out",
      },
    })
    flush()

    expect(isCardHydrated(UID, toolApprovalCardKey(APPROVAL_ID))).toBe(true)
    expect(
      qc.getQueryData<{ status: string }>([
        ...toolApprovalQueryKey(APPROVAL_ID),
        UID,
      ])?.status
    ).toBe("applied")

    expect(isCardHydrated(UID, composioActionCardKey(COMPOSIO_ID))).toBe(true)
    expect(
      qc.getQueryData<{ status: string }>(
        composioActionProposalQueryKey(UID, COMPOSIO_ID)
      )?.status
    ).toBe("approved")

    expect(genUIAnswerFor(UI_ID)).toEqual({
      label: "Option B",
      response: "Use Option B",
    })

    expect(
      qc.getQueryData<{ status: string; recipeId: string }>([
        "chat-card-status",
        UID,
        "workflow-authoring:op-1",
      ])
    ).toEqual({
      status: "applied",
      recipeId: "recipe-1",
      automationId: "",
    })

    expect(hydratedCardState(UID, jobApprovalCardKey(JOB_ID))?.status).toBe(
      "pending"
    )
    expect(hydratedCardState(UID, workflowApprovalCardKey(WF_ID))?.status).toBe(
      "fanning_out"
    )
  })

  it("ignores stale history hydration that arrives after a newer mirrored decision", () => {
    const qc = new QueryClient()
    applyChatCardRealtimeEvent(
      wsEvent({
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "applied",
        updatedAt: "2026-12-02T20:05:00Z",
        toolApproval: {
          id: APPROVAL_ID,
          status: "applied",
          toolName: "run_shell",
          arguments: { command: "ls" },
        },
      }),
      UID,
      qc
    )

    // Late history page fetched before the decision arrives with older pending state.
    hydrateChatCardStates(qc, UID, {
      [toolApprovalCardKey(APPROVAL_ID)]: {
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "pending",
        updatedAt: "2026-12-02T20:00:00Z",
        toolApproval: {
          id: APPROVAL_ID,
          status: "pending",
          toolName: "run_shell",
          arguments: { command: "ls" },
        },
      },
    })

    expect(
      hydratedCardState(UID, toolApprovalCardKey(APPROVAL_ID))?.status
    ).toBe("applied")
    expect(
      qc.getQueryData<{ status: string }>([
        ...toolApprovalQueryKey(APPROVAL_ID),
        UID,
      ])?.status
    ).toBe("applied")
  })

  it("does not suppress fallback GETs when payload validation fails, and handles status-only frames without creating synthetic rows", () => {
    const qc = new QueryClient()

    // Invalid toolApproval payload must NOT mark card hydrated.
    hydrateChatCardStates(qc, UID, {
      [toolApprovalCardKey(APPROVAL_ID)]: {
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "pending",
        toolApproval: { invalid: true },
      },
    })
    expect(isCardHydrated(UID, toolApprovalCardKey(APPROVAL_ID))).toBe(false)

    // Status-only thread-topic frame (no toolApproval payload) records status
    // without synthesizing an entitled ToolApproval row in QueryClient.
    applyChatCardRealtimeEvent(
      wsEvent({
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "applied",
        updatedAt: "2026-12-02T20:10:00Z",
      }),
      UID,
      qc
    )
    expect(
      hydratedCardState(UID, toolApprovalCardKey(APPROVAL_ID))?.status
    ).toBe("applied")
    expect(
      qc.getQueryData([...toolApprovalQueryKey(APPROVAL_ID), UID])
    ).toBeUndefined()
  })

  it("caps the hydrated card registry at 1000 LRU entries", () => {
    const qc = new QueryClient()
    const batch: Record<
      string,
      { cardKey: string; kind: string; cardId: string; status: string }
    > = {}
    for (let i = 0; i < 1025; i++) {
      const id = `ui-lru-${i}`
      const key = genUICardKey(id)
      batch[key] = {
        cardKey: key,
        kind: "gen_ui",
        cardId: id,
        status: "pending",
      }
    }
    hydrateChatCardStates(qc, UID, batch)
    expect(isCardHydrated(UID, genUICardKey("ui-lru-0"))).toBe(false)
    expect(isCardHydrated(UID, genUICardKey("ui-lru-1024"))).toBe(true)
  })

  it("does not let syncToolApprovalCardState downgrade a settled card with a stale applying or pending row", () => {
    const qc = new QueryClient()
    const settledAt = "2026-12-03T20:05:00.000Z"
    applyChatCardRealtimeEvent(
      wsEvent({
        cardKey: toolApprovalCardKey(APPROVAL_ID),
        kind: "tool_approval_proposal",
        cardId: APPROVAL_ID,
        status: "rejected",
        updatedAt: settledAt,
        toolApproval: {
          id: APPROVAL_ID,
          status: "rejected",
          toolName: "telegram_send_message",
          arguments: { text: "Draft" },
        },
      }),
      UID,
      qc
    )

    for (const staleStatus of ["applying", "pending"] as const) {
      syncToolApprovalCardState(qc, UID, {
        id: APPROVAL_ID,
        status: staleStatus,
        toolName: "telegram_send_message",
        arguments: { text: "Draft" },
      })
      expect(
        hydratedCardState(UID, toolApprovalCardKey(APPROVAL_ID))?.status
      ).toBe("rejected")
      expect(
        hydratedCardState(UID, toolApprovalCardKey(APPROVAL_ID))?.updatedAt
      ).toBe(settledAt)
      expect(
        qc.getQueryData<{ status: string }>([
          ...toolApprovalQueryKey(APPROVAL_ID),
          UID,
        ])?.status
      ).toBe("rejected")
    }
  })

  it("preserves recipe_run_proposal started state and runId across outcome and stale frames when recipe_run_approval_notices is enabled", () => {
    const qc = new QueryClient()
    qc.setQueryData(featuresQueryKey(UID), {
      features: { [FLAG_RECIPE_RUN_APPROVAL_NOTICES]: true },
    })
    const cardId = "code:toolu_multi:2"
    const cardKey = chatCardStateKey(cardId)
    qc.setQueryData(["conversations", UID, "", "main"], {
      pages: [
        {
          items: [
            {
              id: "pair-run-1",
              timestamp: 1,
              input: [],
              output: [
                {
                  type: "tool_call_response",
                  toolCallResponse: {
                    id: cardId,
                    output: JSON.stringify({
                      kind: "recipe_run_proposal",
                      status: "awaiting_confirmation",
                      recipeId: "recipe-1",
                      recipeName: "Digest workflow",
                      kgId: "",
                    }),
                  },
                },
              ],
            },
          ],
          nextCursor: "",
        },
      ],
      pageParams: [""],
    })

    // Authoritative server frame sets started + runId.
    applyChatCardRealtimeEvent(
      wsEvent({
        cardKey,
        kind: "recipe_run_proposal",
        cardId,
        status: "started",
        recipeId: "recipe-1",
        runId: "run-2",
        updatedAt: "2026-12-08T18:11:51.000Z",
      }),
      UID,
      qc
    )

    // Follow-up outcome frame with status "approved" and no runId must NOT
    // downgrade status or drop runId.
    applyChatCardRealtimeEvent(
      wsEvent({
        cardKey,
        kind: "recipe_run_proposal",
        cardId,
        status: "approved",
        updatedAt: "2026-12-08T18:11:51.500Z",
      }),
      UID,
      qc
    )

    // Stale pending history snapshot must also be ignored.
    hydrateChatCardStates(qc, UID, {
      [cardKey]: {
        cardKey,
        kind: "recipe_run_proposal",
        cardId,
        status: "pending",
      },
    })

    const hydrated = hydratedCardState(UID, cardKey)
    expect(hydrated?.status).toBe("started")
    expect(hydrated?.runId).toBe("run-2")

    const feed = qc.getQueryData<{
      pages: Array<{
        items: Array<{
          output: Array<{ toolCallResponse?: { output: string } }>
        }>
      }>
    }>(["conversations", UID, "", "main"])
    const patchedEnv = JSON.parse(
      feed!.pages[0].items[0].output[0].toolCallResponse!.output
    ) as { status: string; runId?: string }
    expect(patchedEnv.status).toBe("started")
    expect(patchedEnv.runId).toBe("run-2")
  })

  it("preserves persisted applied recipe_run_proposal status without runId across approved and dismissed frames", () => {
    const qc = new QueryClient()
    qc.setQueryData(featuresQueryKey(UID), {
      features: { [FLAG_RECIPE_RUN_APPROVAL_NOTICES]: true },
    })
    const cardId = "code:toolu_applied_legacy:1"
    const cardKey = chatCardStateKey(cardId)
    qc.setQueryData(["conversations", UID, "", "main"], {
      pages: [
        {
          items: [
            {
              id: "pair-applied-1",
              timestamp: 1,
              input: [],
              output: [
                {
                  type: "tool_call_response",
                  toolCallResponse: {
                    id: cardId,
                    output: JSON.stringify({
                      kind: "recipe_run_proposal",
                      status: "applied",
                      recipeId: "recipe-1",
                      recipeName: "Digest workflow",
                      kgId: "",
                    }),
                  },
                },
              ],
            },
          ],
          nextCursor: "",
        },
      ],
      pageParams: [""],
    })

    hydrateChatCardStates(qc, UID, {
      [cardKey]: {
        cardKey,
        kind: "recipe_run_proposal",
        cardId,
        status: "applied",
        recipeId: "recipe-1",
        updatedAt: "2026-12-08T18:11:00.000Z",
      },
    })

    for (const incomingStatus of [
      "approved",
      "dismissed",
      "started",
    ] as const) {
      applyChatCardRealtimeEvent(
        wsEvent({
          cardKey,
          kind: "recipe_run_proposal",
          cardId,
          status: incomingStatus,
          ...(incomingStatus === "started"
            ? { runId: "run-late-started" }
            : { updatedAt: "2026-12-08T18:12:00.000Z" }),
        }),
        UID,
        qc
      )
      expect(hydratedCardState(UID, cardKey)?.status).toBe("applied")
      if (incomingStatus === "started") {
        expect(hydratedCardState(UID, cardKey)?.runId).toBe("run-late-started")
      }
      const feed = qc.getQueryData<{
        pages: Array<{
          items: Array<{
            output: Array<{ toolCallResponse?: { output: string } }>
          }>
        }>
      }>(["conversations", UID, "", "main"])
      const patchedEnv = JSON.parse(
        feed!.pages[0].items[0].output[0].toolCallResponse!.output
      ) as { status: string; runId?: string }
      expect(patchedEnv.status).toBe("applied")
      if (incomingStatus === "started") {
        expect(patchedEnv.runId).toBe("run-late-started")
      }
    }
  })

  it("invalidates recipes, automations, and single recipe once on live applied workflow authoring frames, not on history hydration", () => {
    const qc = new QueryClient()
    const invalidate = vi.spyOn(qc, "invalidateQueries")
    const cardId = "workflow-authoring:7fa8acdd-cd46-4352-bb87-a06587a6267f"
    const cardKey = chatCardStateKey(cardId)

    // History hydration of an already-applied card must NOT trigger refetches.
    hydrateChatCardStates(qc, UID, {
      [cardKey]: {
        cardKey,
        kind: "recipe_proposal",
        cardId,
        status: "pending",
        decidedByUid: UID,
      },
    })
    expect(invalidate).not.toHaveBeenCalled()

    // Live WebSocket frame transitioning to applied invalidates workflow lists.
    const appliedPayload = {
      cardKey,
      kind: "recipe_proposal",
      cardId,
      status: "applied",
      decidedByUid: UID,
      recipeId: "recipe-new-1",
      automationId: "auto-new-1",
      updatedAt: "2026-12-12T13:00:00.000Z",
    }
    applyChatCardRealtimeEvent(wsEvent(appliedPayload), UID, qc)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["recipes"] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["automations"] })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["recipe", "recipe-new-1"],
    })

    // Duplicate frame with the same recipe/automation must not re-invalidate.
    invalidate.mockClear()
    applyChatCardRealtimeEvent(
      wsEvent({
        ...appliedPayload,
        updatedAt: "2026-12-12T13:00:01.000Z",
      }),
      UID,
      qc
    )
    expect(invalidate).not.toHaveBeenCalled()
  })

  it("preserves an existing session deletion marker when a delayed applied workflow frame arrives", () => {
    __resetDeletedRecipes()
    const qc = new QueryClient()
    const cardId = "workflow-authoring:8fb9bdee-de57-4463-cc98-b17698b73780"
    const cardKey = chatCardStateKey(cardId)
    markRecipeDeleted(UID, "recipe-already-deleted")

    applyChatCardRealtimeEvent(
      wsEvent({
        cardKey,
        kind: "recipe_proposal",
        cardId,
        status: "applied",
        decidedByUid: UID,
        recipeId: "recipe-already-deleted",
        updatedAt: "2026-12-12T13:00:00.000Z",
      }),
      UID,
      qc
    )

    expect(isRecipeDeleted(UID, "recipe-already-deleted")).toBe(true)
    __resetDeletedRecipes()
  })
})

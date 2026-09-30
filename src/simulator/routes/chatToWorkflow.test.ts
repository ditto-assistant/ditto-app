import { beforeEach, describe, expect, it, vi } from "vitest"

// The real API modules against the simulator dispatchers, as the simulator
// build aliases them, so every reply goes through the schema the app parses.
const sim = vi.hoisted(() => {
  type Table = Record<string, (...args: never[]) => unknown>
  const api: Table = {}
  const forward =
    (name: string) =>
    (...args: never[]) =>
      api[name]!(...args)
  return { api, forward }
})
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: sim.forward("fetchDittoAPI"),
  fetchDittoAPIOrThrow: sim.forward("fetchDittoAPIOrThrow"),
  parseDittoErrorResponse: sim.forward("parseDittoErrorResponse"),
}))

import {
  createRecipe,
  getRecipe,
  listRecipes,
  synthesizeRecipeFromThread,
} from "@/api/recipes"
import { setWorkflowSuggestionStatus } from "@/api/workflowSuggestions"
import { synthesisToWorkflowDraft } from "@/components/workflows/workflowDraft"
import {
  addSimulatorConversation,
  simulatorConversationsBySession,
} from "../mockChatState"
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import {
  DIGEST_SIGNATURE,
  lastMondayISO,
  resetWorkflowSuggestionState,
  runWorkflowFromChatTurn,
  seedWorkflowFromChatScenario,
  simulatorWorkflowSuggestion,
  WORKFLOW_FROM_CHAT_PAIR_ID as PAIR,
  WORKFLOW_FROM_CHAT_SESSION_ID as SESSION,
} from "../scenarios/workflowFromChat"
import { SIMULATOR_USER_ID as uid } from "../simulatorConfig"

Object.assign(sim.api, simulatorFetchDittoAPI)

beforeEach(() => {
  vi.useRealTimers()
  sessionStorage.clear()
  resetWorkflowSuggestionState()
  seedWorkflowFromChatScenario()
})

describe("workflow-from-chat simulator scenario", () => {
  it("finds last Monday", () => {
    // 2026-09-30 is a Wednesday; a Monday gives the Monday before it.
    expect(lastMondayISO(new Date("2026-09-30T12:00:00Z"))).toBe("2026-09-28")
    expect(lastMondayISO(new Date("2026-09-28T12:00:00Z"))).toBe("2026-09-21")
  })

  it("drafts the digest with two inputs, a source and a new tool", async () => {
    const res = await synthesizeRecipeFromThread(uid, {
      sessionId: SESSION,
      anchorPairId: PAIR,
    })
    if (res.err) throw res.err
    expect(res.ok.steps).toHaveLength(3)
    expect(res.ok.inputSchema.map((i) => [i.name, i.default])).toEqual([
      ["repository", "ditto-assistant/backend"],
      ["since", lastMondayISO()],
    ])
    expect(res.ok.source).toEqual({ sessionId: SESSION, pairIds: [PAIR] })
    expect(res.ok.toolsNotInTrace).toEqual(["slack__send_message"])
    // Linear, agentic only: the simple editor can hold it.
    expect(synthesisToWorkflowDraft(res.ok, "New workflow").needsGraph).toBe(
      false
    )
  })

  it("keeps suggestion answers and only applies allowed transitions", async () => {
    expect(simulatorWorkflowSuggestion(PAIR)?.status).toBe("open")
    const dismissed = await setWorkflowSuggestionStatus(uid, PAIR, "dismissed")
    expect(dismissed.ok?.suggestion.status).toBe("dismissed")
    const accepted = await setWorkflowSuggestionStatus(uid, PAIR, "accepted")
    expect(accepted.ok?.suggestion.status).toBe("accepted")
    // Final: a later mute returns the status on record.
    const muted = await setWorkflowSuggestionStatus(uid, PAIR, "muted")
    expect(muted.ok?.suggestion.status).toBe("accepted")
    expect(
      JSON.parse(
        sessionStorage.getItem("ditto.simulator.workflow-suggestions") ?? "{}"
      )[PAIR].status
    ).toBe("accepted")
    const missing = await setWorkflowSuggestionStatus(
      uid,
      "no-such-pair",
      "muted"
    )
    expect(missing.err).toBeTruthy()
  })

  it("emits the live suggestion after the pair id, unless muted", async () => {
    const order: string[] = []
    const turn = () =>
      runWorkflowFromChatTurn(
        {
          sessionId: SESSION,
          input: [{ type: "text", content: "again for acme/widgets" }],
          onToolCallCompleted: (_id, name) => order.push(`tool:${name}`),
          onPairID: () => order.push("pair"),
          onWorkflowSuggestion: (e) =>
            order.push(`suggestion:${e.suggestion.status}`),
        },
        "again for acme/widgets",
        addSimulatorConversation,
        { chunkMs: 0, argMs: 0, toolMs: 0 }
      )
    await turn()
    expect(order.filter((e) => e.startsWith("tool:"))).toHaveLength(6)
    expect(order.slice(-2)).toEqual(["pair", "suggestion:open"])

    // Its draft uses the repository the turn read.
    const live = simulatorConversationsBySession.get(SESSION)![0]!
    const draft = await synthesizeRecipeFromThread(uid, {
      sessionId: SESSION,
      anchorPairId: live.id,
    })
    expect(draft.ok?.name).toBe("Weekly widgets PR digest")
    expect(draft.ok?.inputSchema[0]?.default).toBe("acme/widgets")
    expect(draft.ok?.source.pairIds).toEqual([live.id])

    await setWorkflowSuggestionStatus(uid, PAIR, "muted")
    order.length = 0
    await turn()
    expect(order.at(-1)).toBe("pair")
    expect(DIGEST_SIGNATURE).toContain("github__list_pull_requests")
  })

  it("creates a workflow with its chat source and lists it", async () => {
    const created = await createRecipe(uid, {
      name: "Weekly backend PR digest",
      status: "active",
      steps: [{ name: "Collect", kind: "agentic", goal: "inputs.repository" }],
      inputSchema: [
        { name: "repository", type: "string", required: true, description: "" },
      ],
      source: { sessionId: SESSION, pairIds: [PAIR] },
    })
    if (created.err) throw created.err
    expect(created.ok.sourceSessionId).toBe(SESSION)
    expect(created.ok.sourcePairIds).toEqual([PAIR])
    const fetched = await getRecipe(uid, created.ok.id)
    expect(fetched.ok?.inputSchema.map((i) => i.name)).toEqual(["repository"])
    const list = await listRecipes(uid)
    expect(list.ok?.recipes.some((r) => r.id === created.ok.id)).toBe(true)
  })
})

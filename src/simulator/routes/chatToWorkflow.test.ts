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
  updateRecipe,
} from "@/api/recipes"
import { setWorkflowSuggestionStatus } from "@/api/workflowSuggestions"
import { synthesisToWorkflowDraft } from "@/components/workflows/workflowDraft"
import { workflowInvalidReason } from "@/lib/errors"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import {
  addSimulatorConversation,
  simulatorConversationsBySession,
} from "../mockChatState"
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import { scriptToolCalls } from "../mockRecipes"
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

  it("drafts the digest: a script that pre-authorizes read_links, labelled inputs, a new tool, a schedule", async () => {
    const res = await synthesizeRecipeFromThread(uid, {
      sessionId: SESSION,
      anchorPairId: PAIR,
    })
    if (res.err) throw res.err
    expect(res.ok.steps.map((s) => s.kind)).toEqual([
      "script",
      "agentic",
      "agentic",
    ])
    expect(res.ok.steps[0]?.script).toContain("tools.read_links(")
    expect(res.ok.steps[0]?.autoApproveTools).toEqual(["read_links"])
    expect(res.ok.steps[2]?.allowedTools).toEqual(["slack__send_message"])
    expect(
      res.ok.inputSchema.map((i) => [i.name, i.label, i.type, i.default])
    ).toEqual([
      ["repository", "Repository", "string", "ditto-assistant/backend"],
      ["days_back", "Days to look back", "number", 7],
    ])
    expect(res.ok.source).toEqual({ sessionId: SESSION, pairIds: [PAIR] })
    expect(res.ok.toolsNotInTrace).toEqual(["slack__send_message"])
    expect(res.ok.steps[2]?.autoApproveTools).toEqual(["slack__send_message"])
    // The chat said "every Monday morning"; the schema keeps the suggestion.
    expect(res.ok.suggestedSchedule).toEqual({
      runMode: "recurring",
      cron: "0 9 * * 1",
      timezone: "",
      note: "Mondays at 9:00",
    })
    // Linear, script + AI steps: the simple editor can hold it.
    expect(synthesisToWorkflowDraft(res.ok, "New workflow").needsGraph).toBe(
      false
    )
  })

  it("refuses a script that calls read_links without pre-authorizing it, like the backend", async () => {
    const res = await synthesizeRecipeFromThread(uid, {
      sessionId: SESSION,
      anchorPairId: PAIR,
    })
    if (res.err) throw res.err
    const { spec } = synthesisToWorkflowDraft(res.ok, "New workflow")
    const withoutConsent = {
      ...spec,
      status: "active" as const,
      steps: spec.steps.map((s, i) =>
        i === 0 ? { ...s, autoApproveTools: [] } : s
      ),
    }
    const refused = await createRecipe(uid, withoutConsent)
    expect(getErrorStatus(refused.err)).toBe(400)
    expect(getErrorCode(refused.err)).toBe("workflow_invalid")
    const reason = workflowInvalidReason(refused.err)
    expect(reason).toMatch(
      /^step 1 \(Collect merged pull requests\): this script calls read_links, which needs approval before it runs/
    )
    // A draft autosave is not linted; the consented spec saves.
    const draft = await createRecipe(uid, {
      ...withoutConsent,
      status: "draft",
    })
    expect(draft.err).toBeUndefined()
    const saved = await createRecipe(uid, { ...spec, status: "active" })
    expect(saved.ok?.steps[0]?.autoApproveTools).toEqual(["read_links"])
    // So is promoting that draft without the consent.
    const promoted = await updateRecipe(uid, draft.ok!.id, withoutConsent)
    expect(getErrorCode(promoted.err)).toBe("workflow_invalid")
  })

  it("reads the tools a script calls", () => {
    expect(
      scriptToolCalls(
        'await tools.read_links({}); tools.github.create_branch(); mcp["search_web"](); tools.call("slack__send_message", {}); // tools.nope'
      )
    ).toEqual([
      "read_links",
      "github__create_branch",
      "search_web",
      "slack__send_message",
    ])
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

  it("sends the suggestion after the turn, on the author's user stream, unless muted", async () => {
    const order: string[] = []
    const frames: Record<string, unknown>[] = []
    const suggested = Promise.withResolvers<void>()
    const turn = () =>
      runWorkflowFromChatTurn(
        {
          sessionId: SESSION,
          input: [{ type: "text", content: "again for acme/widgets" }],
          onToolCallCompleted: (_id, name) => order.push(`tool:${name}`),
          onPairID: () => order.push("pair"),
        },
        "again for acme/widgets",
        addSimulatorConversation,
        { chunkMs: 0, argMs: 0, toolMs: 0, suggestionMs: 20 },
        (frame) => {
          order.push("suggestion")
          frames.push(frame)
          suggested.resolve()
        }
      )
    await turn()
    expect(order.filter((e) => e.startsWith("tool:"))).toHaveLength(6)
    // The turn is over before anything is suggested.
    expect(order.at(-1)).toBe("pair")
    const pairId = simulatorConversationsBySession.get(SESSION)![0]!.id
    expect(
      simulatorConversationsBySession.get(SESSION)![0]!.metadata
        ?.workflowSuggestion
    ).toBeUndefined()
    await suggested.promise
    expect(order.at(-1)).toBe("suggestion")
    // No streamID, no seq: the frame belongs to no turn's ordering.
    expect(frames[0]).toMatchObject({
      type: "workflow.suggestion",
      topic: "userstream:sim-user-001",
      id: pairId,
      threadID: SESSION,
      authorUID: "sim-user-001",
      data: { pairId, suggestion: { status: "open" } },
    })
    expect(frames[0]).not.toHaveProperty("streamID")
    expect(frames[0]).not.toHaveProperty("seq")
    // Written onto the pair, so a later load shows it too.
    expect(
      simulatorConversationsBySession.get(SESSION)![0]!.metadata
        ?.workflowSuggestion?.status
    ).toBe("open")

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
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const muted = turn()
    await vi.runAllTimersAsync()
    await muted
    vi.useRealTimers()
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

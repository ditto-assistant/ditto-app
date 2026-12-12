import { Store } from "@omniaura/scenario-sim"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { handleSimulatorRoutes } from "../routes"
import { writeSimulatorRecipe } from "../mockRecipes"
import {
  conditionHolds,
  startSimulatorRecipeRun,
} from "../routes/agentsRecipes"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { resetSimulatorScenarioCache } from "../simulatorScenario"
import { agentActivityNoteKind } from "@/lib/agentActivityNote"
import { workflowQuestionFor } from "@/lib/workflowQuestion"
import { simulatorConversationsBySession } from "../mockChatState"
import { persistSocketNotification } from "./notifications"
import {
  planQuestionNotificationFrame,
  seedPlanQuestionChat,
  wqPlanRecipe,
  WQ_PLAN_RUN_ID,
  WQ_PLAN_SESSION_ID,
  WQ_PLAN_STEP_ID,
} from "./workflowQuestions"

type StepRun = { name: string; status: string }
type Run = { status: string; stepRuns: StepRun[] }

const RUN = `/api/v2/users/${SIMULATOR_USER_ID}/recipe-runs/${WQ_PLAN_RUN_ID}`
const call = (path: string, method = "GET", body?: unknown) =>
  handleSimulatorRoutes(
    path,
    method,
    body === undefined ? undefined : JSON.stringify(body)
  ) as { status: number; body: Run }

describe("workflow-questions plan run", () => {
  beforeAll(() => {
    window.sessionStorage.clear()
    window.history.replaceState(null, "", "/?scenario=workflow-questions")
    resetSimulatorScenarioCache()
  })
  afterAll(() => {
    window.sessionStorage.clear()
    window.history.replaceState(null, "", "/")
    resetSimulatorScenarioCache()
  })

  it("references the same step from the inbox and authoring chat", () => {
    seedPlanQuestionChat(SIMULATOR_USER_ID)
    seedPlanQuestionChat(SIMULATOR_USER_ID)
    const chat = simulatorConversationsBySession.get(WQ_PLAN_SESSION_ID)!
    expect(chat).toHaveLength(2)
    expect(chat[0].agentSaved).toBe(true)
    expect(agentActivityNoteKind(chat[0], { pending: false })).toBeNull()
    const alert = planQuestionNotificationFrame(SIMULATOR_USER_ID).data
    expect(
      workflowQuestionFor(chat[0], {
        actorUID: SIMULATOR_USER_ID,
        kgID: alert.kgId,
        sessionId: alert.agentId,
      })
    ).toMatchObject({ runId: alert.resourceId, stepRunId: alert.stepRunId })
  })

  it("retains the question step across redelivery without reopening a resolved row", () => {
    const state = new Store(Date.now)
    const frame = planQuestionNotificationFrame(SIMULATOR_USER_ID)
    persistSocketNotification(state, frame)
    const { stepRunId, ...data } = frame.data
    persistSocketNotification(state, { ...frame, data })
    expect(state.get("notifications", data.notificationId)).toMatchObject({
      actionable: true,
      stepRunId,
      resourceId: WQ_PLAN_RUN_ID,
    })
    state.update("notifications", data.notificationId, { actionable: false })
    persistSocketNotification(state, { ...frame, data })
    expect(state.get("notifications", data.notificationId)).toMatchObject({
      actionable: false,
      stepRunId,
    })
    expect(state.count("notifications")).toBe(1)
  })

  it("requires the current step after a run has asked twice", () => {
    const id = "sim-two-questions"
    const ask = wqPlanRecipe.steps.find((step) => step.kind === "ask")!
    writeSimulatorRecipe(SIMULATOR_USER_ID, id, {
      name: "Check twice",
      steps: [ask, { ...ask, key: "confirm", outputKey: "confirmation" }],
    })
    const run = startSimulatorRecipeRun(id)!
    const path = `/api/v2/users/${SIMULATOR_USER_ID}/recipe-runs/${run.id}/answer`
    const first = run.stepRuns[0].id
    const answers = { keep: true }
    expect(call(path, "POST", { answers }).body.status).toBe("awaiting_input")
    const second = run.stepRuns[1].id
    expect(call(path, "POST", { answers }).status).toBe(409)
    expect(call(path, "POST", { stepRunId: first, answers }).status).toBe(409)
    expect(run.stepRuns[1].output).toBeUndefined()
    expect(call(path, "POST", { stepRunId: second, answers }).body.status).toBe(
      "completed"
    )
  })

  it("skips its conditional delivery step when the plan is not kept", () => {
    const waiting = call(RUN)
    expect(waiting.body.status).toBe("awaiting_input")

    expect(
      call(`${RUN}/answer`, "POST", {
        stepRunId: "stale",
        answers: { keep: true },
      }).status
    ).toBe(409)
    const answered = call(`${RUN}/answer`, "POST", {
      stepRunId: WQ_PLAN_STEP_ID,
      answers: { keep: false },
    })
    expect(answered.status).toBe(200)
    const deliver = answered.body.stepRuns.find(
      (step) => step.name === "Remember the plan"
    )
    expect(deliver?.status).toBe("skipped")
    expect(answered.body.status).toBe("completed")
  })
})

describe("step condition operators", () => {
  const cond = (op: "gt" | "lt", value: string) => ({
    key: "x.n",
    op,
    value,
    otherwise: "skip" as const,
  })

  it("never compares a missing or non-numeric operand", () => {
    expect(conditionHolds(cond("lt", "5"), undefined)).toBe(false)
    expect(conditionHolds(cond("gt", "-1"), undefined)).toBe(false)
    expect(conditionHolds(cond("gt", "0"), "many")).toBe(false)
    expect(conditionHolds(cond("lt", ""), 3)).toBe(false)
  })

  it("compares numbers and numeric text", () => {
    expect(conditionHolds(cond("gt", "0"), 2)).toBe(true)
    expect(conditionHolds(cond("lt", "5"), "3")).toBe(true)
    expect(conditionHolds(cond("gt", "0"), 0)).toBe(false)
  })
})

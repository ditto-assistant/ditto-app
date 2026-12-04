import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { handleSimulatorRoutes } from "../routes"
import { conditionHolds } from "../routes/agentsRecipes"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { resetSimulatorScenarioCache } from "../simulatorScenario"
import { WQ_PLAN_RUN_ID } from "./workflowQuestions"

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

  it("skips its conditional delivery step when the plan is not kept", () => {
    const waiting = call(RUN)
    expect(waiting.body.status).toBe("awaiting_input")

    const answered = call(`${RUN}/answer`, "POST", { answers: { keep: false } })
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

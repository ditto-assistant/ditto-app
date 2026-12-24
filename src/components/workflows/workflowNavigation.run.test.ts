/// <reference lib="dom" />
import { describe, expect, it } from "vitest"
import { workflowRunFromHref } from "./workflowNavigation"

const at = (path: string) => new URL(path, window.location.href)

describe("workflowRunFromHref", () => {
  it("reads the workflow and run from the backend's run link", () => {
    expect(at("/settings/recipes?r=wf-1&run=run-9")).toBeInstanceOf(URL)
    expect(
      workflowRunFromHref(at("/settings/recipes?r=wf-1&run=run-9"))
    ).toEqual({ recipeId: "wf-1", runId: "run-9" })
    expect(workflowRunFromHref(at("/ai/workflows?r=wf-1&run=run-9"))).toEqual({
      recipeId: "wf-1",
      runId: "run-9",
    })
  })

  it("is undefined for anything that is not a run in this app", () => {
    expect(workflowRunFromHref(at("/settings/recipes?r=wf-1"))).toBeUndefined()
    expect(workflowRunFromHref(at("/agents?r=a&run=b"))).toBeUndefined()
    expect(
      workflowRunFromHref(
        new URL("https://elsewhere.example/settings/recipes?r=a&run=b")
      )
    ).toBeUndefined()
  })
})

it("opens a standalone automation run in place", () => {
  expect(
    workflowRunFromHref(at("/settings/workflows?a=auto&run=run-9"))
  ).toEqual({ automationId: "auto", runId: "run-9" })
})

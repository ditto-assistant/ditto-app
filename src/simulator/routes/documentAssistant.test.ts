import { describe, expect, it } from "vitest"
import { documentAssistantRoutes } from "./documentAssistant"
import { createRouter } from "./router"
import { parseHomePlan } from "@/lib/homePanels"

import { parseHomeReadPlan } from "@/lib/homeDataRequests"

const dispatch = createRouter(documentAssistantRoutes)

describe("stateless document assistant simulator", () => {
  it("returns a clearly labelled answer without proposing mutations", () => {
    const response = dispatch("/v1/prompt", "POST", {
      systemPrompt: "Return a structured document answer.",
      userPrompt: "Summarize this document.",
    })
    expect(response?.status).toBe(200)
    expect(response?.body).toEqual({
      type: "answer",
      message: expect.stringContaining("simulator response"),
    })
    expect(response?.body).not.toHaveProperty("operations")
  })

  it("rejects missing instructions and does not handle unrelated requests", () => {
    expect(dispatch("/v1/prompt", "POST", {})?.status).toBe(400)
    expect(dispatch("/v1/prompt", "GET", {})).toBeNull()
    expect(dispatch("/other", "POST", {})).toBeNull()
  })

  it("returns a labelled Home gallery with only supplied image references", () => {
    const sources = [
      {
        id: "image:one",
        kind: "image" as const,
        title: "Garden",
        excerpt: "Saved image",
      },
      {
        id: "conversation:two",
        kind: "conversation" as const,
        title: "Plans",
        excerpt: "Recent chat",
      },
    ]
    const response = dispatch("/v1/prompt", "POST", {
      systemPrompt: "HOME_PANELS_PROTOCOL_V1",
      userPrompt: JSON.stringify({ sources, instruction: "Show my photos" }),
    })
    const plan = parseHomePlan(JSON.stringify(response?.body), sources)
    expect(plan.message).toContain("Simulator preview")
    expect(plan.filter?.sourceIds).toEqual(["image:one"])
    expect(plan.panels[0].layout).toBe("gallery")
  })

  it("keeps the Markdown layout demo self-contained and protocol-valid", () => {
    const userPrompt = JSON.stringify({ instruction: "Show a Markdown demo" })
    const read = dispatch("/v1/prompt", "POST", {
      systemPrompt: "HOME_DATA_REQUESTS_V1",
      userPrompt,
    })
    expect(
      parseHomeReadPlan(JSON.stringify(read?.body), "Show a Markdown demo")
    ).toMatchObject({ context: "provided", focus: "answer", reads: [] })
    const response = dispatch("/v1/prompt", "POST", {
      systemPrompt: "HOME_PANELS_PROTOCOL_V1",
      userPrompt,
    })
    const plan = parseHomePlan(JSON.stringify(response?.body), [])
    expect(plan.message).toContain("Simulator preview")
    expect(plan.panels).toHaveLength(3)
    expect(plan.panels.every((panel) => panel.sourceIds.length === 0)).toBe(
      true
    )
  })
})

describe("Home data simulator validation", () => {
  it.each(["{", "null", "[]", "42"])(
    "rejects invalid input %s",
    (userPrompt) => {
      expect(
        dispatch("/v1/prompt", "POST", {
          systemPrompt: "HOME_DATA_REQUESTS_V1",
          userPrompt,
        })?.status
      ).toBe(400)
    }
  )
  it.each([
    "forecasted",
    "forecasting",
    "predicted",
    "predicting",
    "projecting",
  ])("aligns %s intent with the client", (word) => {
    const instruction = `Show ${word} memory counts`
    const response = dispatch("/v1/prompt", "POST", {
      systemPrompt: "HOME_DATA_REQUESTS_V1",
      userPrompt: JSON.stringify({ instruction }),
    })
    expect(
      parseHomeReadPlan(JSON.stringify(response?.body), instruction).reads[0]
    ).toMatchObject({ forecastDays: 14 })
  })
})

it.each(["null", "[]", "42"])(
  "rejects invalid panel input %s",
  (userPrompt) => {
    expect(
      dispatch("/v1/prompt", "POST", {
        systemPrompt: "HOME_PANELS_PROTOCOL_V1",
        userPrompt,
      })?.status
    ).toBe(400)
  }
)

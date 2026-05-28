import { describe, expect, it } from "vitest"
import { z } from "zod"
import { fetchDittoAPIOrThrow } from "./mockFetchDittoAPI"

const PersonalityAssessmentsSchema = z.object({
  results: z.array(
    z.object({
      assessmentId: z.string(),
      runId: z.string().optional(),
      delta: z
        .object({
          summary: z.string(),
          changes: z.array(z.object({ label: z.string(), delta: z.number() })),
        })
        .optional(),
      data: z.object({
        insight_summary: z.string().optional(),
        results: z.unknown(),
      }),
    })
  ),
  history: z.array(
    z.object({
      assessmentId: z.string(),
      runId: z.string().optional(),
      delta: z
        .object({
          summary: z.string(),
          changes: z.array(z.object({ label: z.string(), delta: z.number() })),
        })
        .optional(),
    })
  ),
})

const SteersSchema = z.object({
  steers: z.array(
    z.object({
      id: z.string(),
      assessmentId: z.string().optional(),
      steerType: z.string(),
      target: z.string(),
    })
  ),
})

describe("mockFetchDittoAPI personality endpoints", () => {
  it("returns assessment history, deltas, and backend-driven insight copy", async () => {
    const response = await fetchDittoAPIOrThrow(
      "/api/v4/users/simulator/personality/assessments",
      PersonalityAssessmentsSchema
    )

    expect(response.results.length).toBeGreaterThan(0)
    expect(response.results[0]?.runId).toBeTruthy()
    expect(response.results[0]?.delta?.changes.length).toBeGreaterThan(0)
    expect(response.results[0]?.data.insight_summary).toContain("Big Five")
    expect(response.history.some((entry) => entry.delta)).toBe(true)
  })

  it("handles personality steers without falling through to the backend", async () => {
    const created = await fetchDittoAPIOrThrow(
      "/api/v4/users/simulator/personality/steers",
      SteersSchema,
      {
        method: "POST",
        body: {
          assessmentId: "big-five",
          dimensionId: "agreeableness",
          steerType: "adjust",
          target: "dimension-score",
          note: "Simulator adjustment",
        },
      }
    )

    expect(created.steers[0]?.steerType).toBe("adjust")

    const listed = await fetchDittoAPIOrThrow(
      "/api/v4/users/simulator/personality/steers",
      SteersSchema
    )
    expect(listed.steers.some((steer) => steer.steerType === "adjust")).toBe(
      true
    )
  })
})

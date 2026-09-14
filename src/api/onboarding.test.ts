import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  activateJourney,
  createJourney,
  OnboardingJourneySchema,
  resolveRequirement,
} from "./onboarding"

const fetchMock = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => fetchMock(...args),
}))

const journey = {
  id: "journey-1",
  templateId: "google-docs-notion",
  templateVersion: 1,
  revision: 1,
  stage: "setting_up",
  dismissed: false,
  agentId: "agent-1",
  acquisition: { template: "google-docs-notion" },
  requirements: [],
  createdAt: "2026-09-14T00:00:00Z",
  updatedAt: "2026-09-14T00:00:00Z",
}

describe("onboarding API", () => {
  beforeEach(() => fetchMock.mockReset())

  it("creates a real journey with the stable idempotency handoff", async () => {
    fetchMock.mockResolvedValue(journey)
    await createJourney({
      acquisition: { template: "google-docs-notion" },
      idempotencyKey: "26b3db44-ed9b-495a-b31b-c04dc83502aa",
    })
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v5/onboarding/journeys",
      OnboardingJourneySchema,
      expect.objectContaining({
        method: "POST",
        headers: {
          "Idempotency-Key": "26b3db44-ed9b-495a-b31b-c04dc83502aa",
        },
      })
    )
  })

  it("resumes setup by resolving an exact account before activation", async () => {
    fetchMock.mockResolvedValue(journey)
    await resolveRequirement({
      journeyId: "journey-1",
      slot: "google-docs",
      revision: 4,
      connectionId: "account-9",
    })
    await activateJourney({ id: "journey-1", revision: 5 })
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/v5/onboarding/journeys/journey-1/requirements/google-docs/resolve"
    )
    expect(fetchMock.mock.calls[0][2].body).toEqual({
      revision: 4,
      connectionId: "account-9",
    })
    expect(fetchMock.mock.calls[1][2].body).toEqual({ revision: 5 })
  })

  it("rejects invalid server state instead of rendering false completion", () => {
    expect(() =>
      OnboardingJourneySchema.parse({ ...journey, stage: "connected" })
    ).toThrow()
  })
})

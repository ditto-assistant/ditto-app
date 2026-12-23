import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  activateJourney,
  createJourney,
  OnboardingJourneySchema,
  OnboardingJourneysSchema,
  OnboardingTemplateSchema,
  resolveRequirement,
  TemplateRequirementSchema,
} from "./onboarding"

import templateV1 from "./__fixtures__/onboarding-template-v1.json"
import templateV2 from "./__fixtures__/onboarding-template-v2.json"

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

// Public, credential-free manifests: v1 from backend docsToNotionV1 at
// 4b3367fb2; v2 from the exact 27d5c5c preview catalog. Exercise the schemas
// used by real API fetches, not a schema recreated inside this test.
describe("versioned onboarding wire contracts", () => {
  it.each([templateV1, templateV2])(
    "accepts catalog version $version",
    (template) => {
      expect(OnboardingTemplateSchema.safeParse(template).success).toBe(true)
    }
  )

  it.each([templateV1, templateV2])(
    "accepts setup and pending journeys for version $version",
    (template) => {
      const installed = {
        ...journey,
        templateVersion: template.version,
        requirements: template.requirements.map((requirement) => ({
          ...requirement,
          status: "unresolved",
          accounts: [],
        })),
      }
      expect(OnboardingJourneySchema.safeParse(installed).success).toBe(true)
      expect(
        OnboardingJourneysSchema.safeParse({ journeys: [installed] }).success
      ).toBe(true)
    }
  )

  it("accepts the required Google Drive connection without accepting unknown apps", () => {
    const drive = templateV2.requirements.find(
      (requirement) => requirement.id === "google-drive"
    )
    expect(TemplateRequirementSchema.safeParse(drive).success).toBe(true)
    expect(
      TemplateRequirementSchema.safeParse({ ...drive, toolkitSlug: "unknown" })
        .success
    ).toBe(false)
  })

  it("rejects an unsupported catalog version", () => {
    expect(
      OnboardingTemplateSchema.safeParse({ ...templateV2, version: 3 }).success
    ).toBe(false)
  })
})

import { beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

const tosStatusSchema = z.object({
  has_accepted: z.boolean(),
  tos_version: z.string().optional(),
  accepted_at: z.string().optional(),
})

const agentJobListSchema = z.object({
  jobs: z.array(z.unknown()),
  total: z.number(),
})

const agentJobSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    tools: z.array(z.string()),
  })
  .passthrough()

const agentJobEventsSchema = z.object({
  events: z.array(z.unknown()),
})

const streamStatusSchema = z.object({
  isStreaming: z.boolean(),
})

const sessionListSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      status: z.string(),
      title: z.string(),
    })
  ),
})

const userSchema = z.object({
  email: z.string(),
  preferences: z.object({
    preferredModels: z.object({
      mainModel: z.string(),
    }),
  }),
  subscriptionStatus: z.string(),
})

const createdArtifactSchema = z.object({
  contentType: z.string(),
  id: z.string(),
  path: z.string(),
  title: z.string(),
  totalLines: z.number(),
})

const artifactReadSchema = z.object({
  content: z.string(),
  totalLines: z.number(),
})

async function getSimulatorAPI() {
  return import("./mockFetchDittoAPI")
}

describe("simulator fetchDittoAPI", () => {
  beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
    window.history.replaceState(null, "", "/")
  })

  it("reports TOS as accepted by default", async () => {
    const { fetchDittoAPIOrThrow } = await getSimulatorAPI()

    const status = await fetchDittoAPIOrThrow(
      "/api/v2/users/sim-user/tos-status",
      tosStatusSchema
    )

    expect(status.has_accepted).toBe(true)
    expect(status.tos_version).toBe("2.0-simulator")
    expect(status.accepted_at).toBeTruthy()
  })

  it("accepts TOS automatically for desktop smoke simulator URLs", async () => {
    window.history.replaceState(null, "", "/?desktopSmoke=1")
    const { fetchDittoAPIOrThrow } = await getSimulatorAPI()

    const status = await fetchDittoAPIOrThrow(
      "/api/v2/users/sim-user/tos-status",
      tosStatusSchema
    )

    expect(status.has_accepted).toBe(true)
    expect(status.tos_version).toBe("2.0-simulator")
    expect(status.accepted_at).toBeTruthy()
  })

  it("accepts TOS when the simulator localStorage flag is set", async () => {
    localStorage.setItem("ditto:simulator-tos-accepted", "true")
    const { fetchDittoAPIOrThrow } = await getSimulatorAPI()

    const status = await fetchDittoAPIOrThrow(
      "/api/v2/users/sim-user/tos-status",
      tosStatusSchema
    )

    expect(status.has_accepted).toBe(true)
    expect(status.tos_version).toBe("2.0-simulator")
  })

  it("returns empty agent job lists and event streams", async () => {
    const { fetchDittoAPIOrThrow } = await getSimulatorAPI()

    await expect(
      fetchDittoAPIOrThrow(
        "/api/v2/users/sim-user/agent/jobs?limit=10&offset=0",
        agentJobListSchema
      )
    ).resolves.toEqual({ jobs: [], total: 0 })

    await expect(
      fetchDittoAPIOrThrow(
        "/api/v2/users/sim-user/agent/jobs/sim-job-1/events?since=42",
        agentJobEventsSchema
      )
    ).resolves.toEqual({ events: [] })
  })

  it("returns schema-compatible agent job detail, cancel, and delete responses", async () => {
    const { fetchDittoAPIOrThrow } = await getSimulatorAPI()

    await expect(
      fetchDittoAPIOrThrow(
        "/api/v2/users/sim-user/agent/jobs/sim-job-42",
        agentJobSchema
      )
    ).resolves.toMatchObject({
      id: "sim-job-42",
      status: "completed",
      tools: [],
    })

    await expect(
      fetchDittoAPIOrThrow(
        "/api/v2/users/sim-user/agent/jobs/sim-job-42/cancel",
        z.object({ status: z.string() }),
        { method: "POST" }
      )
    ).resolves.toEqual({ status: "cancelled" })

    await expect(
      fetchDittoAPIOrThrow(
        "/api/v2/users/sim-user/agent/jobs/sim-job-42",
        z.any(),
        { method: "DELETE" }
      )
    ).resolves.toBeUndefined()
  })

  it("supports the desktop smoke user, session, stream status, and artifact round trip", async () => {
    const { fetchDittoAPIOrThrow } = await getSimulatorAPI()

    const user = await fetchDittoAPIOrThrow(
      "/api/v2/users/sim-user",
      userSchema
    )
    expect(user.email).toContain("@")
    expect(user.subscriptionStatus).toBe("active")
    expect(user.preferences.preferredModels.mainModel).toBeTruthy()

    const sessions = await fetchDittoAPIOrThrow(
      "/api/v3/users/sim-user/sessions?status=active&limit=50",
      sessionListSchema
    )
    expect(sessions.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "main",
          status: "active",
          title: "Founder Ops",
        }),
      ])
    )

    await expect(
      fetchDittoAPIOrThrow(
        "/api/v2/users/sim-user/prompt/status",
        streamStatusSchema
      )
    ).resolves.toEqual({ isStreaming: false })

    const created = await fetchDittoAPIOrThrow(
      "/api/v5/agents/main/artifacts",
      createdArtifactSchema,
      {
        body: {
          content: "# Desktop Smoke Streaming Proof\n\nCreated by test.",
          path: "desktop-smoke/streaming-proof.md",
          title: "Desktop Smoke Streaming Proof",
        },
        method: "POST",
      }
    )
    expect(created.title).toBe("Desktop Smoke Streaming Proof")
    expect(created.contentType).toContain("text/markdown")

    const read = await fetchDittoAPIOrThrow(
      `/api/v5/agents/main/artifacts/${created.id}`,
      artifactReadSchema
    )
    expect(read.content).toContain("Desktop Smoke Streaming Proof")
    expect(read.totalLines).toBeGreaterThan(1)
  })
})

import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentJob } from "./agentJobs"
const mocks = vi.hoisted(() => ({
  user: { uid: "qa-owner" } as { uid: string } | null,
  fetch: vi.fn(),
}))
vi.mock("firebase/auth", () => ({
  getAuth: () => ({ currentUser: mocks.user }),
}))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeadersForUser: mocks.fetch }))
import { downloadTaskRecovery } from "./agentJobs"
import { toUserFacingError } from "@/lib/errors/userFacingError"
const job = {
  id: "saved-run",
  kgId: "qa-space",
  workspaceArchiveUrl: "saved",
} as AgentJob

describe("recovery archive errors", () => {
  beforeEach(() => {
    mocks.user = { uid: "qa-owner" }
    mocks.fetch.mockReset()
  })
  it.each([401, 403, 404, 503])(
    "preserves HTTP %i and its safe recovery action",
    async (status) => {
      mocks.fetch.mockResolvedValue(
        new Response(
          JSON.stringify({
            status,
            message: "internal storage detail",
            ref: "download-ref",
          }),
          {
            status,
            headers: { "content-type": "application/json" },
          }
        )
      )
      let caught: unknown
      try {
        await downloadTaskRecovery(job)
      } catch (error) {
        caught = error
      }
      const facing = toUserFacingError(caught)
      expect(facing.status).toBe(status)
      expect(facing.referenceId).toBe("download-ref")
      expect(facing.message).not.toContain("internal storage detail")
      expect(facing.retryable).toBe(status === 503)
      if (status === 401) expect(facing.action).toBe("sign_in")
    }
  )
  it("asks a signed-out user to sign in without requesting the archive", async () => {
    mocks.user = null
    await expect(downloadTaskRecovery(job)).rejects.toMatchObject({
      status: 401,
    })
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
  it("downloads with the authenticated owner and canonical graph", async () => {
    mocks.fetch.mockResolvedValue(new Response("archive"))
    expect(await (await downloadTaskRecovery(job)).text()).toBe("archive")
    expect(mocks.fetch).toHaveBeenCalledWith(
      mocks.user,
      expect.stringContaining(
        "/users/qa-owner/agent/jobs/saved-run/workspace/download?kg=qa-space"
      )
    )
  })
})

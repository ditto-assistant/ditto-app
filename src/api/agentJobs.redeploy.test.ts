import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  defaultAuth: vi.fn(),
  waitForAuthReady: vi.fn(),
}))
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: mocks.fetch,
  fetchWithDittoHeadersForUser: mocks.fetch,
  waitForAuthReady: mocks.waitForAuthReady,
}))
vi.mock("firebase/auth", () => ({ getAuth: mocks.defaultAuth }))

import { redeployAgentApp } from "./agentJobs"

describe("redeployAgentApp", () => {
  const activeUser = { uid: "named-account" }
  const result = {
    status: "ok",
    serviceName: "ditto-app-test",
    serviceUrl: "https://ditto-app-test.run.app",
  }

  beforeEach(() => {
    mocks.fetch.mockReset()
    mocks.defaultAuth.mockReset().mockImplementation(() => {
      throw new Error("No default Firebase app")
    })
    mocks.waitForAuthReady.mockReset().mockResolvedValue(activeUser)
  })

  it("publishes through the active named account", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response(JSON.stringify(result)))

    await expect(
      redeployAgentApp(activeUser.uid, "folder/test app", "workspace/name")
    ).resolves.toEqual(result)

    expect(mocks.defaultAuth).not.toHaveBeenCalled()
    expect(mocks.fetch).toHaveBeenCalledWith(
      activeUser,
      expect.stringContaining(
        "/api/v2/users/named-account/agent/apps/folder%2Ftest%20app/redeploy?kg=workspace%2Fname"
      ),
      expect.objectContaining({ method: "POST" })
    )
  })

  it("drops the request if the account switched", async () => {
    await expect(
      redeployAgentApp("previous-user", "app", "")
    ).rejects.toMatchObject({
      name: "AbortError",
    })

    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})

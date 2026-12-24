import { beforeEach, describe, expect, it, vi } from "vitest"
import { exchangeGoogleCode } from "@/api/apps"
import { exchangeDiscordCode } from "@/api/discord"
import { exchangeGitHubCode } from "@/api/github"
import { consumeIdentityLink } from "@/api/slack"
import { toUserFacingError } from "@/lib/errors"
import { DittoHTTPError } from "@/types/errors"

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetch")>()),
  fetchWithDittoHeaders: fetchMock,
}))

const LEAK = "pq: token abc123 rejected"

describe("connector API failures", () => {
  beforeEach(() => fetchMock.mockReset())

  it.each([
    ["Google", () => exchangeGoogleCode("u", "code", "state")],
    ["Discord", () => exchangeDiscordCode("u", "code", "state", "uri")],
    ["GitHub", () => exchangeGitHubCode("u", "code", "state", "uri")],
    ["identity link", () => consumeIdentityLink("token")],
  ])("reports a %s failure without the response text", async (_name, call) => {
    fetchMock.mockResolvedValue(
      new Response(LEAK, { status: 500, headers: { "request-id": "ref-1" } })
    )
    const error = await (call as () => Promise<unknown>)().catch(
      (caught: unknown) => caught
    )
    expect(error).toBeInstanceOf(DittoHTTPError)
    const ue = toUserFacingError(error)
    expect(ue.referenceId).toBe("ref-1")
    expect(JSON.stringify(ue)).not.toContain("abc123")
  })
})

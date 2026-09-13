import { beforeEach, describe, expect, it, vi } from "vitest"
import { ErrorPaymentRequired } from "@/types/errors"
import {
  getSessionControl,
  isRemoteControlTierError,
  listHosts,
  placementLabel,
  RemoteControlTierError,
  SessionControlSchema,
  submitSessionTurn,
} from "./sessionControl"

const mocks = vi.hoisted(() => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mocks.fetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mocks.fetchDittoAPIOrThrow(...args),
}))

describe("sessionControl API", () => {
  beforeEach(() => {
    mocks.fetchDittoAPI.mockReset()
    mocks.fetchDittoAPIOrThrow.mockReset()
  })

  it("parses a local placement with its host and tolerates unknown statuses", () => {
    const parsed = SessionControlSchema.parse({
      placement: { kind: "local", hostId: "h1" },
      host: {
        id: "h1",
        name: "MacBook",
        kind: "cli",
        online: true,
        lastSeenAt: null,
      },
      mode: "tui",
      lastTurn: { turnId: "t1", status: "something_new" },
    })
    expect(parsed.placement.kind).toBe("local")
    expect(parsed.host?.name).toBe("MacBook")
    expect(parsed.lastTurn?.status).toBe("finished")
    expect(placementLabel(parsed)).toBe("MacBook")
    expect(placementLabel({ placement: { kind: "cloud" } } as never)).toBe(
      "Ditto Code"
    )
  })

  it("loads placement from /api/v5/sessions/{threadId}", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({
      ok: { placement: { kind: "none" } },
    })
    const control = await getSessionControl("external:inference-abc")
    expect(control.placement.kind).toBe("none")
    expect(mocks.fetchDittoAPI).toHaveBeenCalledWith(
      "/api/v5/sessions/external%3Ainference-abc",
      expect.anything()
    )
  })

  it("posts a turn with text and attachment ids", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({
      turnId: "t9",
      status: "delivered",
    })
    const res = await submitSessionTurn("thread-1", {
      text: "run the tests",
      attachmentIds: ["file-a", "file-b"],
    })
    expect(res).toEqual({ turnId: "t9", status: "delivered" })
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/sessions/thread-1/turns",
      expect.anything(),
      {
        method: "POST",
        body: { text: "run the tests", attachmentIds: ["file-a", "file-b"] },
      }
    )
  })

  it("maps a 402 into RemoteControlTierError", async () => {
    mocks.fetchDittoAPIOrThrow.mockRejectedValue(ErrorPaymentRequired)
    await expect(
      submitSessionTurn("thread-1", { text: "x", attachmentIds: [] })
    ).rejects.toBeInstanceOf(RemoteControlTierError)
    expect(isRemoteControlTierError(ErrorPaymentRequired)).toBe(true)
    expect(isRemoteControlTierError(new Error("nope"))).toBe(false)
  })

  it("lists hosts with their sessions", async () => {
    mocks.fetchDittoAPI.mockResolvedValue({
      ok: {
        hosts: [
          {
            id: "h1",
            name: "MacBook",
            kind: "cli",
            online: true,
            sessions: [{ threadId: "t1", harness: "claude-code" }],
          },
        ],
      },
    })
    const hosts = await listHosts()
    expect(hosts).toHaveLength(1)
    expect(hosts[0].sessions[0].threadId).toBe("t1")
  })
})

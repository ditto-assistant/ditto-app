import { afterEach, describe, expect, it, vi } from "vitest"

const fetchMock = vi.hoisted(() => vi.fn())

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => fetchMock(...args),
}))

import {
  ProposeChannelPrivilegeResponseSchema,
  proposeChannelPrivilegeChange,
} from "./channelPrivileges"

describe("proposeChannelPrivilegeChange", () => {
  afterEach(() => fetchMock.mockReset())

  // The backend decodes this body strictly (unknown fields are refused), so
  // each level sends only its own fields.
  it("sends only each level's own fields", async () => {
    fetchMock.mockResolvedValue({ ok: { status: "unchanged" }, err: undefined })
    await proposeChannelPrivilegeChange({
      app: "telegram",
      level: "allowlisted_recipients",
      recipients: ["sess-mom", "sess-sam"],
      connectionId: "ignored",
      reason: "  family  ",
    })
    await proposeChannelPrivilegeChange({
      app: "slack",
      level: "unrestricted",
      recipients: ["ignored"],
      connectionId: "conn-bot",
      reason: "   ",
    })
    await proposeChannelPrivilegeChange({
      app: "discord",
      level: "ask_every_time",
    })

    const bodies = fetchMock.mock.calls.map((c) => {
      expect(c[0]).toBe("/api/v5/channel-privileges/proposals")
      expect((c[2] as { method: string }).method).toBe("POST")
      return (c[2] as { body: unknown }).body
    })
    expect(bodies).toEqual([
      {
        app: "telegram",
        level: "allowlisted_recipients",
        recipients: [{ id: "sess-mom" }, { id: "sess-sam" }],
        reason: "family",
      },
      { app: "slack", level: "unrestricted", connectionId: "conn-bot" },
      { app: "discord", level: "ask_every_time" },
    ])
  })

  it("reads a pending card and an unchanged answer", () => {
    expect(
      ProposeChannelPrivilegeResponseSchema.parse({
        status: "pending",
        approval: {
          id: "a1",
          toolName: "propose_channel_privilege_change",
          extra: 1,
        },
      }).status
    ).toBe("pending")
    expect(
      ProposeChannelPrivilegeResponseSchema.parse({
        status: "unchanged",
        app: "telegram",
        level: "ask_every_time",
        message: "already",
      }).status
    ).toBe("unchanged")
  })
})

import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  AGENTS_SUGGESTED,
  INBOX_DECLINED,
  notificationUnavailable,
  postOnboardingNotification,
} from "./onboardingNotifications"

const api = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: api.fetch }))

describe("postOnboardingNotification (DITTO-2777)", () => {
  beforeEach(() => api.fetch.mockReset())

  it("asks for the kind and returns its delivery", async () => {
    api.fetch.mockResolvedValue({
      kind: INBOX_DECLINED,
      messageId: "m1",
      threadId: "main",
      created: true,
    })
    await expect(postOnboardingNotification(INBOX_DECLINED)).resolves.toEqual(
      expect.objectContaining({ kind: INBOX_DECLINED, threadId: "main" })
    )
    expect(api.fetch).toHaveBeenCalledWith(
      "/api/v5/onboarding/notifications",
      expect.anything(),
      { method: "POST", body: { kind: INBOX_DECLINED } }
    )
  })

  it("does not take another kind's delivery for this one", async () => {
    api.fetch.mockResolvedValue({
      kind: INBOX_DECLINED,
      messageId: "m1",
      created: false,
    })
    await expect(postOnboardingNotification(AGENTS_SUGGESTED)).rejects.toThrow(
      /asked for onboarding.agents_suggested/
    )
  })

  it("reads only a 404 as the kind being off", () => {
    expect(notificationUnavailable(new DittoHTTPError(404, "not found"))).toBe(
      true
    )
    expect(notificationUnavailable(new DittoHTTPError(409, "conflict"))).toBe(
      false
    )
    expect(notificationUnavailable(new Error("offline"))).toBe(false)
  })
})

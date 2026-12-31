import { describe, expect, it } from "vitest"
import { DittoBackendError } from "@/types/errors"
import { peopleSearchLimitLine } from "./limitRefusal"
import { toUserFacingError } from "./userFacingError"

const HOUR = 3_600_000
const t = (key: string, params?: Record<string, unknown>) =>
  key.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name]))

const backend = (
  status: number,
  code: string,
  extra: { action?: string; retryAfterMs?: number } = {}
) => new DittoBackendError({ status, code, message: "internal text", ...extra })

describe("limits", () => {
  it.each([
    [undefined, "Try again tomorrow."],
    [0, "Try again tomorrow."],
    [10 * 60_000, "Try again in an hour."],
    [HOUR, "Try again in an hour."],
    [4.2 * HOUR, "Try again in 5 hours."],
  ])("with %s ms left it says: %s", (retryAfterMs, line) => {
    const ue = toUserFacingError(
      backend(429, "daily_limit_reached", { action: "wait", retryAfterMs })
    )
    expect(ue.message).toBe(`You've reached today's limit for this. ${line}`)
    expect(ue.action).toBe("wait")
    expect(ue.reportable).toBe(false)
  })

  it("explains the search limit, and only that one, in a search box", () => {
    const line = peopleSearchLimitLine(
      backend(429, "people_search_daily_limit", { retryAfterMs: 3 * HOUR }),
      t
    )
    expect(line).toBe(
      "You've reached today's limit for finding people. People you know still show up. Try again in 3 hours."
    )
    expect(
      peopleSearchLimitLine(backend(429, "rate_limited"), t)
    ).toBeUndefined()
    expect(peopleSearchLimitLine(undefined, t)).toBeUndefined()
  })

  it("asks to confirm the address instead of signing in", () => {
    const ue = toUserFacingError(
      backend(403, "email_confirmation_required", { action: "sign_in" })
    )
    expect(ue.title).toBe("Confirm your email address first")
    expect(ue.action).toBeUndefined()
    expect(ue.reportable).toBe(false)
  })

  it("offers a retry when the address couldn't be checked", () => {
    const ue = toUserFacingError(
      backend(503, "email_confirmation_unavailable", { action: "retry" })
    )
    expect(ue.title).toBe("We couldn't check your email address")
    expect(ue.action).toBe("retry")
  })

  it("says that too many meeting bots are running", () => {
    const ue = toUserFacingError(backend(409, "meeting_bots_at_once"))
    expect(ue.title).toBe("Too many meeting bots are running")
  })
})

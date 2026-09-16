import { beforeEach, describe, expect, it } from "vitest"
import {
  ACCOUNT_SUSPENSION_SUPPORT_EMAIL,
  accountSuspension,
  clearAccountSuspension,
  parseAccountSuspensionPayload,
  reportAccountSuspension,
} from "./accountSuspension"

describe("account suspension state", () => {
  beforeEach(clearAccountSuspension)

  it("parses the backend 423 contract", () => {
    expect(
      parseAccountSuspensionPayload(423, {
        error: {
          code: "account_suspended",
          message: "Your account has been suspended",
          reason: "Suspicious account activity",
          supportEmail: "support@heyditto.ai",
        },
      })
    ).toEqual({
      reason: "Suspicious account activity",
      supportEmail: ACCOUNT_SUSPENSION_SUPPORT_EMAIL,
    })
  })

  it("does not treat an unrelated or incorrectly-statused error as a suspension", () => {
    expect(
      parseAccountSuspensionPayload(423, {
        error: { code: "resource_locked", reason: "Busy" },
      })
    ).toBeNull()
    expect(
      parseAccountSuspensionPayload(403, {
        error: { code: "account_suspended", reason: "Blocked" },
      })
    ).toBeNull()
  })

  it("pins support links to Ditto's address", () => {
    expect(
      parseAccountSuspensionPayload(423, {
        code: "account_suspended",
        reason: "Policy violation",
        supportEmail: "attacker@example.com",
      })
    ).toEqual({
      reason: "Policy violation",
      supportEmail: ACCOUNT_SUSPENSION_SUPPORT_EMAIL,
    })
  })

  it("reports and clears a suspension", () => {
    reportAccountSuspension({
      reason: "Review required",
      supportEmail: ACCOUNT_SUSPENSION_SUPPORT_EMAIL,
    })
    expect(accountSuspension()?.reason).toBe("Review required")

    clearAccountSuspension()
    expect(accountSuspension()).toBeNull()
  })
})

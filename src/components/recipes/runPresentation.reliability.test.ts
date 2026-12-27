import { describe, expect, it } from "vitest"
import {
  FAILURE_INSUFFICIENT_BALANCE,
  FAILURE_OUTPUT_FORMAT,
  FAILURE_WALLET_RESERVED,
} from "@/api/recipes"
import { addCreditsFixes, runAgainFixes, runFailure } from "./runPresentation"

describe("runAgainFixes", () => {
  it("recommends running again for output_format and wallet_funds_reserved failures", () => {
    expect(runAgainFixes({ code: FAILURE_OUTPUT_FORMAT })).toBe(true)
    expect(runAgainFixes({ code: FAILURE_WALLET_RESERVED })).toBe(true)
  })

  it("does not recommend running again for non-transient failures", () => {
    expect(runAgainFixes({ code: "org_spend_cap_exhausted" })).toBe(false)
    expect(runAgainFixes({ code: "" })).toBe(false)
  })
})

describe("addCreditsFixes", () => {
  it("is the remedy when the account can't pay, and only then", () => {
    expect(addCreditsFixes({ code: FAILURE_INSUFFICIENT_BALANCE })).toBe(true)
    expect(addCreditsFixes({ code: "resource_funds_exhausted" })).toBe(true)
    // Credits held by another run come back by themselves.
    expect(addCreditsFixes({ code: FAILURE_WALLET_RESERVED })).toBe(false)
    // More credits don't lift an organization's spending cap.
    expect(addCreditsFixes({ code: "resource_spend_limit_reached" })).toBe(
      false
    )
    expect(addCreditsFixes({ code: "" })).toBe(false)
  })

  it("drops the raw balance error only when there is a plain reason", () => {
    const errorMessage = "insufficient_balance: insufficient balance: empty"
    const failure = {
      errorMessage,
      failureCode: FAILURE_INSUFFICIENT_BALANCE,
      failureReason: "You're out of credits.",
    }
    expect(runFailure(failure, []).detail).toBe("")
    expect(runFailure({ errorMessage }, []).detail).toBe(errorMessage)
  })
})

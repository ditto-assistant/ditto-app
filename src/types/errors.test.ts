import { describe, expect, it } from "vitest"
import { DittoBackendError, getErrorCode, ProblemDetailError } from "./errors"

describe("getErrorCode", () => {
  it("reads a typed backend error code", () => {
    expect(
      getErrorCode(
        new DittoBackendError({
          status: 409,
          message: "receipt belongs to another account",
          code: "revenuecat_ownership_conflict",
        })
      )
    ).toBe("revenuecat_ownership_conflict")
  })

  it("reads an RFC problem extension code", () => {
    expect(
      getErrorCode(
        new ProblemDetailError({
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "receipt belongs to another account",
          code: "revenuecat_ownership_conflict",
        })
      )
    ).toBe("revenuecat_ownership_conflict")
  })
})

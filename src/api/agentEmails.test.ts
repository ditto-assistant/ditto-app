import { describe, expect, it } from "vitest"
import {
  DittoBackendError,
  DittoHTTPError,
  ErrorPaymentRequired,
  ProblemDetailError,
} from "@/types/errors"
import { agentEmailRefusalCode } from "./agentEmails"

describe("agentEmailRefusalCode", () => {
  it("maps every uncoded 402 shape from the fetch layer to the plan limit", () => {
    // fetchDittoAPI returns these for a 402 without a code; all three extend
    // DittoHTTPError, so the status check covers each.
    const uncoded402s = [
      ErrorPaymentRequired,
      new DittoBackendError({ status: 402, message: "limit", ref: "r-1" }),
      new ProblemDetailError({
        type: "about:blank",
        title: "Payment Required",
        status: 402,
        detail: "limit",
      }),
      new DittoHTTPError(402, "HTTP 402"),
    ]
    for (const error of uncoded402s) {
      expect(agentEmailRefusalCode(error)).toBe("agent_email_limit_reached")
    }
  })

  it("prefers the backend's machine-readable code", () => {
    const error = new DittoBackendError({
      status: 403,
      message: "off",
      code: "agent_email_unavailable",
    })
    expect(agentEmailRefusalCode(error)).toBe("agent_email_unavailable")
  })

  it("returns undefined for other failures", () => {
    expect(
      agentEmailRefusalCode(new DittoHTTPError(500, "boom"))
    ).toBeUndefined()
    expect(agentEmailRefusalCode(new Error("network"))).toBeUndefined()
  })
})

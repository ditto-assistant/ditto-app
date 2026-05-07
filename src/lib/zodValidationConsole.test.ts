import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { logZodValidationError } from "./zodValidationConsole"

describe("logZodValidationError", () => {
  it("prints readable issue paths and messages", () => {
    const schema = z.object({
      billing: z.object({
        planTier: z.string(),
      }),
    })
    const result = schema.safeParse({ billing: { planTier: 1 } })

    if (result.success) {
      throw new Error("Expected schema validation to fail")
    }

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    logZodValidationError("path", "/api/v2/users/u1", result.error, {
      billing: { planTier: 1 },
    })

    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "[fetchDittoAPI] Zod validation failed: for path /api/v2/users/u1\n  1. billing.planTier:"
      ),
      expect.objectContaining({
        issues: [
          expect.objectContaining({
            path: "billing.planTier",
            code: "invalid_type",
          }),
        ],
        responseBody: { billing: { planTier: 1 } },
      })
    )
  })
})

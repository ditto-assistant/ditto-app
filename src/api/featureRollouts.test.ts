import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError, ResponseValidationError } from "@/types/errors"
import {
  reportRolloutExposure,
  requestRolloutAssignment,
} from "./featureRollouts"

const api = vi.hoisted(() => ({
  calls: [] as Array<{ url: string; options: Record<string, unknown> }>,
  result: { ok: {} } as { ok?: unknown; err?: Error },
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: vi.fn(
    async (url: string, _schema: unknown, options: Record<string, unknown>) => {
      api.calls.push({ url, options })
      return api.result
    }
  ),
}))
vi.mock("@/lib/platform", () => ({ getPlatformString: () => "pwa" }))
vi.mock("@/lib/appVersion", () => ({ APP_VERSION: "3.127.2" }))

const httpError = (status: number) =>
  Object.assign(Object.create(DittoHTTPError.prototype), {
    status,
    name: "DittoHTTPError",
  }) as Error

describe("feature rollouts API", () => {
  beforeEach(() => {
    api.calls = []
  })

  it("asks the gate under the account's own token only", async () => {
    api.result = {
      ok: {
        assigned: true,
        assignment: {
          rollout: "r",
          arm: "holdout",
          variant: "control",
          revision: 1,
          assignedAt: "2026-11-18T00:00:00Z",
        },
      },
    }
    expect(
      await requestRolloutAssignment("inbox-first-setup-2026-11", "u1")
    ).toEqual({
      variant: "control",
      arm: "holdout",
    })
    expect(api.calls[0].url).toBe(
      "/api/v5/feature-rollouts/inbox-first-setup-2026-11/assignment"
    )
    expect(api.calls[0].options).toMatchObject({
      method: "POST",
      expectedUserID: "u1",
    })
    api.result = { ok: { assigned: false, reason: "gate_off" } }
    expect(await requestRolloutAssignment("r", "u1")).toBeNull()
    // Assigned with no arm is not an answer to act on.
    api.result = { ok: { assigned: true } }
    expect(await requestRolloutAssignment("r", "u1")).toBe("unavailable")
    api.result = { err: httpError(404) }
    expect(await requestRolloutAssignment("r", "u1")).toBe("unavailable")
  })

  it("reports an exposure with allowlisted fields and says whether to retry", async () => {
    api.result = { ok: { exposure: { variant: "treatment", first: true } } }
    expect(
      await reportRolloutExposure("r", "u1", {
        variant: "treatment",
        surface: "setup_inbox",
      })
    ).toBe("done")
    expect(api.calls[0].options).toMatchObject({
      method: "POST",
      expectedUserID: "u1",
      // A PWA is the web platform to the server's allowlist.
      body: {
        variant: "treatment",
        surface: "setup_inbox",
        platform: "web",
        appVersion: "3.127.2",
      },
    })
    for (const [err, want] of [
      [httpError(404), "done"],
      [httpError(400), "done"],
      [new ResponseValidationError("html"), "done"],
      [httpError(401), "retry"],
      [httpError(429), "retry"],
      [httpError(408), "retry"],
      [httpError(425), "retry"],
      // A problem-detail refusal carries its status on the cause.
      [Object.assign(new Error("problem"), { cause: { status: 403 } }), "done"],
      [httpError(503), "retry"],
      [new TypeError("network"), "retry"],
      [Object.assign(new Error("switched"), { name: "AbortError" }), "retry"],
    ] as const) {
      api.result = { err }
      expect(
        await reportRolloutExposure("r", "u1", {
          variant: "control",
          surface: "setup_ask_anything",
        })
      ).toBe(want)
    }
  })
})

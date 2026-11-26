import type { User } from "firebase/auth"
import { FirebaseError } from "firebase/app"
import { afterEach, describe, expect, it, vi } from "vitest"
import { sendBrandedVerificationEmail } from "./verificationEmail"

vi.unmock("firebase/app")

vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://preview.example",
}))
afterEach(() => vi.unstubAllGlobals())

describe("branded verification email", () => {
  it.each([null, "", "not-a-number", "-1", "Infinity"])(
    "leaves invalid retry timing unset (%s)",
    async (value) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(null, {
              status: 429,
              headers: value === null ? {} : { "Retry-After": value },
            })
        )
      )
      try {
        await sendBrandedVerificationEmail({
          getIdToken: async () => "account-a",
        } as User)
        expect.unreachable()
      } catch (error) {
        expect(error).toBeInstanceOf(FirebaseError)
        expect(
          (error as FirebaseError).customData?.retryAfterSeconds
        ).toBeUndefined()
      }
    }
  )
  it("returns a FirebaseError with the server's daily cooldown", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(null, {
            status: 429,
            headers: { "Retry-After": "7200" },
          })
      )
    )
    try {
      await sendBrandedVerificationEmail({
        getIdToken: async () => "account-a",
      } as User)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(FirebaseError)
      expect(error).toMatchObject({
        code: "auth/too-many-requests",
        customData: { retryAfterSeconds: 7200 },
      })
    }
  })
  it("uses the supplied account token without accepting a destination or link", async () => {
    const request = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal("fetch", request)
    await sendBrandedVerificationEmail({
      getIdToken: async () => "account-a",
    } as User)
    expect(request).toHaveBeenCalledWith(
      "https://preview.example/api/v5/auth/verification-email",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer account-a",
          Accept: "application/json",
        },
      }
    )
  })
  it.each([429, 503])(
    "preserves actionable errors for status %s",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("private diagnostics", { status }))
      )
      await expect(
        sendBrandedVerificationEmail({
          getIdToken: async () => "account-a",
        } as User)
      ).rejects.toMatchObject({
        code:
          status === 429
            ? "auth/too-many-requests"
            : "auth/network-request-failed",
      })
    }
  )
})

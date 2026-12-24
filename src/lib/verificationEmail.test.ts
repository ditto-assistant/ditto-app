import type { User } from "firebase/auth"
import { FirebaseError } from "firebase/app"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { sendBrandedVerificationEmail } from "./verificationEmail"

const mocks = vi.hoisted(() => ({ sendEmailVerification: vi.fn() }))

vi.unmock("firebase/app")
vi.mock("firebase/auth", () => ({
  sendEmailVerification: mocks.sendEmailVerification,
}))
vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://preview.example",
}))

const user = { getIdToken: async () => "account-a" } as User
const loginURL = `${window.location.origin}/login`

function respond(status: number, headers: Record<string, string> = {}) {
  const request = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(status === 204 ? null : "private diagnostics", {
        status,
        headers,
      })
  )
  vi.stubGlobal("fetch", request)
  return request
}

beforeEach(() => {
  mocks.sendEmailVerification.mockReset()
  mocks.sendEmailVerification.mockResolvedValue(undefined)
})
afterEach(() => vi.unstubAllGlobals())

describe("branded verification email", () => {
  it("uses the supplied account token and does not also send through Firebase", async () => {
    const request = respond(204)
    await sendBrandedVerificationEmail(user)
    expect(request).toHaveBeenCalledOnce()
    const [url, init] = request.mock.calls[0]
    expect(url).toBe("https://preview.example/api/v5/auth/verification-email")
    expect(init).toMatchObject({
      method: "POST",
      headers: { Authorization: "Bearer account-a" },
    })
    expect(init.body).toBeUndefined()
    expect(mocks.sendEmailVerification).not.toHaveBeenCalled()
  })

  it("sends only the onboarding destination in the request body", async () => {
    const request = respond(204)
    await sendBrandedVerificationEmail(user, "/onboarding?template=a")
    expect(request.mock.calls[0][1].body).toBe(
      JSON.stringify({ redirect: "/onboarding?template=a" })
    )
  })

  it.each([400, 401, 403, 404, 500, 503])(
    "falls back to Firebase's email on status %s",
    async (status) => {
      respond(status)
      await sendBrandedVerificationEmail(user)
      expect(mocks.sendEmailVerification).toHaveBeenCalledExactlyOnceWith(
        user,
        { url: loginURL, handleCodeInApp: false }
      )
    }
  )

  it("falls back on a network failure and keeps the onboarding destination", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      })
    )
    await sendBrandedVerificationEmail(user, "/onboarding?template=a")
    expect(mocks.sendEmailVerification).toHaveBeenCalledOnce()
    const settings = mocks.sendEmailVerification.mock.calls[0][1]
    expect(new URL(settings.url).searchParams.get("redirect")).toBe(
      "/onboarding?template=a"
    )
  })

  it("reports the failure when Firebase cannot send either", async () => {
    respond(503)
    mocks.sendEmailVerification.mockRejectedValueOnce(
      new FirebaseError("auth/network-request-failed", "offline")
    )
    await expect(sendBrandedVerificationEmail(user)).rejects.toMatchObject({
      code: "auth/network-request-failed",
    })
  })

  it.each([
    ["7200", 7200],
    ["999999", 86400],
    [null, undefined],
    ["", undefined],
    ["not-a-number", undefined],
    ["-1", undefined],
    ["0", undefined],
  ])(
    "does not bypass a rate limit through Firebase (Retry-After %s)",
    async (value, retryAfterSeconds) => {
      respond(429, value === null ? {} : { "Retry-After": value })
      const error = await sendBrandedVerificationEmail(user).catch(
        (e: unknown) => e
      )
      expect(error).toBeInstanceOf(FirebaseError)
      expect((error as FirebaseError).code).toBe("auth/too-many-requests")
      expect((error as FirebaseError).customData?.retryAfterSeconds).toBe(
        retryAfterSeconds
      )
      expect(mocks.sendEmailVerification).not.toHaveBeenCalled()
    }
  )
})

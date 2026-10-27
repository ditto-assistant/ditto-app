import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AuthRequiredError, DittoHTTPError } from "@/types/errors"
import {
  captureReferralParam,
  claimStoredReferralCode,
  clearStoredReferralCode,
  getStoredReferralCode,
  isTerminalClaimResponse,
  normalizeReferralCode,
  REFERRAL_CODE_TTL_MS,
  referralSignupPath,
  storedCodeVersion,
  storeReferralCode,
} from "./referralCode"

const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
}))

vi.mock("@/api/referrals", () => ({
  claimReferralCode: (...args: unknown[]) => mocks.claim(...args),
}))

const KEY = "ditto.referralCode"

beforeEach(() => {
  flush()
  localStorage.clear()
  mocks.claim.mockReset()
})

describe("normalizeReferralCode", () => {
  it.each([
    ["abcd-2345", "abcd-2345"],
    ["  ABCD-2345 ", "abcd-2345"],
    ["wxyz-7777", "wxyz-7777"],
  ])("accepts %j as %j", (raw, expected) => {
    expect(normalizeReferralCode(raw)).toBe(expected)
  })

  it.each([
    "",
    "abcd2345",
    "abcd-234",
    "abcd-23456",
    "abcd-2341", // 1 is not base32
    "abc0-2345", // 0 is not base32
    "abcd_2345",
    "maya",
    "abcd-2345/x",
    null,
    undefined,
  ])("rejects %j", (raw) => {
    expect(normalizeReferralCode(raw)).toBeNull()
  })
})

describe("stored referral code", () => {
  it("stores a normalized code for 30 days and bumps the version", () => {
    const before = storedCodeVersion()
    expect(storeReferralCode(" AbCd-2345 ", 1_000)).toBe(true)
    flush()
    expect(storedCodeVersion()).toBe(before + 1)
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toEqual({
      code: "abcd-2345",
      expiresAt: 1_000 + REFERRAL_CODE_TTL_MS,
    })
    expect(getStoredReferralCode(1_000 + REFERRAL_CODE_TTL_MS)).toBe(
      "abcd-2345"
    )
  })

  it("expires after 30 days and removes the entry", () => {
    storeReferralCode("abcd-2345", 0)
    expect(getStoredReferralCode(REFERRAL_CODE_TTL_MS + 1)).toBeNull()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("does not store an invalid code or replace a valid one with it", () => {
    storeReferralCode("abcd-2345")
    expect(storeReferralCode("not a code")).toBe(false)
    expect(getStoredReferralCode()).toBe("abcd-2345")
  })

  it("replaces an older code with the latest valid link", () => {
    storeReferralCode("abcd-2345")
    storeReferralCode("wxyz-7777")
    expect(getStoredReferralCode()).toBe("wxyz-7777")
  })

  it("drops a malformed or tampered entry", () => {
    localStorage.setItem(KEY, "{not json")
    expect(getStoredReferralCode()).toBeNull()
    localStorage.setItem(
      KEY,
      JSON.stringify({ code: "<script>", expiresAt: Date.now() + 1000 })
    )
    expect(getStoredReferralCode()).toBeNull()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("survives unavailable storage", () => {
    const setItem = vi
      .spyOn(localStorage, "setItem")
      .mockImplementationOnce(() => {
        throw new Error("blocked")
      })
    expect(storeReferralCode("abcd-2345")).toBe(false)
    setItem.mockRestore()
    const getItem = vi
      .spyOn(localStorage, "getItem")
      .mockImplementationOnce(() => {
        throw new Error("blocked")
      })
    expect(getStoredReferralCode()).toBeNull()
    getItem.mockRestore()
  })

  it("captures ?ref= from any URL", () => {
    expect(captureReferralParam("?utm_source=x&ref=ABCD-2345")).toBe(true)
    expect(getStoredReferralCode()).toBe("abcd-2345")
    clearStoredReferralCode()
    expect(captureReferralParam("?ref=nope")).toBe(false)
    expect(captureReferralParam("")).toBe(false)
    expect(getStoredReferralCode()).toBeNull()
  })

  it("sends signed-out visitors to signup, then referral onboarding", () => {
    const path = referralSignupPath()
    expect(path.startsWith("/signup?redirect=")).toBe(true)
    expect(
      decodeURIComponent(
        new URLSearchParams(path.split("?")[1]).get("redirect") ?? ""
      )
    ).toBe("/onboarding?landing=referral")
  })
})

describe("claim clearing rules", () => {
  it.each([
    ["bound", { ok: { result: "bound", inviter: "maya" } }],
    ["not_new", { ok: { result: "not_new", inviter: "" } }],
    ["already_referred", { ok: { result: "already_referred", inviter: "" } }],
    ["unknown reason", { ok: { result: "something_new", inviter: "" } }],
    ["400", { err: new DittoHTTPError(400, "HTTP 400: bad") }],
    ["404", { err: new DittoHTTPError(404, "HTTP 404: missing") }],
  ])("clears the code on %s", async (_label, response) => {
    storeReferralCode("abcd-2345")
    mocks.claim.mockResolvedValueOnce(response)
    await expect(claimStoredReferralCode()).resolves.toBe("cleared")
    expect(getStoredReferralCode()).toBeNull()
  })

  it.each([
    ["500", { err: new DittoHTTPError(500, "HTTP 500: boom") }],
    ["503", { err: new DittoHTTPError(503, "HTTP 503: down") }],
    ["401", { err: new AuthRequiredError() }],
    ["network", { err: new TypeError("Failed to fetch") }],
  ])("keeps the code on %s", async (_label, response) => {
    storeReferralCode("abcd-2345")
    mocks.claim.mockResolvedValueOnce(response)
    await expect(claimStoredReferralCode()).resolves.toBe("kept")
    expect(getStoredReferralCode()).toBe("abcd-2345")
  })

  it("keeps the code when the request throws", async () => {
    storeReferralCode("abcd-2345")
    mocks.claim.mockRejectedValueOnce(new Error("offline"))
    await expect(claimStoredReferralCode()).resolves.toBe("kept")
    expect(getStoredReferralCode()).toBe("abcd-2345")
  })

  it("posts the stored code for the given account", async () => {
    storeReferralCode("abcd-2345")
    mocks.claim.mockResolvedValueOnce({ ok: { result: "bound", inviter: "" } })
    const user = { uid: "u1" } as never
    await claimStoredReferralCode(user)
    expect(mocks.claim).toHaveBeenCalledWith("abcd-2345", user)
  })

  it("does nothing without a stored code", async () => {
    await expect(claimStoredReferralCode()).resolves.toBe("none")
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it("does not clear a newer code stored while the claim was in flight", async () => {
    storeReferralCode("abcd-2345")
    mocks.claim.mockImplementationOnce(async () => {
      storeReferralCode("wxyz-7777")
      return { ok: { result: "not_new", inviter: "" } }
    })
    await expect(claimStoredReferralCode()).resolves.toBe("cleared")
    expect(getStoredReferralCode()).toBe("wxyz-7777")
  })

  it("treats a missing response as not terminal", () => {
    expect(isTerminalClaimResponse(undefined)).toBe(false)
  })
})

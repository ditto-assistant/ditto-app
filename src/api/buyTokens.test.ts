import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockGetToken = vi.fn()

vi.mock("@/api/auth", () => ({
  getToken: () => mockGetToken(),
}))

vi.mock("@/firebaseConfig", () => ({
  routes: {
    checkoutSession: "https://api.example.com/v1/stripe/checkout-session",
  },
}))

import { DEFAULT_TOKEN_TOPUP_USD, startTokenCheckout } from "./buyTokens"

describe("startTokenCheckout", () => {
  let submitSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    mockGetToken.mockReset()
    submitSpy = vi
      .spyOn(HTMLFormElement.prototype, "submit")
      .mockImplementation(() => {})
    Object.defineProperty(window, "location", {
      value: {
        origin: "https://app.example.com",
        pathname: "/",
      },
      writable: true,
    })
  })

  afterEach(() => {
    submitSpy.mockRestore()
    document.body.innerHTML = ""
  })

  it("submits a checkout form with the expected token-purchase fields", async () => {
    mockGetToken.mockResolvedValue({
      ok: { token: "abc123", userID: "user-1", email: "user@example.com" },
    })

    await startTokenCheckout()

    expect(submitSpy).toHaveBeenCalledTimes(1)
    const form = submitSpy.mock.instances[0] as HTMLFormElement
    expect(form.method.toUpperCase()).toBe("POST")
    expect(form.action).toBe(
      "https://api.example.com/v1/stripe/checkout-session"
    )

    const fields = Object.fromEntries(
      Array.from(form.querySelectorAll("input")).map((input) => [
        input.name,
        input.value,
      ])
    )
    expect(fields).toMatchObject({
      authorization: "Bearer abc123",
      user_id: "user-1",
      product_type: "ditto_tokens",
      usd: String(DEFAULT_TOKEN_TOPUP_USD),
      email: "user@example.com",
      success_url: "https://app.example.com/?tokenSuccess=true",
      cancel_url: "https://app.example.com/",
    })
  })

  it("honors a custom USD amount", async () => {
    mockGetToken.mockResolvedValue({
      ok: { token: "abc123", userID: "user-1", email: null },
    })

    await startTokenCheckout(50)

    const form = submitSpy.mock.instances[0] as HTMLFormElement
    const usd = form.querySelector<HTMLInputElement>('input[name="usd"]')
    expect(usd?.value).toBe("50")
    // No email field when the user has no email on record.
    expect(form.querySelector('input[name="email"]')).toBeNull()
  })

  it("throws and does not submit when the user is not signed in", async () => {
    mockGetToken.mockResolvedValue({ err: new Error("User not logged in") })

    await expect(startTokenCheckout()).rejects.toThrow("User not logged in")
    expect(submitSpy).not.toHaveBeenCalled()
  })
})

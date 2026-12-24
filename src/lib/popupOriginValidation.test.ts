import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it, vi } from "vitest"
import type { Auth } from "firebase/auth"
import { makePopupOriginValidationRetryable } from "./popupOriginValidation"

/**
 * Mirrors firebase/auth's BrowserPopupRedirectResolver: one memoized origin
 * validation per Auth key, never evicted.
 */
class FakeResolver {
  originValidationPromises: Record<string, Promise<void> | undefined> = {}
  constructor(readonly validate: () => Promise<void>) {}
  _originValidation(auth: Auth): Promise<void> {
    const key = (auth as unknown as { _key(): string })._key()
    if (!this.originValidationPromises[key]) {
      this.originValidationPromises[key] = this.validate()
    }
    return this.originValidationPromises[key]
  }
}

function fakeAuth(resolver: unknown, key = "api-key:[DEFAULT]"): Auth {
  return { _key: () => key, _popupRedirectResolver: resolver } as never
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("makePopupOriginValidationRetryable", () => {
  it("retries origin validation after a transient network failure", async () => {
    const validate = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("auth/network-request-failed"))
      .mockResolvedValueOnce(undefined)
    const resolver = new FakeResolver(validate)
    const auth = fakeAuth(resolver)
    makePopupOriginValidationRetryable(auth)

    await expect(resolver._originValidation(auth)).rejects.toThrow(
      "network-request-failed"
    )
    await settle()
    await expect(resolver._originValidation(auth)).resolves.toBeUndefined()
    expect(validate).toHaveBeenCalledTimes(2)
  })

  it("documents the unpatched behavior: a rejection is cached forever", async () => {
    const validate = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("auth/network-request-failed"))
      .mockResolvedValue(undefined)
    const resolver = new FakeResolver(validate)
    const auth = fakeAuth(resolver)

    await expect(resolver._originValidation(auth)).rejects.toThrow()
    await settle()
    await expect(resolver._originValidation(auth)).rejects.toThrow()
    expect(validate).toHaveBeenCalledTimes(1)
  })

  it("clears a rejection cached before the wrapper was installed", async () => {
    const validate = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("auth/network-request-failed"))
      .mockResolvedValueOnce(undefined)
    const resolver = new FakeResolver(validate)
    const auth = fakeAuth(resolver)
    await expect(resolver._originValidation(auth)).rejects.toThrow()

    makePopupOriginValidationRetryable(auth)
    await settle()

    await expect(resolver._originValidation(auth)).resolves.toBeUndefined()
    expect(validate).toHaveBeenCalledTimes(2)
  })

  it("keeps a successful validation memoized", async () => {
    const validate = vi.fn(async () => undefined)
    const resolver = new FakeResolver(validate)
    const auth = fakeAuth(resolver)
    makePopupOriginValidationRetryable(auth)

    await resolver._originValidation(auth)
    await settle()
    await resolver._originValidation(auth)
    expect(validate).toHaveBeenCalledTimes(1)
  })

  it("wraps a shared resolver once and keeps each Auth key separate", async () => {
    const validate = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(undefined)
    const resolver = new FakeResolver(validate)
    const first = fakeAuth(resolver, "k:[DEFAULT]")
    const second = fakeAuth(resolver, "k:ditto-account-1")
    makePopupOriginValidationRetryable(first)
    const wrapped = resolver._originValidation
    makePopupOriginValidationRetryable(second)
    expect(resolver._originValidation).toBe(wrapped)

    await expect(resolver._originValidation(first)).rejects.toThrow()
    await resolver._originValidation(second)
    await settle()
    expect(Object.keys(resolver.originValidationPromises)).toEqual([
      "k:ditto-account-1",
    ])
  })

  it("is a no-op when the resolver internals are missing", () => {
    expect(() => {
      makePopupOriginValidationRetryable(fakeAuth(null))
      makePopupOriginValidationRetryable(fakeAuth({}))
      makePopupOriginValidationRetryable(
        fakeAuth({ originValidationPromises: {} })
      )
    }).not.toThrow()
  })

  it("matches the internals of the installed firebase/auth resolver", async () => {
    // Vitest resolves "firebase/auth" to the node build, whose resolver is a
    // stub, so load the browser build the app actually ships.
    const browserBuild = pathToFileURL(
      resolve(process.cwd(), "node_modules/@firebase/auth/dist/esm/index.js")
    ).href
    const { browserPopupRedirectResolver } = (await import(
      /* @vite-ignore */ browserBuild
    )) as typeof import("firebase/auth")
    const resolver = new (browserPopupRedirectResolver as unknown as new () => {
      originValidationPromises?: unknown
      _originValidation?: unknown
    })()

    // If an upgrade renames these, the helper silently stops working; fail
    // here instead so the fix gets re-evaluated against the new SDK.
    expect(resolver.originValidationPromises).toEqual({})
    expect(typeof resolver._originValidation).toBe("function")
  })
})

import { beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import {
  isRevokedCredentialError,
  onCredentialRevoked,
  revalidateCredential,
} from "./sessionRevocation"

function firebaseError(code: string) {
  return Object.assign(new Error(code), { code })
}

function userWith(getIdToken: User["getIdToken"], uid = "uid-1"): User {
  return { uid, getIdToken } as unknown as User
}

describe("isRevokedCredentialError", () => {
  it("recognises the codes a revoked refresh token produces", () => {
    expect(
      isRevokedCredentialError(firebaseError("auth/user-token-expired"))
    ).toBe(true)
    expect(isRevokedCredentialError(firebaseError("auth/user-disabled"))).toBe(
      true
    )
  })

  it("does not treat an unreachable network as a revocation", () => {
    expect(
      isRevokedCredentialError(firebaseError("auth/network-request-failed"))
    ).toBe(false)
    expect(isRevokedCredentialError(new Error("boom"))).toBe(false)
  })
})

describe("revalidateCredential", () => {
  let unsubscribe: (() => void) | undefined

  beforeEach(() => {
    unsubscribe?.()
    unsubscribe = undefined
    vi.restoreAllMocks()
  })

  it("forces a refresh rather than reading the cached token", async () => {
    const getIdToken = vi.fn(async () => "fresh")
    await revalidateCredential(userWith(getIdToken))
    expect(getIdToken).toHaveBeenCalledExactlyOnceWith(true)
  })

  it("reports a revoked credential and names the account", async () => {
    const revoked = vi.fn()
    unsubscribe = onCredentialRevoked(revoked)
    const user = userWith(
      vi.fn(async () => {
        throw firebaseError("auth/user-token-expired")
      }),
      "uid-revoked"
    )

    await expect(revalidateCredential(user)).resolves.toBe(false)
    expect(revoked).toHaveBeenCalledExactlyOnceWith(
      "uid-revoked",
      expect.objectContaining({ code: "auth/user-token-expired" })
    )
  })

  it("keeps the session when the check itself fails", async () => {
    const revoked = vi.fn()
    unsubscribe = onCredentialRevoked(revoked)
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const user = userWith(
      vi.fn(async () => {
        throw firebaseError("auth/network-request-failed")
      }),
      "uid-offline"
    )

    await expect(revalidateCredential(user)).resolves.toBe(true)
    expect(revoked).not.toHaveBeenCalled()
  })

  it("collapses a burst of concurrent checks into one refresh", async () => {
    const getIdToken = vi.fn(async () => "fresh")
    const user = userWith(getIdToken, "uid-burst")

    await Promise.all([
      revalidateCredential(user),
      revalidateCredential(user),
      revalidateCredential(user),
    ])

    expect(getIdToken).toHaveBeenCalledOnce()
  })

  it("checks again after an earlier check settled", async () => {
    const getIdToken = vi.fn(async () => "fresh")
    const user = userWith(getIdToken, "uid-again")

    await revalidateCredential(user)
    await revalidateCredential(user)

    expect(getIdToken).toHaveBeenCalledTimes(2)
  })

  it("stops notifying once a listener unsubscribes", async () => {
    const revoked = vi.fn()
    onCredentialRevoked(revoked)()
    const user = userWith(
      vi.fn(async () => {
        throw firebaseError("auth/user-token-expired")
      }),
      "uid-gone"
    )

    await revalidateCredential(user)
    expect(revoked).not.toHaveBeenCalled()
  })
})

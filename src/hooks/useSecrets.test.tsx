/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { renderHook, waitFor } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  recover: vi.fn(),
  reissue: vi.fn(),
  put: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock("@/api/secrets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/secrets")>()),
  recoverPassphrase: mocks.recover,
  reissueRecoveryKit: mocks.reissue,
  putSecret: mocks.put,
}))
vi.mock("sonner-solid", () => ({
  toast: { error: mocks.error, success: mocks.success },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

import {
  usePutSecret,
  useRecoverPassphrase,
  useReissueRecoveryKit,
} from "./useSecrets"

function wrapper(props: { children: JSX.Element }) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  return (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
}

afterEach(() => vi.resetAllMocks())

describe("useRecoverPassphrase", () => {
  // The keyring route answers a bad recovery code with the same errs body as a
  // bad passphrase. Surfacing it verbatim told a locked-out user their
  // PASSPHRASE was wrong while they were using their recovery code.
  it("tells a locked-out user their recovery code, not a passphrase, was wrong", async () => {
    mocks.recover.mockResolvedValue({
      err: new DittoHTTPError(403, "HTTP 403: incorrect secrets passphrase"),
    })
    const { result } = renderHook(() => useRecoverPassphrase(), { wrapper })
    result.mutate({
      recoveryCode: "ditto_rec_x",
      newPassphrase: "p".repeat(12),
    })
    await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
    const copy = mocks.error.mock.calls[0][0] as string
    expect(copy).toMatch(/recovery code didn't work/)
    expect(copy).not.toMatch(/HTTP|passphrase/i)
  })

  // Recovery does not spend the code (backend keeps the wrapping), so say so.
  it("tells the user their recovery kit still works after a reset", async () => {
    mocks.recover.mockResolvedValue({ ok: { configured: true } })
    const { result } = renderHook(() => useRecoverPassphrase(), { wrapper })
    result.mutate({
      recoveryCode: "ditto_rec_x",
      newPassphrase: "p".repeat(12),
    })
    await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    expect(mocks.success.mock.calls[0][0]).toMatch(/recovery kit still works/)
  })
})

const lockedErr = () => {
  // action and retryAfterMs ride on the errs body beyond BackendErrorPayload.
  const body = {
    status: 429,
    message: "too many wrong passphrases; wait before trying again",
    code: "vault_locked",
    action: "wait",
    retryAfterMs: 4 * 60_000,
  }
  return new DittoBackendError(body)
}

describe("useReissueRecoveryKit", () => {
  it("hands back the new code and shows no success toast over it", async () => {
    mocks.reissue.mockResolvedValue({
      ok: { recoveryCode: "ditto_rec_new", issuedAt: "2026-09-26T12:00:00Z" },
    })
    const { result } = renderHook(() => useReissueRecoveryKit(), { wrapper })
    const res = await result.mutateAsync("my passphrase")
    expect(res.recoveryCode).toBe("ditto_rec_new")
    expect(mocks.success).not.toHaveBeenCalled()
  })

  it("tells a wrong passphrase apart from a lockout", async () => {
    mocks.reissue.mockResolvedValueOnce({
      err: new DittoHTTPError(403, "HTTP 403: incorrect secrets passphrase"),
    })
    const { result } = renderHook(() => useReissueRecoveryKit(), { wrapper })
    result.mutate("wrong")
    await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
    expect(mocks.error.mock.calls[0][0]).toMatch(
      /isn't your current passphrase/
    )

    mocks.reissue.mockResolvedValueOnce({ err: lockedErr() })
    result.mutate("right, but locked")
    await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(2))
    const copy = mocks.error.mock.calls[1][0] as string
    expect(copy).toMatch(/Too many wrong passphrases/)
    expect(copy).toMatch(/4 minutes/)
    expect(copy).not.toMatch(/HTTP/)
  })
})

describe("passphrase-gated secret writes", () => {
  // Before vault_locked these toasted "HTTP 429: too many failed unlock
  // attempts…" verbatim.
  it("show the lockout copy instead of the raw server message", async () => {
    mocks.put.mockResolvedValue({ err: lockedErr() })
    const { result } = renderHook(() => usePutSecret(), { wrapper })
    result.mutate({ passphrase: "p", name: "A_KEY", value: "v" })
    await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
    const copy = mocks.error.mock.calls[0][0] as string
    expect(copy).toMatch(/Too many wrong passphrases/)
    expect(copy).not.toMatch(/HTTP/)
  })
})

/// <reference lib="dom" />
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { renderHook, waitFor } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  recover: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock("@/api/secrets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/secrets")>()),
  recoverPassphrase: mocks.recover,
}))
vi.mock("sonner-solid", () => ({
  toast: { error: mocks.error, success: mocks.success },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

import { useRecoverPassphrase } from "./useSecrets"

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

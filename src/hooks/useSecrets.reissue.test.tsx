import { flush } from "solid-js"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useReissueRecoveryKit } from "./useSecrets"

const mocks = vi.hoisted(() => ({
  reissueRecoveryKit: vi.fn(),
  uid: "vault-owner",
}))

vi.mock("@/api/secrets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/secrets")>()),
  reissueRecoveryKit: mocks.reissueRecoveryKit,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))

afterEach(() => {
  cleanup()
  mocks.reissueRecoveryKit.mockReset()
})

describe("useReissueRecoveryKit", () => {
  it("stays pending until active secrets queries finish refetching after reissue", async () => {
    const freshCode = `ditto_rec_${"d".repeat(64)}`
    mocks.reissueRecoveryKit.mockResolvedValue({
      ok: { recoveryCode: freshCode, issuedAt: "2026-11-26T00:00:00Z" },
    })

    let keyringFetches = 0
    let resolveSecondKeyringFetch!: (value: { version: number }) => void
    const fetchKeyring = () => {
      keyringFetches++
      if (keyringFetches === 1) return Promise.resolve({ version: 1 })
      return new Promise<{ version: number }>((resolve) => {
        resolveSecondKeyringFetch = resolve
      })
    }

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    let mutation!: ReturnType<typeof useReissueRecoveryKit>

    function Harness() {
      const keyring = useQuery(() => ({
        queryKey: ["secrets", "keyring"],
        queryFn: fetchKeyring,
      }))
      mutation = useReissueRecoveryKit()
      return (
        <span data-testid="ver">
          {keyring.isSuccess ? keyring.data.version : 0}
        </span>
      )
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    flush()

    await waitFor(() => expect(screen.getByTestId("ver").textContent).toBe("1"))

    let settled = false
    const mutatePromise = mutation.mutate("passphrase").then((res) => {
      settled = true
      return res
    })

    await waitFor(() => expect(keyringFetches).toBe(2))
    await Promise.resolve()
    expect(settled).toBe(false)
    expect(mutation.isPending).toBe(true)

    resolveSecondKeyringFetch({ version: 2 })
    const result = await mutatePromise
    expect(result.recoveryCode).toBe(freshCode)
    expect(settled).toBe(true)
    await waitFor(() => expect(mutation.isPending).toBe(false))
    expect(screen.getByTestId("ver").textContent).toBe("2")
  })
})

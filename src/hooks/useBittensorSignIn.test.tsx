import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { setTestFlags } from "@/test/featureFlags"
import { useBittensorSignInIdentities } from "./useBittensorSignIn"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "u-tao" }),
  }),
}))

const apiMocks = vi.hoisted(() => ({
  listBittensorIdentities: vi.fn(),
}))

vi.mock("@/api/bittensorAuth", async () => {
  const actual = await vi.importActual<typeof import("@/api/bittensorAuth")>(
    "@/api/bittensorAuth"
  )
  return {
    ...actual,
    listBittensorIdentities: apiMocks.listBittensorIdentities,
  }
})

function Harness() {
  const state = useBittensorSignInIdentities()
  return (
    <div>
      <span data-testid="count">{state.identities().length}</span>
      <span data-testid="error">{state.isError() ? "yes" : "no"}</span>
      <span data-testid="pending">{state.isPending() ? "yes" : "no"}</span>
      <button type="button" onClick={() => state.refetch()}>
        Refetch
      </button>
    </div>
  )
}

describe("useBittensorSignInIdentities", () => {
  beforeEach(() => {
    setTestFlags({ sign_in_with_bittensor: true })
    apiMocks.listBittensorIdentities.mockReset()
  })

  afterEach(() => {
    setTestFlags({})
  })

  it("exposes isError on fetch failure and recovers after refetch", async () => {
    apiMocks.listBittensorIdentities
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce([
        {
          id: "id-1",
          address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
          publicKey: `0x${"11".repeat(32)}`,
          cryptoType: "sr25519",
          kind: "sign-in",
          createdAt: "2026-11-29T00:00:00Z",
        },
      ])

    render(() => <Harness />)

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).toBe("yes")
    })
    expect(screen.getByTestId("count").textContent).toBe("0")

    fireEvent.click(screen.getByRole("button", { name: "Refetch" }))

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).toBe("no")
      expect(screen.getByTestId("count").textContent).toBe("1")
    })
    expect(apiMocks.listBittensorIdentities).toHaveBeenCalledTimes(2)
  })

  it("retains loaded identities during same-account refetch and refetch failure", async () => {
    apiMocks.listBittensorIdentities
      .mockResolvedValueOnce([
        {
          id: "id-keep",
          address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
          publicKey: `0x${"22".repeat(32)}`,
          cryptoType: "sr25519",
          kind: "sign-in",
          createdAt: "2026-11-29T00:00:00Z",
        },
      ])
      .mockRejectedValueOnce(new Error("transient blip"))

    render(() => <Harness />)

    await waitFor(() => {
      expect(screen.getByTestId("count").textContent).toBe("1")
    })

    fireEvent.click(screen.getByRole("button", { name: "Refetch" }))

    await waitFor(() => {
      expect(screen.getByTestId("error").textContent).toBe("yes")
    })
    expect(screen.getByTestId("count").textContent).toBe("1")
  })
})

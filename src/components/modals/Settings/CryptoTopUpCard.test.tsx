import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import type { CryptoDepositStatus } from "@/api/cryptoPayments"
import CryptoTopUpCard from "./CryptoTopUpCard"

const mocks = vi.hoisted(() => ({
  getDeposit: vi.fn(),
  simulate: vi.fn(),
  user: (() => null) as () => User | null,
  native: false,
}))
vi.mock("@/api/cryptoPayments", async (original) => ({
  ...(await original<typeof import("@/api/cryptoPayments")>()),
  getCryptoDeposit: mocks.getDeposit,
  simulateCryptoDeposit: mocks.simulate,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/lib/errors", () => ({
  notifyError: () => ({ message: "Unable to confirm the simulated deposit" }),
}))

function status(netuid = 118): CryptoDepositStatus {
  return {
    enabled: true,
    mode: "preview-fixture",
    address: null,
    quote: {
      taoUsd: 300,
      creditsPerUsd: 1_000_000_000,
      assets: [
        { asset: "tao", netuid: null, symbol: "TAO", unitUsd: 300 },
        { asset: "alpha", netuid, symbol: `SN${netuid}`, unitUsd: 3 },
      ],
      asOf: "2026-10-27T00:00:00Z",
    },
    deposits: [],
  }
}

describe("crypto top-up", () => {
  let client: QueryClient
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.native = false
    mocks.user = () =>
      ({ uid: "account-a", email: "miner@example.com" }) as User
    mocks.getDeposit.mockImplementation(async (_user, netuid) => status(netuid))
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  })
  afterEach(() => client.clear())
  const mount = () =>
    render(() => (
      <QueryClientProvider client={client}>
        <CryptoTopUpCard />
      </QueryClientProvider>
    ))

  it("shows the signed-in account and keeps crediting distinct from staking", async () => {
    const receipt = status()
    receipt.deposits.push({
      id: "receipt-1",
      asset: "tao",
      netuid: null,
      amount: "0.01",
      usdCents: 300,
      credits: 3_000_000_000,
      status: "credited",
      txHash: "fixture:1",
      createdAt: "2026-10-27T00:00:00Z",
      buy: {
        id: "buy-1",
        status: "queued",
        targetNetuid: 118,
        treasuryAddress: null,
        validatorHotkey: null,
      },
    })
    mocks.simulate.mockResolvedValue(receipt)
    mocks.getDeposit.mockResolvedValue(receipt)
    mount()
    expect(await screen.findByText(/miner@example.com/)).toBeVisible()
    expect(screen.getByText(/Do not send funds/)).toBeVisible()
    expect(screen.getByText("Ditto credits added")).toBeVisible()
    expect(screen.getByText("DITTO purchase and staking queued")).toBeVisible()
    expect(
      screen.queryByText("DITTO bought and staked")
    ).not.toBeInTheDocument()
    expect(screen.getByText(/0.01 TAO · \$3.00/)).toBeVisible()
  })

  it("keeps the same idempotency key after an uncertain response", async () => {
    mocks.simulate.mockRejectedValue(new Error("Connection closed"))
    mount()
    const button = await screen.findByRole("button", {
      name: "Simulate finalized deposit",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to confirm"
    )
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(mocks.simulate).toHaveBeenCalledTimes(2))
    expect(mocks.simulate.mock.calls[0][1].idempotencyKey).toBe(
      mocks.simulate.mock.calls[1][1].idempotencyKey
    )
  })

  it("requests the selected alpha subnet and rejects invalid netuids without hiding the form", async () => {
    mount()
    const select = await screen.findByLabelText("Pay with")
    fireEvent.change(select, { target: { value: "alpha" } })
    const input = await screen.findByLabelText("Source subnet number")
    fireEvent.input(input, { target: { value: "22" } })
    await waitFor(() =>
      expect(mocks.getDeposit).toHaveBeenCalledWith(
        expect.anything(),
        22,
        expect.anything()
      )
    )
    fireEvent.input(input, { target: { value: "0" } })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Simulate finalized deposit" })
      ).toBeDisabled()
    )
    expect(screen.getByLabelText("Source subnet number")).toBeVisible()
  })

  it("never places a completed old-account mutation into the new account cache", async () => {
    const [user, setUser] = createSignal<User | null>({
      uid: "account-a",
      email: "a@example.com",
    } as User)
    mocks.user = user
    let complete!: (value: CryptoDepositStatus) => void
    mocks.simulate.mockReturnValue(
      new Promise((resolve) => {
        complete = resolve
      })
    )
    mount()
    const button = await screen.findByRole("button", {
      name: "Simulate finalized deposit",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(mocks.simulate).toHaveBeenCalledTimes(1))
    setUser({ uid: "account-b", email: "b@example.com" } as User)
    complete(status())
    await waitFor(() => expect(screen.getByText(/b@example.com/)).toBeVisible())
    expect(mocks.simulate.mock.calls[0][0].uid).toBe("account-a")
    expect(
      screen.queryByText(/Simulated deposit credited/)
    ).not.toBeInTheDocument()
    expect(
      client.getQueryData(["cryptoDeposit", "account-b", undefined])
    ).toEqual(status())
  })

  it("hides unavailable funding and all native payment entry points", async () => {
    mocks.getDeposit.mockResolvedValue({
      enabled: false,
      mode: "disabled",
      address: null,
      quote: null,
      deposits: [],
    })
    const view = mount()
    await waitFor(() => expect(mocks.getDeposit).toHaveBeenCalled())
    expect(screen.queryByTestId("crypto-top-up")).not.toBeInTheDocument()
    view.unmount()
    mocks.native = true
    mocks.getDeposit.mockClear()
    mount()
    expect(mocks.getDeposit).not.toHaveBeenCalled()
  })
})

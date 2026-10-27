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

function accountStatus(netuid = 118): CryptoDepositStatus {
  const result = status(netuid)
  result.balanceCredits = 3_030_000_000
  result.deposits = [
    {
      id: "account-tao",
      asset: "tao",
      netuid: null,
      amount: "0.01",
      usdCents: 300,
      credits: 3_000_000_000,
      status: "credited",
      txHash: "fixture:tao",
      createdAt: "2026-10-27T00:00:00Z",
      buy: {
        id: "buy-tao",
        status: "simulated",
        targetNetuid: 118,
        treasuryAddress: null,
        validatorHotkey: null,
      },
    },
    {
      id: "account-alpha",
      asset: "alpha",
      netuid: 22,
      amount: "0.01",
      usdCents: 3,
      credits: 30_000_000,
      status: "credited",
      txHash: "fixture:alpha",
      createdAt: "2026-10-27T00:00:00Z",
      buy: {
        id: "buy-alpha",
        status: "simulated",
        targetNetuid: 118,
        treasuryAddress: null,
        validatorHotkey: null,
      },
    },
  ]
  return result
}

// Cache events precede Solid Query's subscriber update; observe the next task.
const settleQueryObserver = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0))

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
  afterEach(() => {
    client.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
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

  it("uses a secure UUID fallback and preserves it when randomUUID is unavailable", async () => {
    vi.stubGlobal("crypto", {
      getRandomValues: globalThis.crypto.getRandomValues.bind(
        globalThis.crypto
      ),
    })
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
    const firstKey = mocks.simulate.mock.calls[0][1].idempotencyKey
    expect(firstKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(mocks.simulate).toHaveBeenCalledTimes(2))
    expect(mocks.simulate.mock.calls[1][1].idempotencyKey).toBe(firstKey)
  })

  it("reports unavailable secure randomness without posting or leaving the form busy", async () => {
    vi.stubGlobal("crypto", {})
    mount()
    const button = await screen.findByRole("button", {
      name: "Simulate finalized deposit",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to confirm"
    )
    expect(mocks.simulate).not.toHaveBeenCalled()
    expect(button).toBeEnabled()
  })

  it("rotates a completed key after removal fails so a reload can create a new same-amount deposit", async () => {
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("Removal unavailable")
    })
    mocks.simulate.mockResolvedValue(accountStatus())
    const firstView = mount()
    const button = await screen.findByRole("button", {
      name: "Simulate finalized deposit",
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await screen.findByText(/Simulated deposit credited/)
    const completedKey = mocks.simulate.mock.calls[0][1].idempotencyKey
    firstView.unmount()
    mount()
    const nextButton = await screen.findByRole("button", {
      name: "Simulate finalized deposit",
    })
    await waitFor(() => expect(nextButton).toBeEnabled())
    fireEvent.click(nextButton)
    await waitFor(() => expect(mocks.simulate).toHaveBeenCalledTimes(2))
    expect(mocks.simulate.mock.calls[1][1].idempotencyKey).not.toBe(
      completedKey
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

  it("keeps account-wide history while a new subnet quote loads without allowing submission", async () => {
    let finishQuote!: (value: CryptoDepositStatus) => void
    mocks.getDeposit.mockImplementation(async (_account, subnet) => {
      if (subnet === undefined) return accountStatus()
      return new Promise<CryptoDepositStatus>((resolve) => {
        finishQuote = resolve
      })
    })
    mount()
    expect(await screen.findByText("Receipt: account-tao")).toBeVisible()
    expect(screen.getByText("Receipt: account-alpha")).toBeVisible()
    fireEvent.change(screen.getByLabelText("Pay with"), {
      target: { value: "alpha" },
    })
    await waitFor(() =>
      expect(mocks.getDeposit).toHaveBeenCalledWith(
        expect.anything(),
        118,
        expect.anything()
      )
    )
    expect(screen.getByText("Receipt: account-tao")).toBeVisible()
    expect(screen.getByText("Receipt: account-alpha")).toBeVisible()
    expect(screen.queryByTestId("crypto-quote")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Simulate finalized deposit" })
    ).toBeDisabled()
    finishQuote(accountStatus())
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Simulate finalized deposit" })
      ).toBeEnabled()
    )
    expect(screen.getByTestId("crypto-quote")).toHaveTextContent("SN118")
    expect(screen.getByText("Receipt: account-tao")).toBeVisible()
  })

  it("keeps a known current quote usable during a delayed background status poll", async () => {
    mocks.getDeposit.mockResolvedValue(accountStatus())
    mount()
    const button = await screen.findByRole("button", {
      name: "Simulate finalized deposit",
    })
    await waitFor(() => expect(button).toBeEnabled())
    let finishPoll!: (value: CryptoDepositStatus) => void
    mocks.getDeposit.mockImplementationOnce(
      () =>
        new Promise<CryptoDepositStatus>((resolve) => {
          finishPoll = resolve
        })
    )
    const poll = client.refetchQueries({
      queryKey: ["cryptoDeposit", "account-a", undefined],
    })
    await waitFor(() =>
      expect(
        client.getQueryState(["cryptoDeposit", "account-a", undefined])
          ?.fetchStatus
      ).toBe("fetching")
    )
    await settleQueryObserver()
    expect(button).toBeEnabled()
    expect(screen.getByTestId("crypto-quote")).toHaveTextContent("TAO")
    finishPoll(accountStatus())
    await poll
  })

  it("does not let a pre-payment poll replace a newer posted receipt and wallet snapshot", async () => {
    const before = status()
    before.balanceCredits = 0
    const after = accountStatus()
    mocks.getDeposit.mockResolvedValue(before)
    mocks.simulate.mockResolvedValue(after)
    mount()
    const button = await screen.findByRole("button", {
      name: "Simulate finalized deposit",
    })
    await waitFor(() => expect(button).toBeEnabled())
    let finishOldPoll!: (value: CryptoDepositStatus) => void
    mocks.getDeposit
      .mockImplementationOnce(
        () =>
          new Promise<CryptoDepositStatus>((resolve) => {
            finishOldPoll = resolve
          })
      )
      .mockResolvedValue(after)
    const poll = client.refetchQueries({
      queryKey: ["cryptoDeposit", "account-a", undefined],
    })
    await waitFor(() =>
      expect(
        client.getQueryState(["cryptoDeposit", "account-a", undefined])
          ?.fetchStatus
      ).toBe("fetching")
    )
    await settleQueryObserver()
    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(await screen.findByText("Receipt: account-tao")).toBeVisible()
    await screen.findByText(/Simulated deposit credited/)
    finishOldPoll(before)
    await poll
    await waitFor(() =>
      expect(
        client.getQueryData<CryptoDepositStatus>([
          "cryptoDeposit",
          "account-a",
          undefined,
        ])?.balanceCredits
      ).toBe(3_030_000_000)
    )
    expect(screen.getByText("Receipt: account-tao")).toBeVisible()
    expect(screen.getByText("Receipt: account-alpha")).toBeVisible()
    expect(mocks.simulate).toHaveBeenCalledTimes(1)
  })

  it("keeps invalid alpha distinct from TAO without fetching or displaying a quote", async () => {
    mocks.getDeposit.mockImplementation(async (_account, subnet) =>
      accountStatus(subnet)
    )
    mount()
    expect(await screen.findByText("Receipt: account-tao")).toBeVisible()
    fireEvent.change(screen.getByLabelText("Pay with"), {
      target: { value: "alpha" },
    })
    await waitFor(() =>
      expect(mocks.getDeposit).toHaveBeenCalledWith(
        expect.anything(),
        118,
        expect.anything()
      )
    )
    const requests = mocks.getDeposit.mock.calls.length
    fireEvent.input(screen.getByLabelText("Source subnet number"), {
      target: { value: "0" },
    })
    await waitFor(() =>
      expect(
        client.getQueryState(["cryptoDeposit", "account-a", "invalid-alpha"])
          ?.fetchStatus
      ).toBe("idle")
    )
    expect(mocks.getDeposit).toHaveBeenCalledTimes(requests)
    expect(screen.queryByTestId("crypto-quote")).not.toBeInTheDocument()
    expect(screen.getByText("Receipt: account-tao")).toBeVisible()
    expect(screen.getByText("Receipt: account-alpha")).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Simulate finalized deposit" })
    ).toBeDisabled()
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

import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChainGammaStatus } from "@/api/chainGamma"
import type { PaymentDeps } from "@/lib/chainGamma/payment"

const api = vi.hoisted(() => ({
  fetchChainGammaStatus: vi.fn(),
  refreshChainGamma: vi.fn(),
  unlinkChainGammaKey: vi.fn(),
}))
vi.mock("@/api/chainGamma", () => api)
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
const notices = vi.hoisted(() => ({ notifyError: vi.fn(), success: vi.fn() }))
vi.mock("@/lib/errors", () => ({ notifyError: notices.notifyError }))
vi.mock("@/lib/toast", () => ({ toast: { success: notices.success } }))

const { PayWithTaoCard } = await import("./PayWithTaoCard")

// Public Substrate dev addresses (//Alice, //Bob, //Charlie).
const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const BOB = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
const SERVICE = "5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y"

function status(overrides: Partial<ChainGammaStatus> = {}): ChainGammaStatus {
  return {
    netuid: 118,
    genesisHash:
      "0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03",
    rpcUrl: "wss://entrypoint-finney.opentensor.ai:443",
    serviceHotkey: SERVICE,
    chainAvailable: true,
    servicePublished: true,
    gammaEnabled: true,
    tokensPerDollar: 1_000_000_000,
    creditedGamma: "12.5",
    creditedUnits: "12500000000",
    lastScanBlock: 1,
    keys: [],
    ...overrides,
  }
}

const pendingKey = {
  id: "k1",
  address: ALICE,
  cryptoType: "ed25519" as const,
  createdAt: "2026-11-29T10:00:00Z",
  creditedGamma: "0",
  creditedUnits: "0",
  uncreditedGamma: "0",
  uncreditedUnits: "0",
  deposit: {
    coldkey: BOB,
    balanceGamma: "0.3",
    balanceUnits: "300000000",
    spendableGamma: "0.3",
    spendableUnits: "300000000",
  },
}

const localKey = {
  uid: "user-1",
  address: ALICE,
  publicKey: "0x00",
  cryptoType: "ed25519" as const,
  createdAt: "",
  sign: async () => `0x${"ab".repeat(64)}`,
  seed: () => new Uint8Array(32),
}

function fakeDeps(options: { refreshed?: ChainGammaStatus } = {}) {
  const chain = {
    quote: vi.fn(async (rao: bigint) => rao * 2n),
    deposit: vi.fn(async () => ({
      balance: 300_000_000n,
      spendable: 300_000_000n,
    })),
    mint: vi.fn(async (_input: unknown, onSubmitted?: () => void) => {
      onSubmitted?.()
      return { blockHash: "0x1" }
    }),
    spend: vi.fn(async () => ({ blockHash: "0x2" })),
    disconnect: vi.fn(async () => undefined),
  }
  const deps: PaymentDeps = {
    loadOrCreateKey: vi.fn(async () => localKey),
    loadKey: vi.fn(async () => localKey),
    linkKey: vi.fn(async () => undefined),
    connect: vi.fn(async () => chain),
    transactionSigner: vi.fn(async () => ({ signPayload: vi.fn() })),
    refresh: vi.fn(async () => options.refreshed ?? status()),
  }
  return { chain, deps }
}

function renderCard(props: Parameters<typeof PayWithTaoCard>[0]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <PayWithTaoCard {...props} />
    </QueryClientProvider>
  ))
  return client
}

beforeEach(() => {
  api.fetchChainGammaStatus.mockReset()
  notices.notifyError.mockReset()
  notices.success.mockReset()
})

describe("PayWithTaoCard", () => {
  it("renders nothing when the feature is off (404)", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(null)
    const { deps } = fakeDeps()
    const client = renderCard({ deps, desktop: false })
    // The 404 answer (null) has settled into the query.
    await waitFor(() =>
      expect(client.getQueryState(["chainGammaStatus", "user-1"])?.status).toBe(
        "success"
      )
    )
    expect(client.getQueryData(["chainGammaStatus", "user-1"])).toBeNull()
    expect(screen.queryByText("Pay with TAO")).toBeNull()
    expect(screen.queryByTestId("pay-with-tao")).toBeNull()
  })

  it("is disabled with one line while the service is not published", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(
      status({ servicePublished: false })
    )
    const { deps } = fakeDeps()
    renderCard({ deps, desktop: false })
    expect(
      await screen.findByText("Payments with TAO open soon.")
    ).toBeInTheDocument()
    expect(screen.getByText(/\$12\.50/)).toBeInTheDocument()
    expect(screen.getByLabelText("Amount in TAO")).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Connect wallet" })
    ).toBeDisabled()
  })

  it("quotes, connects the wallet, pays, spends and shows the credit", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps({
      refreshed: status({ creditedUnits: "13500000000" }),
    })
    const connectWallets = vi.fn(async () => [
      {
        address: BOB,
        name: "Bob",
        source: "talisman",
        cryptoType: "sr25519" as const,
      },
    ])
    renderCard({ deps, connectWallets, desktop: false })
    const input = await screen.findByLabelText("Amount in TAO")
    fireEvent.input(input, { target: { value: "0.5" } })
    // The fake quote doubles the rao: 0.5 TAO → $1.00.
    expect(await screen.findByTestId("pay-with-tao-quote")).toHaveTextContent(
      "$1.00"
    )
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }))
    const pay = await screen.findByRole("button", { name: "Pay" })
    fireEvent.click(pay)
    expect(await screen.findByText("Credit added.")).toBeInTheDocument()
    expect(chain.mint).toHaveBeenCalledWith(
      expect.objectContaining({
        coldkey: BOB,
        hotkey: ALICE,
        amountRao: 500_000_000n,
        minAmountOut: 950_000_000n,
      }),
      expect.any(Function)
    )
    expect(chain.spend).toHaveBeenCalledWith(
      expect.objectContaining({ units: 300_000_000n, service: SERVICE })
    )
    expect(deps.refresh).toHaveBeenCalled()
    expect(notices.success).toHaveBeenCalled()
    expect(notices.notifyError).not.toHaveBeenCalled()
  })

  it("offers Finish for a deposit a closed tab left behind", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status({ keys: [pendingKey] }))
    const { chain, deps } = fakeDeps()
    renderCard({ deps, desktop: false })
    const waiting = await screen.findByTestId("pay-with-tao-pending")
    expect(waiting).toHaveTextContent("$0.30")
    fireEvent.click(screen.getByRole("button", { name: "Finish" }))
    expect(await screen.findByText("Credit added.")).toBeInTheDocument()
    expect(chain.mint).not.toHaveBeenCalled()
    expect(chain.spend).toHaveBeenCalledWith(
      expect.objectContaining({ units: 300_000_000n })
    )
    expect(deps.refresh).toHaveBeenCalled()
  })

  it("shows the btcli path with the real service hotkey on desktop", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status({ keys: [pendingKey] }))
    const { deps } = fakeDeps()
    renderCard({ deps, desktop: true })
    const spend = await screen.findByTestId("pay-with-tao-btcli-spend")
    expect(spend).toHaveTextContent(
      `btcli gamma spend --netuid 118 --service-hotkey ${SERVICE} --amount-gamma 0.3 -H ditto_pay`
    )
    // No wallet extension in the desktop app.
    expect(screen.queryByRole("button", { name: "Connect wallet" })).toBeNull()
  })
})

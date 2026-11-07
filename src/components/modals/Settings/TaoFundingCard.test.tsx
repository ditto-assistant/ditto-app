import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import TaoFundingCard from "./TaoFundingCard"
import {
  payer,
  paymentIntent,
  paymentStatus,
} from "@/lib/bittensorPaymentWallet.testdata"
import { PaymentWalletError } from "@/lib/bittensorPaymentWallet"
const mocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
  create: vi.fn(),
  record: vi.fn(),
  connect: vi.fn(),
  approve: vi.fn(),
  holdings: vi.fn(),
  user: (() => null) as () => User | null,
  native: false,
  preview: false,
}))
vi.mock("@/lib/previewEnvironment", () => ({
  previewServiceURL: () => (mocks.preview ? window.location.origin : null),
}))
vi.mock("@/api/liveCryptoPayments", async (original) => ({
  ...(await original<typeof import("@/api/liveCryptoPayments")>()),
  getLiveCryptoStatus: mocks.getStatus,
  createLiveCryptoIntent: mocks.create,
  recordCryptoTransaction: mocks.record,
}))
vi.mock("@/lib/bittensorPaymentWallet", async (original) => ({
  ...(await original<typeof import("@/lib/bittensorPaymentWallet")>()),
  connectPaymentWallet: mocks.connect,
  approveWalletPayment: mocks.approve,
}))
vi.mock("@/lib/bittensorAlphaHoldings", () => ({
  discoverAlphaHoldings: mocks.holdings,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/lib/errors", () => ({
  notifyError: () => ({
    message: "Payment unavailable. Refresh before trying again.",
  }),
}))
describe("TAO payment entry", () => {
  let client: QueryClient
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    mocks.native = false
    mocks.preview = false
    mocks.user = () =>
      ({ uid: "ordinary-user", email: "miner@example.com" }) as User
    mocks.getStatus.mockResolvedValue(paymentStatus())
    mocks.connect.mockResolvedValue([
      { address: payer, name: "Miner", source: "test" },
    ])
    mocks.holdings.mockResolvedValue([])
    mocks.record.mockResolvedValue({ accepted: true })
    mocks.approve.mockResolvedValue("0xsubmitted")
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  })
  afterEach(() => {
    client.clear()
    vi.restoreAllMocks()
  })
  const mount = () =>
    render(() => (
      <QueryClientProvider client={client}>
        <TaoFundingCard />
      </QueryClientProvider>
    ))
  const connect = async () => {
    const button = await screen.findByRole("button", { name: "Connect wallet" })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await screen.findByLabelText("Paying account")
  }
  it("is discoverable for personal accounts when live payments are unavailable", async () => {
    mocks.getStatus.mockResolvedValue({
      mode: "unavailable",
      enabled: false,
      intents: [],
      methods: [],
    })
    mount()
    expect(await screen.findByText("Pay with TAO or alpha")).toBeVisible()
    expect(
      await screen.findByText(/not available for this account/)
    ).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Connect wallet" })
    ).toBeDisabled()
    expect(mocks.connect).not.toHaveBeenCalled()
  })
  it("discovers wallet accounts in a preview with live payments disabled", async () => {
    mocks.preview = true
    mocks.getStatus.mockResolvedValue({
      mode: "unavailable",
      enabled: false,
      intents: [],
      methods: [],
    })
    mount()
    await connect()
    expect(screen.getByLabelText("Paying account")).toHaveTextContent("Miner")
    expect(
      screen.getByRole("button", { name: "Get payment quote" })
    ).toBeDisabled()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.approve).not.toHaveBeenCalled()
  })
  it("uses dollar presets and accepts custom amounts above 1000", async () => {
    mount()
    await connect()
    fireEvent.click(screen.getByRole("button", { name: "$1,000.00" }))
    await waitFor(() =>
      expect(screen.getByLabelText("Credits to add (USD)")).toHaveValue("1000")
    )
    const amount = screen.getByLabelText("Credits to add (USD)")
    const quote = screen.getByRole("button", { name: "Get payment quote" })
    fireEvent.input(amount, { target: { value: "" } })
    await waitFor(() => expect(quote).toBeDisabled())
    fireEvent.input(amount, { target: { value: "2500" } })
    await waitFor(() => expect(quote).toBeEnabled())
    mocks.create.mockResolvedValue({ id: "waiting" })
    fireEvent.click(quote)
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce())
    expect(mocks.create.mock.calls[0][1]).toMatchObject({
      usdCents: 250000,
      asset: "tao",
      method: "wallet",
      senderAddress: payer,
    })
    expect(mocks.create.mock.calls[0][1]).not.toHaveProperty("amount")
  })
  it("discovers alpha only after selection and quotes the held subnet and validator", async () => {
    mocks.holdings.mockResolvedValue([
      {
        id: `28:${payer}`,
        netuid: 28,
        hotkey: payer,
        availableRao: "12000000000",
        subnetName: "GM",
      },
    ])
    mount()
    await connect()
    expect(mocks.holdings).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Subnet alpha" }))
    const selection = await screen.findByLabelText("Alpha to pay with")
    expect(selection).toHaveTextContent("GM · SN28 · Validator")
    expect(
      screen.getByRole("button", { name: "Get payment quote" })
    ).toBeDisabled()
    fireEvent.change(selection, { target: { value: `28:${payer}` } })
    expect(
      screen.queryByLabelText("Source subnet number")
    ).not.toBeInTheDocument()
    expect(
      screen.queryByLabelText("Staking validator hotkey")
    ).not.toBeInTheDocument()
    mocks.create.mockResolvedValue({ id: "waiting" })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Get payment quote" })
      ).toBeEnabled()
    )
    fireEvent.click(screen.getByRole("button", { name: "Get payment quote" }))
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce())
    expect(mocks.create.mock.calls[0][1]).toMatchObject({
      asset: "alpha",
      netuid: 28,
      sourceHotkey: payer,
      senderAddress: payer,
    })
  })
  it("discards stale holdings after changing account and blocks unverifiable balances", async () => {
    let finish: (value: unknown[]) => void = () => {}
    mocks.holdings
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )
      .mockRejectedValueOnce(new Error("offline"))
    mocks.connect.mockResolvedValue([
      { address: payer, name: "First", source: "test" },
      { address: "other", name: "Second", source: "test" },
    ])
    mount()
    await connect()
    fireEvent.click(screen.getByRole("button", { name: "Subnet alpha" }))
    await waitFor(() => expect(mocks.holdings).toHaveBeenCalledWith(payer))
    fireEvent.change(screen.getByLabelText("Paying account"), {
      target: { value: "other" },
    })
    finish([
      {
        id: `28:${payer}`,
        netuid: 28,
        hotkey: payer,
        availableRao: "100",
        subnetName: "GM",
      },
    ])
    expect(
      await screen.findByText(/Could not verify your alpha balances/)
    ).toBeVisible()
    expect(screen.queryByLabelText("Alpha to pay with")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Get payment quote" })
    ).toBeDisabled()
    expect(mocks.approve).not.toHaveBeenCalled()
  })
  it("preserves request identity after an uncertain response", async () => {
    mocks.create.mockRejectedValue(new Error("connection lost"))
    mount()
    await connect()
    const button = screen.getByRole("button", { name: "Get payment quote" })
    fireEvent.click(button)
    await screen.findByRole("alert")
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2))
    expect(mocks.create.mock.calls[0][1].idempotencyKey).toBe(
      mocks.create.mock.calls[1][1].idempotencyKey
    )
  })
  it("handles wallet rejection and disconnect without requesting funds", async () => {
    mocks.connect.mockRejectedValue(new PaymentWalletError("rejected"))
    mount()
    const button = await screen.findByRole("button", { name: "Connect wallet" })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "did not approve"
    )
    expect(mocks.approve).not.toHaveBeenCalled()
    mocks.connect.mockResolvedValue([
      { address: payer, name: "Miner", source: "test" },
    ])
    await connect()
    fireEvent.click(screen.getByRole("button", { name: "Disconnect wallet" }))
    await waitFor(() =>
      expect(screen.queryByLabelText("Paying account")).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole("button", { name: "Get payment quote" })
    ).toBeDisabled()
  })
  it("does not expose a receiving address before provisioning", async () => {
    mount()
    const method = await screen.findByLabelText("Wallet type")
    fireEvent.change(method, { target: { value: "deposit" } })
    expect(
      screen.queryByLabelText("Your Bittensor deposit address")
    ).not.toBeInTheDocument()
    expect(mocks.record).not.toHaveBeenCalled()
  })
  it("resumes an operator-created exact native payment without requesting a new quote", async () => {
    const intent = paymentIntent()
    intent.amount = "0.02"
    intent.usdCents = 400
    intent.prepared!.quote.usdCents = 400
    intent.prepared!.quote.taoRao = "20000000"
    ;(
      intent.prepared!.walletCall!.args.calls as { args: { value: string } }[]
    )[0]!.args.value = "20000000"
    const status = paymentStatus()
    status.intents = [intent]
    mocks.getStatus.mockResolvedValue(status)
    mount()
    await connect()
    fireEvent.click(
      await screen.findByRole("button", { name: "Review payment" })
    )
    expect(await screen.findByTestId("live-payment-quote")).toHaveTextContent(
      "0.02 TAO"
    )
    expect(screen.getByTestId("live-payment-quote")).toHaveTextContent(
      "Maximum wallet network fee"
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Approve payment in wallet" })
    )
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledOnce())
    expect(mocks.approve.mock.calls[0][0]).toMatchObject({
      id: intent.id,
      amount: "0.02",
    })
    expect(mocks.create).not.toHaveBeenCalled()
  })
  it("separates credit confirmation from treasury staking", async () => {
    const status = paymentStatus()
    status.intents = [{ ...paymentIntent(), status: "payment_finalized" }]
    mocks.getStatus.mockResolvedValue(status)
    mount()
    expect(
      await screen.findByText(/credits added · staking pending/)
    ).toBeVisible()
    expect(
      screen.queryByText("Credits added · DITTO staked to the Ditto validator")
    ).not.toBeInTheDocument()
  })
  it("does not sign or show an expired quote as payable", async () => {
    const intent = paymentIntent()
    intent.prepared!.quote.expiresAt = new Date(Date.now() - 1000).toISOString()
    let loaded = false
    mocks.getStatus.mockImplementation(async () => ({
      ...paymentStatus(),
      intents: loaded ? [intent] : [],
    }))
    mocks.create.mockImplementation(async () => {
      loaded = true
      return { id: intent.id }
    })
    mount()
    await connect()
    fireEvent.click(screen.getByRole("button", { name: "Get payment quote" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("expired")
    expect(
      await screen.findByRole("button", { name: "Approve payment in wallet" })
    ).toBeDisabled()
    expect(mocks.approve).not.toHaveBeenCalled()
  })
  it("never re-signs an intent whose transaction identity is already recorded", async () => {
    const intent = { ...paymentIntent(), transactionHash: "0xalready" }
    let loaded = false
    mocks.getStatus.mockImplementation(async () => ({
      ...paymentStatus(),
      intents: loaded ? [intent] : [],
    }))
    mocks.create.mockImplementation(async () => {
      loaded = true
      return { id: intent.id }
    })
    mount()
    await connect()
    fireEvent.click(screen.getByRole("button", { name: "Get payment quote" }))
    expect(await screen.findByText(/Payment approval recorded/)).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Approve payment in wallet" })
    ).not.toBeInTheDocument()
    expect(mocks.approve).not.toHaveBeenCalled()
  })
  it("drops wallet and prepared identity on Ditto account switch", async () => {
    const [user, setUser] = createSignal<User | null>({
      uid: "first",
      email: "first@example.com",
    } as User)
    mocks.user = user
    mount()
    await connect()
    setUser({ uid: "second", email: "second@example.com" } as User)
    await waitFor(() =>
      expect(screen.queryByLabelText("Paying account")).not.toBeInTheDocument()
    )
    expect(screen.getByText(/second@example.com/)).toBeVisible()
    expect(mocks.approve).not.toHaveBeenCalled()
  })
  it("does not surface crypto payments in native billing", () => {
    mocks.native = true
    const view = mount()
    expect(view.container).toBeEmptyDOMElement()
    expect(mocks.getStatus).not.toHaveBeenCalled()
  })
  it("does not request another signature after an ambiguous hint write, including remount", async () => {
    const payment = paymentIntent()
    let loaded = false
    mocks.getStatus.mockImplementation(async () => ({
      ...paymentStatus(),
      intents: loaded ? [payment] : [],
    }))
    mocks.create.mockImplementation(async () => {
      loaded = true
      return { id: payment.id }
    })
    mocks.record.mockRejectedValue(new Error("connection lost after write"))
    mocks.approve.mockImplementation(
      async (_payment, _status, _wallet, _current, beforeBroadcast) => {
        await beforeBroadcast("0x" + "a".repeat(64))
      }
    )
    const view = mount()
    await connect()
    fireEvent.click(screen.getByRole("button", { name: "Get payment quote" }))
    fireEvent.click(
      await screen.findByRole("button", { name: "Approve payment in wallet" })
    )
    expect(await screen.findByText(/Payment approval recorded/)).toBeVisible()
    await screen.findByRole("alert")
    expect(
      screen.queryByRole("button", { name: "Approve payment in wallet" })
    ).not.toBeInTheDocument()
    view.unmount()
    mount()
    await connect()
    fireEvent.click(screen.getByRole("button", { name: "Get payment quote" }))
    expect(await screen.findByText(/Payment approval recorded/)).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Approve payment in wallet" })
    ).not.toBeInTheDocument()
    expect(mocks.approve).toHaveBeenCalledOnce()
  })
})

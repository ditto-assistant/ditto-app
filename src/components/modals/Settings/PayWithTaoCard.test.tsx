import { flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChainGammaStatus } from "@/api/chainGamma"
import type { PaymentDeps } from "@/lib/chainGamma/payment"

const api = vi.hoisted(() => ({
  fetchChainGammaStatus: vi.fn(),
  refreshChainGamma: vi.fn(),
  unlinkChainGammaKey: vi.fn(),
  fetchChainGammaQuote: vi.fn(),
  fetchChainGammaStakeQuote: vi.fn(),
  isNetworkFailure: (error: unknown) => error instanceof TypeError,
}))
vi.mock("@/api/chainGamma", () => api)
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
const notices = vi.hoisted(() => ({
  notifyError: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/lib/errors", () => ({ notifyError: notices.notifyError }))
vi.mock("@/lib/toast", () => ({
  toast: { success: notices.success, error: notices.error },
}))
const linking = vi.hoisted(() => ({
  createBittensorChallenge: vi.fn(),
  finishPastedSignatureLink: vi.fn(),
}))
vi.mock("@/api/bittensorAuth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/bittensorAuth")>()),
  createBittensorChallenge: linking.createBittensorChallenge,
}))
vi.mock("@/lib/bittensorSignIn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/bittensorSignIn")>()),
  finishPastedSignatureLink: linking.finishPastedSignatureLink,
}))

const { PayWithTaoCard } = await import("./PayWithTaoCard")

// Public Substrate dev addresses (//Alice, //Bob, //Charlie).
const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const BOB = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
const SERVICE = "5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y"
// //Dave stands in for a validator hotkey holding the user's $DITTO.
const VALIDATOR = "5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy"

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

function fakeDeps(
  options: {
    refreshed?: ChainGammaStatus
    refresh?: PaymentDeps["refresh"]
    backendQuote?: PaymentDeps["backendQuote"]
    positions?: { hotkey: string; alphaUnits: bigint }[]
    depositAfterMint?: bigint
    sleep?: PaymentDeps["sleep"]
    now?: PaymentDeps["now"]
    creditWaitMs?: number
    creditPollDelaysMs?: readonly number[]
    backgroundPollMs?: number
  } = {}
) {
  let spentTotal = 0n
  const chain = {
    quote: vi.fn(async (rao: bigint) => rao * 2n),
    deposit: vi.fn(async () => {
      const units = options.depositAfterMint ?? 300_000_000n
      return {
        balance: units,
        spendable: units,
      }
    }),
    mint: vi.fn(async (_input: unknown, onSubmitted?: () => void) => {
      onSubmitted?.()
      return { blockHash: "0x1" }
    }),
    spend: vi.fn(async (input: { units: bigint }) => {
      spentTotal += input.units
      return { blockHash: "0x2" }
    }),
    quoteWithStake: vi.fn(async (alpha: bigint) => alpha),
    mintFee: async () => 663046n,
    balances: vi.fn(
      async () =>
        new Map([
          [ALICE, 164223947n],
          [BOB, 34954296100n],
        ])
    ),
    stakePositions: vi.fn(
      async (
        _coldkey: string,
        _exclude: readonly string[]
      ): Promise<{ hotkey: string; alphaUnits: bigint }[]> =>
        options.positions ?? []
    ),
    mintWithStake: vi.fn(async (_input: unknown, onSubmitted?: () => void) => {
      onSubmitted?.()
      return { blockHash: "0x3" }
    }),
    disconnect: vi.fn(async () => undefined),
  }
  const deps: PaymentDeps = {
    loadOrCreateKey: vi.fn(async () => localKey),
    loadKey: vi.fn(async () => localKey),
    linkKey: vi.fn(async () => undefined),
    connect: vi.fn(async () => chain),
    transactionSigner: vi.fn(async () => ({ signPayload: vi.fn() })),
    refresh: vi.fn(
      options.refresh ??
        (async () => {
          if (spentTotal === 0n) return status()
          return (
            options.refreshed ??
            status({
              creditedUnits: (12_500_000_000n + spentTotal).toString(),
            })
          )
        })
    ),
    backendQuote: vi.fn(
      options.backendQuote ??
        (async (rao: bigint) => ({
          gammaUnits: rao * 2n,
          minGammaUnits: (rao * 2n * 95n) / 100n,
        }))
    ),
    // $DITTO quotes at a quarter of its alpha amount, 95% minimum.
    backendStakeQuote: vi.fn(async (alpha: bigint) => ({
      gammaUnits: alpha / 4n,
      minGammaUnits: ((alpha / 4n) * 95n) / 100n,
    })),
    sleep: options.sleep ?? vi.fn(async () => undefined),
    now: options.now,
    creditWaitMs: options.creditWaitMs,
    creditPollDelaysMs: options.creditPollDelaysMs,
    backgroundPollMs: options.backgroundPollMs,
  }
  return { chain, deps }
}

function renderCard(props: Parameters<typeof PayWithTaoCard>[0]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(() => (
    <QueryClientProvider client={client}>
      <PayWithTaoCard {...props} />
    </QueryClientProvider>
  ))
  return Object.assign(client, { unmount: view.unmount })
}

beforeEach(() => {
  sessionStorage.clear()
  api.fetchChainGammaStatus.mockReset()
  api.unlinkChainGammaKey.mockReset().mockResolvedValue(undefined)
  notices.notifyError.mockReset()
  notices.success.mockReset()
  notices.error.mockReset()
})

describe("PayWithTaoCard", () => {
  it("starts a quoted USD payment in one click only for a single detected account", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps({ depositAfterMint: 25000000000n })
    const connectWallets = vi.fn(async () => [
      {
        address: BOB,
        name: "Main",
        source: "talisman",
        cryptoType: "sr25519" as const,
      },
    ])
    vi.stubGlobal("injectedWeb3", { talisman: { enable: vi.fn() } })
    try {
      renderCard({
        deps,
        desktop: false,
        collapsible: true,
        usd: 25,
        connectWallets,
      })
      const button = await screen.findByRole(
        "button",
        { name: /Pay with TAO.*12.5/ },
        { timeout: 3500 }
      )
      expect(connectWallets).not.toHaveBeenCalled()
      fireEvent.click(button)
      await waitFor(() => expect(chain.mint).toHaveBeenCalledTimes(1))
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it("explains when a quote changes while waiting for the payment lock", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps()
    let acquired!: (lock: object) => Promise<void>
    const request = vi.fn(
      (_key: string, _options: object, callback: typeof acquired) => {
        acquired = callback
      }
    )
    vi.stubGlobal("navigator", { locks: { request } })
    vi.stubGlobal("injectedWeb3", { talisman: { enable: vi.fn() } })
    try {
      renderCard({
        deps,
        desktop: false,
        collapsible: true,
        usd: 25,
        connectWallets: async () => [
          {
            address: BOB,
            name: "Main",
            source: "talisman",
            cryptoType: "sr25519" as const,
          },
        ],
      })
      fireEvent.click(
        await screen.findByRole(
          "button",
          { name: /Pay with TAO.*12.5/ },
          { timeout: 3500 }
        )
      )
      await waitFor(() => expect(request).toHaveBeenCalled())
      fireEvent.click(screen.getByRole("button", { name: "Enter TAO" }))
      flush()
      await acquired({})
      expect(notices.error).toHaveBeenCalledWith(
        expect.stringContaining("Payment details changed")
      )
      expect(chain.mint).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it("waits for funds before starting a single-account payment", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps()
    let release!: (value: Map<string, bigint>) => void
    const delayed = new Promise<Map<string, bigint>>((resolve) => {
      release = resolve
    })
    chain.balances.mockReturnValue(delayed)
    vi.stubGlobal("injectedWeb3", { talisman: { enable: vi.fn() } })
    try {
      renderCard({
        deps,
        desktop: false,
        collapsible: true,
        usd: 25,
        connectWallets: async () => [
          {
            address: ALICE,
            name: "Low",
            source: "talisman",
            cryptoType: "sr25519" as const,
          },
        ],
      })
      fireEvent.click(
        await screen.findByRole(
          "button",
          { name: /Pay with TAO.*12.5/ },
          { timeout: 3500 }
        )
      )
      await waitFor(() => expect(chain.balances).toHaveBeenCalled())
      expect(chain.mint).not.toHaveBeenCalled()
      release(new Map([[ALICE, 12500000000n]]))
      expect(await screen.findByText(/Insufficient TAO/)).toBeInTheDocument()
      expect(chain.mint).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it("waits for a wallet choice when several accounts are available", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps()
    vi.stubGlobal("injectedWeb3", { talisman: { enable: vi.fn() } })
    try {
      renderCard({
        deps,
        desktop: false,
        collapsible: true,
        usd: 25,
        connectWallets: async () =>
          [ALICE, BOB].map((address) => ({
            address,
            name: address,
            source: "talisman",
            cryptoType: "sr25519" as const,
          })),
      })
      fireEvent.click(
        await screen.findByRole(
          "button",
          { name: /Pay with TAO.*12.5/ },
          { timeout: 3500 }
        )
      )
      expect(
        await screen.findByRole("button", { name: "Pay 12.5 TAO" })
      ).toBeDisabled()
      expect(chain.mint).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it("offers status instead of another payment after a submitted mint reload", async () => {
    const key = "ditto:tao-pending:user-1"
    localStorage.setItem(key, "0x" + "a".repeat(64))
    try {
      api.fetchChainGammaStatus.mockResolvedValue(status())
      const { deps, chain } = fakeDeps()
      renderCard({ deps, desktop: false, onContinue: vi.fn() })
      expect(
        await screen.findByRole("button", { name: "Check status" })
      ).toBeEnabled()
      expect(
        screen.getByRole("link", { name: /View transaction/ })
      ).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Connect wallet" })
      ).toBeNull()
      expect(chain.mint).not.toHaveBeenCalled()
    } finally {
      localStorage.removeItem(key)
    }
  })
  it("resizes the input when an exact quote has price impact", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { deps } = fakeDeps({
      backendQuote: async (rao) => {
        const gammaUnits = rao === 10000000n ? rao * 2n : rao
        return { gammaUnits, minGammaUnits: (gammaUnits * 95n) / 100n }
      },
    })
    renderCard({ deps, desktop: false, onContinue: vi.fn() })
    await screen.findByTestId("pay-with-tao-quote", {}, { timeout: 3500 })
    expect(deps.backendQuote).toHaveBeenCalledWith(5000000000n)
    expect(screen.getByTestId("pay-with-tao-quote")).toHaveTextContent(
      "About $5.00"
    )
  })
  it("quotes the selected USD amount and returns only on explicit continue", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps({ depositAfterMint: 10000000000n })
    const onContinue = vi.fn()
    renderCard({
      deps,
      desktop: false,
      onContinue,
      connectWallets: async () => [
        {
          address: BOB,
          name: "Main",
          source: "talisman",
          cryptoType: "sr25519" as const,
        },
      ],
    })
    fireEvent.click(await screen.findByRole("button", { name: "$10" }))
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }))
    const pay = await screen.findByRole(
      "button",
      { name: "Pay 5 TAO" },
      { timeout: 3000 }
    )
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 3000 })
    fireEvent.click(pay)
    const resume = await screen.findByRole("button", {
      name: "Continue chatting",
    })
    expect(chain.mint).toHaveBeenCalledTimes(1)
    expect(onContinue).not.toHaveBeenCalled()
    fireEvent.click(resume)
    expect(onContinue).toHaveBeenCalledTimes(1)
    expect(chain.mint).toHaveBeenCalledTimes(1)
  })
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

  it("requires a choice, blocks insufficient TAO and signs with the selected wallet", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps({
      refreshed: status({ creditedUnits: "13500000000" }),
    })
    const connectWallets = async () =>
      [ALICE, BOB].map((address, i) => ({
        address,
        name: i ? "Miner Fees" : "Personal",
        source: "talisman",
        cryptoType: "sr25519" as const,
      }))
    renderCard({ deps, connectWallets, desktop: false })
    fireEvent.input(await screen.findByLabelText("Amount in TAO"), {
      target: { value: "0.2" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }))
    const pay = await screen.findByRole("button", { name: "Pay" })
    expect(pay).toBeDisabled()
    const low = await screen.findByRole("radio", {
      name: /Personal.*0.164223947 TAO/,
    })
    fireEvent.click(low)
    expect(await screen.findByText(/Insufficient TAO/)).toBeInTheDocument()
    expect(pay).toBeDisabled()
    expect(chain.mint).not.toHaveBeenCalled()
    const amount = screen.getByLabelText("Amount in TAO")
    fireEvent.input(amount, { target: { value: "0.163560901" } })
    await waitFor(() => expect(pay).toBeEnabled())
    fireEvent.input(amount, { target: { value: "0.163560902" } })
    await waitFor(() => expect(pay).toBeDisabled())
    fireEvent.input(amount, { target: { value: "0.2" } })
    fireEvent.click(
      screen.getByRole("radio", { name: /Miner Fees.*34.9542961 TAO/ })
    )
    await waitFor(() => expect(pay).toBeEnabled())
    fireEvent.click(pay)
    await waitFor(() =>
      expect(chain.mint).toHaveBeenCalledWith(
        expect.objectContaining({ coldkey: BOB, amountRao: 200000000n }),
        expect.any(Function)
      )
    )
  })

  it("keeps the card pending while the spend overlaps mint confirmation", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps({
      depositAfterMint: 1000000000n,
      refreshed: status({ creditedUnits: "13500000000" }),
    })
    const mint = Promise.withResolvers<{ blockHash: string }>()
    chain.mint.mockImplementation(async (input, submitted) => {
      submitted?.()
      ;(input as { onIncluded?: (hash: string) => void }).onIncluded?.("0x1")
      return mint.promise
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
    await waitFor(() => expect(chain.spend).toHaveBeenCalledOnce())
    expect(screen.queryByText("Credit added.")).toBeNull()
    expect(notices.success).not.toHaveBeenCalled()
    mint.resolve({ blockHash: "0x1" })
    expect(await screen.findByText("Credit added.")).toBeInTheDocument()
    expect(chain.spend).toHaveBeenCalledOnce()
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

  it("uses $DITTO staked on a validator: pick, Max, quote, pay", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps({
      positions: [{ hotkey: VALIDATOR, alphaUnits: 8_000_000_000n }],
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
    fireEvent.click(
      await screen.findByRole("button", { name: "Connect wallet" })
    )
    const stakeChoice = await screen.findByRole("radio", {
      name: "Use my $DITTO",
    })
    // Native radios in one named group: the browser provides one tab stop
    // and arrow-key selection.
    const taoChoice = screen.getByRole("radio", { name: "Buy with TAO" })
    expect(stakeChoice.tagName).toBe("INPUT")
    expect(taoChoice).toHaveAttribute("name", stakeChoice.getAttribute("name"))
    expect(taoChoice).toBeChecked()
    fireEvent.click(stakeChoice)
    await waitFor(() => expect(stakeChoice).toBeChecked())
    expect(taoChoice).not.toBeChecked()
    // Payment keys are excluded from the stake read (the local key here).
    expect(chain.stakePositions).toHaveBeenCalledWith(
      BOB,
      expect.arrayContaining([ALICE])
    )
    expect(await screen.findByLabelText("Amount in $DITTO")).toBeInTheDocument()
    fireEvent.click(await screen.findByRole("button", { name: "Max" }))
    await waitFor(() =>
      expect(screen.getByLabelText("Amount in $DITTO")).toHaveValue("8")
    )
    // 8 $DITTO quotes as $2.00 (a quarter).
    expect(await screen.findByTestId("pay-with-tao-quote")).toHaveTextContent(
      "$2.00"
    )
    expect(deps.backendStakeQuote).toHaveBeenCalledWith(8_000_000_000n)
    expect(
      screen.getByTestId("pay-with-tao-btcli-mint-stake")
    ).toHaveTextContent(`--origin-hotkey '${VALIDATOR}' --amount-alpha 8`)
    const pay = screen.getByRole("button", { name: "Pay" })
    await waitFor(() => expect(pay).not.toBeDisabled())
    fireEvent.click(pay)
    expect(await screen.findByText("Credit added.")).toBeInTheDocument()
    expect(chain.mintWithStake).toHaveBeenCalledWith(
      expect.objectContaining({
        coldkey: BOB,
        hotkey: ALICE,
        originHotkey: VALIDATOR,
        amountAlpha: 8_000_000_000n,
        minAmountOut: 1_900_000_000n,
      }),
      expect.any(Function)
    )
    expect(chain.mint).not.toHaveBeenCalled()
    expect(chain.spend).toHaveBeenCalled()
  })

  it("refuses more $DITTO than the validator holds", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { deps } = fakeDeps({
      positions: [{ hotkey: VALIDATOR, alphaUnits: 1_000_000_000n }],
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
    fireEvent.click(
      await screen.findByRole("button", { name: "Connect wallet" })
    )
    fireEvent.click(await screen.findByRole("radio", { name: "Use my $DITTO" }))
    fireEvent.input(await screen.findByLabelText("Amount in $DITTO"), {
      target: { value: "2" },
    })
    expect(
      await screen.findByText("That's more than you have staked there.")
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled()
    expect(deps.backendStakeQuote).not.toHaveBeenCalled()
  })

  it("offers no $DITTO choice when the coldkey has no SN118 stake", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps({ positions: [] })
    const connectWallets = vi.fn(async () => [
      {
        address: BOB,
        name: "Bob",
        source: "talisman",
        cryptoType: "sr25519" as const,
      },
    ])
    renderCard({ deps, connectWallets, desktop: false })
    fireEvent.click(
      await screen.findByRole("button", { name: "Connect wallet" })
    )
    await screen.findByRole("button", { name: "Pay" })
    await waitFor(() => expect(chain.stakePositions).toHaveBeenCalled())
    expect(screen.queryByRole("radio", { name: "Use my $DITTO" })).toBeNull()
    expect(screen.getByLabelText("Amount in TAO")).toBeInTheDocument()
  })

  it("says when the chain refuses a mint of this amount", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { chain, deps } = fakeDeps({
      backendQuote: async () => {
        throw Object.assign(new Error("409"), {
          status: 409,
          code: "chain_gamma_mint_unavailable",
        })
      },
    })
    renderCard({ deps, desktop: false })
    fireEvent.input(await screen.findByLabelText("Amount in TAO"), {
      target: { value: "0.5" },
    })
    expect(
      await screen.findByText(
        "Paying with TAO isn't available for this amount right now."
      )
    ).toBeInTheDocument()
    expect(chain.quote).not.toHaveBeenCalled()
  })

  it("shows how to move a balance this browser has no key for", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status({ keys: [pendingKey] }))
    const { deps } = fakeDeps()
    deps.loadKey = vi.fn(async () => null)
    renderCard({ deps, desktop: false })
    expect(
      await screen.findByTestId("pay-with-tao-btcli-move")
    ).toHaveTextContent(
      `btcli gamma move --netuid 118 --origin-hotkey '${ALICE}' --destination-hotkey NEW_KEY_ADDRESS --amount-gamma all`
    )
    // Not offered as Finish: this browser cannot sign for that key.
    expect(screen.queryByTestId("pay-with-tao-pending")).toBeNull()
  })

  it("shows ledger credit and no uncredited figure while the chain is down", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(
      status({
        chainAvailable: false,
        keys: [
          {
            ...pendingKey,
            creditedGamma: "2",
            creditedUnits: "2000000000",
            uncreditedGamma: null,
            uncreditedUnits: null,
            deposit: null,
          },
        ],
      })
    )
    const { deps } = fakeDeps()
    renderCard({ deps, desktop: false })
    expect(
      await screen.findByText("Paying with TAO is unavailable right now.")
    ).toBeInTheDocument()
    const keys = screen.getByRole("list", { name: "Payment keys" })
    expect(keys).toHaveTextContent("$2.00")
    expect(keys).not.toHaveTextContent("null")
    expect(keys).not.toHaveTextContent("NaN")
  })

  it("offers Finish for a deposit a closed tab left behind", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status({ keys: [pendingKey] }))
    const { chain, deps } = fakeDeps()
    renderCard({ deps, desktop: false })
    const waiting = await screen.findByTestId("pay-with-tao-pending")
    expect(waiting).toHaveTextContent("$0.30")
    // This browser holds the key, so no move hint.
    expect(screen.queryByTestId("pay-with-tao-btcli-move")).toBeNull()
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
    // ALICE is the browser key, not the btcli one: no amount is guessed.
    expect(spend).toHaveTextContent(
      `btcli gamma spend --netuid 118 --service-hotkey '${SERVICE}' --amount-gamma SPENDABLE_GAMMA -H ditto_pay`
    )
    // No wallet extension in the desktop app.
    expect(screen.queryByRole("button", { name: "Connect wallet" })).toBeNull()
  })

  it("shows the spendable amount of the btcli key it linked, not another key's", async () => {
    const bobKey = {
      ...pendingKey,
      id: "k2",
      address: BOB,
      cryptoType: "sr25519" as const,
      deposit: {
        ...pendingKey.deposit,
        balanceUnits: "700000000",
        spendableUnits: "700000000",
      },
    }
    api.fetchChainGammaStatus.mockResolvedValue(
      status({ keys: [pendingKey, bobKey] })
    )
    linking.createBittensorChallenge.mockResolvedValue({
      challengeId: "c1",
      message: "Link payment key",
      expiresAt: "2026-11-29T10:05:00Z",
    })
    linking.finishPastedSignatureLink.mockResolvedValue({})
    const { deps } = fakeDeps()
    renderCard({ deps, desktop: true })
    const spend = await screen.findByTestId("pay-with-tao-btcli-spend")
    expect(spend).toHaveTextContent("--amount-gamma SPENDABLE_GAMMA")
    fireEvent.input(screen.getByLabelText(/Paste the payment key's address/), {
      target: { value: BOB },
    })
    // Solid 2 applies writes at flush; click once the button shows it.
    const link = screen.getByRole("button", { name: "Link" })
    await waitFor(() => expect(link).not.toBeDisabled())
    fireEvent.click(link)
    fireEvent.input(await screen.findByLabelText("Signature"), {
      target: { value: `0x${"ab".repeat(64)}` },
    })
    // Before the last click, not after it.
    expect(
      screen.getByTestId("pay-with-tao-btcli-own-account")
    ).toHaveTextContent(/Only its balance moves\..*heyditto claim-link/)
    const finishLink = screen.getByRole("button", { name: "Link payment key" })
    await waitFor(() => expect(finishLink).not.toBeDisabled())
    fireEvent.click(finishLink)
    await waitFor(() =>
      expect(screen.getByTestId("pay-with-tao-btcli-spend")).toHaveTextContent(
        "--amount-gamma 0.7 -H ditto_pay"
      )
    )
    expect(linking.createBittensorChallenge).toHaveBeenCalledWith({
      address: BOB,
      cryptoType: "sr25519",
      purpose: "link-deposit-key",
    })
  })

  it("runs the split-form quote effect's cleanup: only the last amount is quoted", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { deps } = fakeDeps()
    renderCard({ deps, desktop: false })
    const input = await screen.findByLabelText("Amount in TAO")
    fireEvent.input(input, { target: { value: "0.5" } })
    // The effect has run for 0.5 (its timer is armed) before the next edit.
    expect(await screen.findByText("Getting a price…")).toBeInTheDocument()
    fireEvent.input(input, { target: { value: "0.7" } })
    expect(await screen.findByTestId("pay-with-tao-quote")).toHaveTextContent(
      "$1.40"
    )
    // Past the first timer's deadline too: had it survived, it fired by now.
    await waitFor(() => expect(deps.backendQuote).toHaveBeenCalled())
    // The first amount's timer was cleared by the effect's returned cleanup.
    expect(deps.backendQuote).toHaveBeenCalledTimes(1)
    expect(deps.backendQuote).toHaveBeenCalledWith(700_000_000n)
  })

  it("does not unlink a payment key while a payment is in flight", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status({ keys: [pendingKey] }))
    let spent = false
    const { chain, deps } = fakeDeps({
      refresh: async () =>
        spent ? status({ creditedUnits: "12800000000" }) : status(),
    })
    let release: () => void = () => undefined
    chain.spend = vi.fn(
      () =>
        new Promise<{ blockHash: string }>((resolve) => {
          release = () => {
            spent = true
            resolve({ blockHash: "0x2" })
          }
        })
    )
    renderCard({ deps, desktop: false })
    fireEvent.click(
      await screen.findByRole("button", { name: /Remove payment key/ })
    )
    fireEvent.click(screen.getByRole("button", { name: "Finish" }))
    await waitFor(() => expect(chain.spend).toHaveBeenCalled())
    const confirm = (
      await screen.findAllByRole("button", { name: "Remove" })
    ).find((button) => !button.getAttribute("aria-label"))
    expect(confirm).toBeDisabled()
    fireEvent.click(confirm!)
    expect(api.unlinkChainGammaKey).not.toHaveBeenCalled()
    release()
    expect(await screen.findByText("Credit added.")).toBeInTheDocument()
  })

  it("does not start a payment while a payment key is being unlinked", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status({ keys: [pendingKey] }))
    api.unlinkChainGammaKey.mockReturnValue(new Promise(() => undefined))
    const { chain, deps } = fakeDeps()
    renderCard({ deps, desktop: false })
    fireEvent.click(
      await screen.findByRole("button", { name: /Remove payment key/ })
    )
    const confirm = (
      await screen.findAllByRole("button", { name: "Remove" })
    ).find((button) => !button.getAttribute("aria-label"))
    fireEvent.click(confirm!)
    await waitFor(() => expect(api.unlinkChainGammaKey).toHaveBeenCalled())
    fireEvent.click(screen.getByRole("button", { name: "Finish" }))
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    expect(deps.refresh).not.toHaveBeenCalled()
    expect(chain.spend).not.toHaveBeenCalled()
  })

  it("starts collapsed in a disclosure when collapsible is true and expands on click", async () => {
    api.fetchChainGammaStatus.mockResolvedValue(status())
    const { deps } = fakeDeps()
    renderCard({ deps, desktop: false, collapsible: true })
    const trigger = await screen.findByRole("button", {
      name: /Pay with crypto \(TAO \/ \$DITTO\)/,
    })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByLabelText("Amount in TAO")).toBeNull()
    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(await screen.findByLabelText("Amount in TAO")).toBeInTheDocument()
  })

  it.each(["pending", "stranded"] as const)(
    "keeps sub-cent %s balances accessible without raising a recovery alert",
    async (kind) => {
      const units = "2228906"
      api.fetchChainGammaStatus.mockResolvedValue(
        status({
          keys: [
            {
              ...pendingKey,
              deposit: {
                ...pendingKey.deposit,
                balanceUnits: units,
                spendableUnits: units,
                balanceGamma: "0.002228906",
                spendableGamma: "0.002228906",
              },
            },
          ],
        })
      )
      const { deps } = fakeDeps()
      if (kind === "stranded") deps.loadKey = vi.fn(async () => null)
      renderCard({ deps, desktop: false, collapsible: true })
      const trigger = await screen.findByRole("button", {
        name: /Pay with crypto/,
      })
      flush()
      expect(screen.queryByText("Payment needs attention")).toBeNull()
      fireEvent.click(trigger)
      const keys = await screen.findByRole("list", { name: "Payment keys" })
      expect(screen.queryByText(/is waiting on payment key/)).toBeNull()
      expect(screen.queryByTestId("pay-with-tao-pending")).toBeNull()
      expect(screen.queryByTestId("pay-with-tao-stranded")).toBeNull()
      const summary = await screen.findByText(/Balance under one cent/)
      expect(keys).toContainElement(summary)
      fireEvent.click(summary)
      expect(keys).toHaveTextContent("0.002228906")
      if (kind === "stranded")
        expect(keys).toHaveTextContent("btcli gamma move")
      else expect(keys).toHaveTextContent("Finish")
    }
  )

  it.each(["pending", "stranded"] as const)(
    "surfaces a recovery indicator on the collapsed trigger for %s payments",
    async (kind) => {
      api.fetchChainGammaStatus.mockResolvedValue(
        status({
          keys: [
            {
              ...pendingKey,
              deposit: {
                ...pendingKey.deposit,
                balanceUnits: "10000000",
                spendableUnits: "10000000",
                balanceGamma: "0.01",
                spendableGamma: "0.01",
              },
            },
          ],
        })
      )
      const { deps } = fakeDeps()
      if (kind === "stranded") deps.loadKey = vi.fn(async () => null)
      renderCard({ deps, desktop: false, collapsible: true })
      const trigger = await screen.findByRole("button", {
        name: /Pay with crypto \(TAO \/ \$DITTO\)/,
      })
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(
        await screen.findByText("Payment needs attention")
      ).toBeInTheDocument()
      expect(screen.queryByTestId("pay-with-tao-pending")).toBeNull()
      expect(screen.queryByTestId("pay-with-tao-stranded")).toBeNull()
      fireEvent.click(trigger)
      expect(
        await screen.findByTestId("pay-with-tao-" + kind)
      ).toHaveTextContent("$0.01")
    }
  )

  it("waits through a lagging first refresh and shows Credit added with the real amount only once credited", async () => {
    const spent = 2_180_899_698n
    const brandNew = status({
      creditedGamma: "0",
      creditedUnits: "0",
      keys: [],
    })
    const lagging = status({
      creditedGamma: "0",
      creditedUnits: "0",
      keys: [
        {
          ...pendingKey,
          creditedGamma: "0",
          creditedUnits: "0",
          deposit: {
            coldkey: BOB,
            balanceGamma: "2.180899698",
            balanceUnits: spent.toString(),
            spendableGamma: "2.180899698",
            spendableUnits: spent.toString(),
          },
        },
      ],
    })
    const credited = status({
      creditedGamma: "2.180899698",
      creditedUnits: spent.toString(),
      lastScanBlock: 9_729_754,
      keys: [
        {
          ...pendingKey,
          creditedGamma: "2.180899698",
          creditedUnits: spent.toString(),
          deposit: null,
        },
      ],
    })

    api.fetchChainGammaStatus.mockResolvedValue(brandNew)
    let refreshCount = 0
    let releaseRetry: (() => void) | null = null
    const { deps } = fakeDeps({
      depositAfterMint: spent,
      refresh: async () => {
        refreshCount++
        // 1: pre-spend deposit check; 2: lagging post-spend refresh; 3: credited.
        return refreshCount <= 2 ? lagging : credited
      },
      sleep: async () =>
        new Promise<void>((resolve) => {
          releaseRetry = resolve
        }),
    })
    // Brand-new account: no local key loaded before paying.
    deps.loadKey = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue(localKey)

    const connectWallets = vi.fn(async () => [
      {
        address: BOB,
        name: "Bob",
        source: "polkadot-js",
        cryptoType: "sr25519" as const,
      },
    ])
    renderCard({ deps, connectWallets, desktop: false, collapsible: true })
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Pay with crypto \(TAO \/ \$DITTO\)/,
      })
    )
    fireEvent.input(await screen.findByLabelText("Amount in TAO"), {
      target: { value: "0.015" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }))
    fireEvent.click(await screen.findByRole("button", { name: "Pay" }))

    // After the lagging first refresh, stay in "Almost done…" with no toast,
    // no Finish block, and no "Payment needs attention" badge.
    await waitFor(() => expect(releaseRetry).not.toBeNull())
    expect(screen.getByTestId("pay-with-tao-phase")).toHaveTextContent(
      "Almost done…"
    )
    expect(screen.queryByText("Credit added.")).toBeNull()
    expect(notices.success).not.toHaveBeenCalled()
    expect(screen.queryByTestId("pay-with-tao-pending")).toBeNull()
    expect(screen.queryByText("Payment needs attention")).toBeNull()

    // Once the retry observes the real credit, show "Credit added." and toast.
    releaseRetry!()
    expect(await screen.findByText("Credit added.")).toBeInTheDocument()
    expect(notices.success).toHaveBeenCalledTimes(1)
    expect(notices.success).toHaveBeenCalledWith("Added $2.18 in credit.")
    expect(screen.getByTestId("pay-with-tao")).toHaveTextContent(
      "Credit added with TAO so far: $2.18"
    )
    expect(screen.queryByTestId("pay-with-tao-pending")).toBeNull()
    expect(screen.queryByText("Payment needs attention")).toBeNull()
  })

  it("shows Paid without toast or Finish when never credited in bound, then updates quietly in background", async () => {
    const spent = 2_180_899_698n
    const brandNew = status({
      creditedGamma: "0",
      creditedUnits: "0",
      keys: [],
    })
    const lagging = status({
      creditedGamma: "0",
      creditedUnits: "0",
      keys: [
        {
          ...pendingKey,
          creditedGamma: "0",
          creditedUnits: "0",
          deposit: {
            coldkey: BOB,
            balanceGamma: "2.180899698",
            balanceUnits: spent.toString(),
            spendableGamma: "2.180899698",
            spendableUnits: spent.toString(),
          },
        },
      ],
    })
    const credited = status({
      creditedGamma: "2.180899698",
      creditedUnits: spent.toString(),
      lastScanBlock: 9_729_754,
      keys: [
        {
          ...pendingKey,
          creditedGamma: "2.180899698",
          creditedUnits: spent.toString(),
          deposit: null,
        },
      ],
    })

    api.fetchChainGammaStatus.mockResolvedValue(brandNew)
    let allowCredit = false
    let releaseBackgroundTick: (() => void) | null = null
    const { deps } = fakeDeps({
      depositAfterMint: spent,
      creditWaitMs: 6_000,
      creditPollDelaysMs: [3_000],
      backgroundPollMs: 15_000,
      refresh: async () => (allowCredit ? credited : lagging),
      sleep: async (ms: number, signal?: AbortSignal) => {
        if (ms === 15_000) {
          await new Promise<void>((resolve) => {
            const onAbort = () => resolve()
            signal?.addEventListener("abort", onAbort, { once: true })
            releaseBackgroundTick = () => {
              signal?.removeEventListener("abort", onAbort)
              resolve()
            }
          })
        }
      },
    })
    deps.loadKey = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue(localKey)

    const connectWallets = vi.fn(async () => [
      {
        address: BOB,
        name: "Bob",
        source: "polkadot-js",
        cryptoType: "sr25519" as const,
      },
    ])
    const client = renderCard({
      deps,
      connectWallets,
      desktop: false,
      collapsible: true,
    })
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")

    fireEvent.click(
      await screen.findByRole("button", {
        name: /Pay with crypto \(TAO \/ \$DITTO\)/,
      })
    )
    fireEvent.input(await screen.findByLabelText("Amount in TAO"), {
      target: { value: "0.015" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }))
    fireEvent.click(await screen.findByRole("button", { name: "Pay" }))

    expect(
      await screen.findByText("Paid. Your credit will appear shortly.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Credit added.")).toBeNull()
    expect(notices.success).not.toHaveBeenCalled()
    expect(screen.queryByTestId("pay-with-tao-pending")).toBeNull()
    expect(screen.queryByTestId("pay-with-tao-stranded")).toBeNull()
    expect(screen.queryByText("Payment needs attention")).toBeNull()

    // Background polling is armed while the card stays open; once credit lands
    // the card and billing balance queries update quietly without a toast.
    await waitFor(() => expect(releaseBackgroundTick).not.toBeNull())
    invalidateSpy.mockClear()
    allowCredit = true
    releaseBackgroundTick!()

    expect(await screen.findByText("Credit added.")).toBeInTheDocument()
    expect(screen.getByTestId("pay-with-tao")).toHaveTextContent(
      "Credit added with TAO so far: $2.18"
    )
    expect(invalidateSpy).toHaveBeenCalled()
    expect(notices.success).not.toHaveBeenCalled()
    expect(screen.queryByTestId("pay-with-tao-pending")).toBeNull()
    expect(screen.queryByText("Payment needs attention")).toBeNull()

    client.unmount()
  })

  it("keeps a finalized spend suppressed across remounts in the same session", async () => {
    const spent = 2_180_899_698n
    const lagging = status({
      creditedGamma: "0",
      creditedUnits: "0",
      keys: [
        {
          ...pendingKey,
          creditedGamma: "0",
          creditedUnits: "0",
          deposit: {
            coldkey: BOB,
            balanceGamma: "2.180899698",
            balanceUnits: spent.toString(),
            spendableGamma: "2.180899698",
            spendableUnits: spent.toString(),
          },
        },
      ],
    })
    api.fetchChainGammaStatus.mockResolvedValue(lagging)
    const { deps } = fakeDeps({
      depositAfterMint: spent,
      creditWaitMs: 0,
      backgroundPollMs: 60_000,
      refresh: async () => lagging,
      sleep: async (_ms, signal) =>
        new Promise<void>((resolve) => {
          signal?.addEventListener("abort", () => resolve(), { once: true })
        }),
    })
    const connectWallets = vi.fn(async () => [
      {
        address: BOB,
        name: "Bob",
        source: "polkadot-js",
        cryptoType: "sr25519" as const,
      },
    ])

    const first = renderCard({
      deps,
      connectWallets,
      desktop: false,
      collapsible: true,
    })
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Pay with crypto \(TAO \/ \$DITTO\)/,
      })
    )
    fireEvent.click(await screen.findByRole("button", { name: "Finish" }))
    expect(
      await screen.findByText("Paid. Your credit will appear shortly.")
    ).toBeInTheDocument()
    first.unmount()

    // Reopen the card while backend status still lags: no Finish or attention badge.
    const second = renderCard({
      deps,
      connectWallets,
      desktop: false,
      collapsible: true,
    })
    const trigger = await screen.findByRole("button", {
      name: /Pay with crypto \(TAO \/ \$DITTO\)/,
    })
    expect(screen.queryByText("Payment needs attention")).toBeNull()
    fireEvent.click(trigger)
    expect(
      await screen.findByText("Paid. Your credit will appear shortly.")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("pay-with-tao-pending")).toBeNull()
    second.unmount()
  })

  it("never claims Credit added while creditedUnits is unchanged even when deposit is empty", async () => {
    const spent = 2_180_899_698n
    const uncreditedButEmpty = status({
      creditedGamma: "0",
      creditedUnits: "0",
      keys: [
        {
          ...pendingKey,
          creditedGamma: "0",
          creditedUnits: "0",
          uncreditedGamma: "2.180899698",
          uncreditedUnits: spent.toString(),
          deposit: null,
        },
      ],
    })
    api.fetchChainGammaStatus.mockResolvedValue(
      status({ creditedGamma: "0", creditedUnits: "0", keys: [] })
    )
    const { deps } = fakeDeps({
      depositAfterMint: spent,
      creditWaitMs: 3_000,
      creditPollDelaysMs: [3_000],
      backgroundPollMs: 60_000,
      refresh: async () => uncreditedButEmpty,
      sleep: async (ms: number, signal?: AbortSignal) => {
        if (ms >= 60_000) {
          await new Promise<void>((resolve) => {
            signal?.addEventListener("abort", () => resolve(), { once: true })
          })
        }
      },
    })
    const connectWallets = vi.fn(async () => [
      {
        address: BOB,
        name: "Bob",
        source: "polkadot-js",
        cryptoType: "sr25519" as const,
      },
    ])
    const client = renderCard({ deps, connectWallets, desktop: false })
    fireEvent.input(await screen.findByLabelText("Amount in TAO"), {
      target: { value: "0.015" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }))
    fireEvent.click(await screen.findByRole("button", { name: "Pay" }))

    expect(
      await screen.findByText("Paid. Your credit will appear shortly.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Credit added.")).toBeNull()
    expect(notices.success).not.toHaveBeenCalled()
    expect(screen.queryByTestId("pay-with-tao-pending")).toBeNull()
    client.unmount()
  })

  it("preserves accumulated 429 backoff when a status update marks the deposit cleared", async () => {
    const spent = 2_180_899_698n
    const lagging = status({
      creditedGamma: "0",
      creditedUnits: "0",
      keys: [
        {
          ...pendingKey,
          creditedGamma: "0",
          creditedUnits: "0",
          deposit: {
            coldkey: BOB,
            balanceGamma: "2.180899698",
            balanceUnits: spent.toString(),
            spendableGamma: "2.180899698",
            spendableUnits: spent.toString(),
          },
        },
      ],
    })
    const clearedUncredited = status({
      creditedGamma: "0",
      creditedUnits: "0",
      keys: [
        {
          ...pendingKey,
          creditedGamma: "0",
          creditedUnits: "0",
          uncreditedGamma: "2.180899698",
          uncreditedUnits: spent.toString(),
          deposit: null,
        },
      ],
    })
    const credited = status({
      creditedGamma: "2.180899698",
      creditedUnits: spent.toString(),
      keys: [
        {
          ...pendingKey,
          creditedGamma: "2.180899698",
          creditedUnits: spent.toString(),
          deposit: null,
        },
      ],
    })

    api.fetchChainGammaStatus.mockResolvedValue(lagging)
    const backgroundDelays: number[] = []
    let releaseSleep: (() => void) | null = null
    let abortedCount = 0
    let backgroundCalls = 0
    let inBackground = false

    const { deps } = fakeDeps({
      depositAfterMint: spent,
      creditWaitMs: 0,
      backgroundPollMs: 4_000,
      refresh: async () => {
        if (!inBackground) return lagging
        backgroundCalls++
        if (backgroundCalls <= 2) {
          throw Object.assign(new Error("429"), { status: 429 })
        }
        return credited
      },
      sleep: async (ms: number, signal?: AbortSignal) => {
        backgroundDelays.push(ms)
        await new Promise<void>((resolve) => {
          const onAbort = () => {
            abortedCount++
            resolve()
          }
          signal?.addEventListener("abort", onAbort, { once: true })
          releaseSleep = () => {
            signal?.removeEventListener("abort", onAbort)
            resolve()
          }
        })
      },
    })

    const client = renderCard({ deps, desktop: false })
    fireEvent.click(await screen.findByRole("button", { name: "Finish" }))
    expect(
      await screen.findByText("Paid. Your credit will appear shortly.")
    ).toBeInTheDocument()

    // Background poll starts with base 4 s wait -> first 429 escalates to 5 s.
    inBackground = true
    await waitFor(() => expect(backgroundDelays).toEqual([4_000]))
    releaseSleep!()
    await waitFor(() => expect(backgroundDelays).toEqual([4_000, 5_000]))

    // While waiting on the 5 s backoff, a status update marks depositSeenCleared.
    // The background poll must NOT abort/restart or lose its 429 streak.
    client.setQueryData(["chainGammaStatus", "user-1"], clearedUncredited)
    flush()
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    expect(abortedCount).toBe(0)
    expect(backgroundDelays).toEqual([4_000, 5_000])

    // Next 429 continues the streak (10 s, not reset back to 5 s).
    releaseSleep!()
    await waitFor(() =>
      expect(backgroundDelays).toEqual([4_000, 5_000, 10_000])
    )
    releaseSleep!()
    expect(await screen.findByText("Credit added.")).toBeInTheDocument()
    client.unmount()
  })
})

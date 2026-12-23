import { ChainGammaError } from "./chainCodec"
import { IDBFactory } from "fake-indexeddb"
import { ed25519Verify } from "@polkadot/util-crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChainGammaStatus } from "@/api/chainGamma"
import type { WalletAccount } from "@/lib/bittensorWallet"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"

const auth = vi.hoisted(() => ({
  createBittensorChallenge: vi.fn(),
  verifyBittensorChallenge: vi.fn(),
}))
vi.mock("@/api/bittensorAuth", () => auth)

const {
  clearFinalizedSpend,
  CREDIT_POLL_DELAYS_MS,
  CREDIT_POLL_TIMEOUT_MS,
  CREDIT_RATE_LIMIT_FLOOR_MS,
  defaultPaymentDeps,
  evaluateSpendCredit,
  FINALIZED_SPEND_TTL_MS,
  finishPendingDeposit,
  isStaleFinalizedDeposit,
  loadFinalizedSpend,
  paymentBlock,
  payWithStake,
  payWithTao,
  pendingDeposit,
  saveFinalizedSpend,
} = await import("./payment")
const { loadOrCreateLocalPaymentKey } = await import("./localKey")
const {
  btcliMintWithStakeCommand,
  btcliMoveCommand,
  btcliMintCommand,
  btcliSignHotkeyCommand,
  btcliSpendCommand,
  btcliNewHotkeyCommand,
} = await import("./btcli")

type Deps = typeof defaultPaymentDeps
type Chain = Awaited<ReturnType<Deps["connect"]>>

// Public Substrate dev addresses (//Alice, //Bob); no funds, no real keys.
const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const BOB = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
const SERVICE = "5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y"
// //Dave: stands in for a validator hotkey holding the user's SN118 stake.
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
    creditedGamma: "0",
    creditedUnits: "0",
    lastScanBlock: 1,
    keys: [],
    ...overrides,
  }
}

function linkedKey(
  address: string,
  deposit: { balance: string; spendable: string } | null = null
): ChainGammaStatus["keys"][number] {
  return {
    id: `id-${address.slice(0, 6)}`,
    address,
    cryptoType: "ed25519",
    createdAt: "2026-11-29T10:00:00Z",
    creditedGamma: "0",
    creditedUnits: "0",
    uncreditedGamma: "0",
    uncreditedUnits: "0",
    deposit: deposit && {
      coldkey: BOB,
      balanceGamma: "x",
      balanceUnits: deposit.balance,
      spendableGamma: "x",
      spendableUnits: deposit.spendable,
    },
  }
}

const fakeKey = {
  uid: "user-1",
  address: ALICE,
  publicKey: "0x00",
  cryptoType: "ed25519" as const,
  createdAt: "",
  sign: vi.fn(async () => `0x${"ab".repeat(64)}`),
  seed: () => new Uint8Array(32),
}

const account: WalletAccount = {
  address: BOB,
  name: "Bob",
  source: "talisman",
  cryptoType: "sr25519",
}

function fakeChain(options: { depositAfterMint?: bigint } = {}) {
  const calls: string[] = []
  let spentTotal = 0n
  const chain: Chain & { calls: string[]; spentTotal: () => bigint } = {
    calls,
    spentTotal: () => spentTotal,
    quote: vi.fn(async () => 2_000_000_000n),
    deposit: vi.fn(async () => {
      const units = options.depositAfterMint ?? 1_990_000_000n
      return { balance: units, spendable: units }
    }),
    mint: vi.fn(async (_input, onSubmitted) => {
      calls.push("mint")
      onSubmitted?.()
      return { blockHash: "0xmint" }
    }),
    quoteWithStake: vi.fn(async () => 3_000_000_000n),
    mintFee: async () => 663046n,
    balances: async () => new Map<string, bigint>(),
    stakePositions: vi.fn(async () => [
      { hotkey: VALIDATOR, alphaUnits: 50_000_000_000n },
    ]),
    mintWithStake: vi.fn(async (_input, onSubmitted) => {
      calls.push("mintWithStake")
      onSubmitted?.()
      return { blockHash: "0xstake" }
    }),
    spend: vi.fn(async (input) => {
      calls.push("spend")
      spentTotal += input.units
      return { blockHash: "0xspend" }
    }),
    disconnect: vi.fn(async () => {
      calls.push("disconnect")
    }),
  }
  return chain
}

function deps(
  chain: Chain & { spentTotal?: () => bigint },
  overrides: Partial<Deps> = {}
): Deps {
  return {
    loadOrCreateKey: vi.fn(async () => fakeKey),
    loadKey: vi.fn(async () => fakeKey),
    linkKey: vi.fn(async () => undefined),
    connect: vi.fn(async () => chain),
    transactionSigner: vi.fn(async () => ({
      signPayload: vi.fn(),
    })),
    refresh: vi.fn(async () =>
      status({ creditedUnits: (chain.spentTotal?.() ?? 0n).toString() })
    ),
    backendQuote: vi.fn(async () => ({
      gammaUnits: 2_000_000_000n,
      minGammaUnits: 1_900_000_000n,
    })),
    backendStakeQuote: vi.fn(async () => ({
      gammaUnits: 4_000_000_000n,
      minGammaUnits: 3_800_000_000n,
    })),
    sleep: vi.fn(async () => undefined),
    ...overrides,
  }
}

beforeEach(() => {
  auth.createBittensorChallenge.mockReset()
  auth.verifyBittensorChallenge.mockReset()
})

describe("linking the browser payment key", () => {
  beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()))
  afterEach(() => vi.unstubAllGlobals())

  it("signs the exact challenge bytes and verifies as a deposit key", async () => {
    const key = await loadOrCreateLocalPaymentKey("user-1")
    const message = `Link payment key ${key.address} to Ditto | nonce 7 | é`
    auth.createBittensorChallenge.mockResolvedValue({
      challengeId: "c1",
      message,
      expiresAt: "2026-11-29T10:05:00Z",
    })
    auth.verifyBittensorChallenge.mockResolvedValue({ identity: {} })

    await defaultPaymentDeps.linkKey(key)

    expect(auth.createBittensorChallenge).toHaveBeenCalledWith({
      address: key.address,
      cryptoType: "ed25519",
      purpose: "link-deposit-key",
    })
    const [request, options] = auth.verifyBittensorChallenge.mock.calls[0]!
    expect(options).toEqual({ purpose: "link-deposit-key" })
    expect(request.challengeId).toBe("c1")
    expect(request.signature).toMatch(/^0x[0-9a-f]{128}$/)
    expect(
      ed25519Verify(
        new TextEncoder().encode(message),
        request.signature,
        key.publicKey
      )
    ).toBe(true)
  })
})

describe("payWithTao", () => {
  it("submits one spend during mint finality, keeping credit behind both confirmations", async () => {
    const chain = fakeChain()
    const d = deps(chain)
    const started = Promise.withResolvers<void>()
    const confirmed = Promise.withResolvers<void>()
    const onMintFinalized = vi.fn(() => confirmed.resolve())
    const onSpendFinalized = vi.fn()
    const mint = Promise.withResolvers<{ blockHash: string }>()
    const spend = Promise.withResolvers<{ blockHash: string }>()
    vi.mocked(chain.mint).mockImplementation(async (input) => {
      input.onIncluded?.("0xblock")
      input.onIncluded?.("0xblock")
      return mint.promise
    })
    vi.mocked(chain.spend).mockImplementation(() => {
      started.resolve()
      return spend.promise
    })
    const payment = payWithTao(
      { uid: "user-1", status: status(), account, amountRao: 1000000000n },
      { onMintFinalized, onSpendFinalized },
      d
    )
    await started.promise
    expect(chain.deposit).toHaveBeenCalledWith(ALICE, "0xblock")
    expect(chain.spend).toHaveBeenCalledTimes(1)
    expect(onMintFinalized).not.toHaveBeenCalled()
    mint.resolve({ blockHash: "0xblock" })
    await confirmed.promise
    expect(onSpendFinalized).not.toHaveBeenCalled()
    expect(d.refresh).toHaveBeenCalledTimes(1)
    vi.mocked(d.refresh).mockResolvedValue(
      status({ creditedUnits: "1990000000" })
    )
    spend.resolve({ blockHash: "0xspend" })
    expect((await payment).credited).toBe(true)
    expect(chain.spend).toHaveBeenCalledTimes(1)
    expect(onSpendFinalized).toHaveBeenCalledOnce()
  })

  it.each(["retracted", "unreadable", "below minimum"] as const)(
    "uses the finalized path for %s inclusion",
    async (reason) => {
      const chain = fakeChain()
      if (reason === "unreadable")
        vi.mocked(chain.deposit).mockRejectedValueOnce(new Error("offline"))
      if (reason === "below minimum")
        vi.mocked(chain.deposit).mockResolvedValueOnce({
          balance: 1n,
          spendable: 1n,
        })
      vi.mocked(chain.mint).mockImplementation(async (input) => {
        input.onIncluded?.("0xfork")
        if (reason === "retracted") input.onIncluded?.(null)
        await Promise.resolve()
        expect(chain.spend).not.toHaveBeenCalled()
        return { blockHash: "0xfinal" }
      })
      await payWithTao(
        { uid: "user-1", status: status(), account, amountRao: 1000000000n },
        {},
        deps(chain)
      )
      expect(chain.deposit).toHaveBeenLastCalledWith(ALICE)
      expect(chain.spend).toHaveBeenCalledOnce()
    }
  )

  it.each([
    [new Error("lost subscription"), "chain_gamma_tx_pending"],
    [new ChainGammaError("chain_gamma_key_missing"), "chain_gamma_key_missing"],
  ] as const)(
    "does not retry a failed early spend (%s)",
    async (failure, code) => {
      const chain = fakeChain()
      const started = Promise.withResolvers<void>()
      vi.mocked(chain.spend).mockImplementation(async () => {
        started.resolve()
        throw failure
      })
      vi.mocked(chain.mint).mockImplementation(async (input) => {
        input.onIncluded?.("0xblock")
        await started.promise
        return { blockHash: "0xblock" }
      })
      const onSpendFinalized = vi.fn()
      await expect(
        payWithTao(
          { uid: "user-1", status: status(), account, amountRao: 1000000000n },
          { onSpendFinalized },
          deps(chain)
        )
      ).rejects.toMatchObject({ code })
      expect(chain.spend).toHaveBeenCalledOnce()
      expect(onSpendFinalized).not.toHaveBeenCalled()
    }
  )

  it.each([
    [
      new ChainGammaError("chain_gamma_key_missing"),
      new ChainGammaError("chain_gamma_tx_dropped"),
      "chain_gamma_tx_dropped",
    ],
    [
      new Error("submission unknown"),
      new ChainGammaError("chain_gamma_tx_dropped"),
      "chain_gamma_tx_pending",
    ],
    [
      new ChainGammaError("chain_gamma_key_missing"),
      new Error("mint subscription lost"),
      "chain_gamma_tx_pending",
    ],
  ] as const)(
    "keeps uncertain payments pending on spend %s and mint %s",
    async (failure, mintError, code) => {
      const chain = fakeChain()
      const started = Promise.withResolvers<void>()
      vi.mocked(chain.spend).mockImplementation(async () => {
        started.resolve()
        throw failure
      })
      vi.mocked(chain.mint).mockImplementation(async (input) => {
        input.onIncluded?.("0xblock")
        await started.promise
        throw mintError
      })
      await expect(
        payWithTao(
          { uid: "user-1", status: status(), account, amountRao: 1000000000n },
          {},
          deps(chain)
        )
      ).rejects.toMatchObject({ code })
      expect(chain.spend).toHaveBeenCalledOnce()
    }
  )

  it("reconciles a finalized spend even if the mint subscription fails", async () => {
    const chain = fakeChain()
    const started = Promise.withResolvers<void>()
    vi.mocked(chain.spend).mockImplementation(async () => {
      started.resolve()
      return { blockHash: "0xspend" }
    })
    vi.mocked(chain.mint).mockImplementation(async (input) => {
      input.onIncluded?.("0xblock")
      await started.promise
      throw new Error("mint subscription lost")
    })
    const d = deps(chain)
    vi.mocked(d.refresh)
      .mockResolvedValueOnce(status())
      .mockResolvedValue(status({ creditedUnits: "1990000000" }))
    const callbacks = {
      onMintFinalized: vi.fn(),
      onSpendFinalized: vi.fn(),
      onPhase: vi.fn(),
    }
    const result = await payWithTao(
      { uid: "user-1", status: status(), account, amountRao: 1000000000n },
      callbacks,
      d
    )
    expect(result.credited).toBe(true)
    expect(callbacks.onMintFinalized).not.toHaveBeenCalled()
    expect(callbacks.onPhase).not.toHaveBeenCalledWith("minted")
    expect(callbacks.onSpendFinalized).toHaveBeenCalledOnce()
    expect(chain.spend).toHaveBeenCalledOnce()
  })

  it("stops before the wallet when a fresh quote lowers the reviewed minimum", async () => {
    const chain = fakeChain()
    const d = deps(chain)
    await expect(
      payWithTao(
        {
          uid: "user-1",
          status: status(),
          account,
          amountRao: 1000000000n,
          reviewedMinimum: 1900000001n,
        },
        {},
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_quote_failed" })
    expect(d.transactionSigner).not.toHaveBeenCalled()
    expect(chain.mint).not.toHaveBeenCalled()
  })
  it("links, mints with 95% min-out, spends what the deposit holds, then refreshes", async () => {
    const chain = fakeChain()
    const d = deps(chain)
    const phases: string[] = []
    const result = await payWithTao(
      {
        uid: "user-1",
        status: status(),
        account,
        amountRao: 1_000_000_000n,
      },
      (phase) => phases.push(phase),
      d
    )
    expect(phases).toEqual([
      "linking",
      "wallet",
      "minting",
      "minted",
      "spending",
      "crediting",
      "done",
    ])
    expect(d.linkKey).toHaveBeenCalledWith(fakeKey)
    // The backend quote is used; the chain is not asked for one.
    expect(d.backendQuote).toHaveBeenCalledWith(1_000_000_000n)
    expect(chain.quote).not.toHaveBeenCalled()
    expect(chain.mint).toHaveBeenCalledWith(
      expect.objectContaining({
        coldkey: BOB,
        hotkey: ALICE,
        amountRao: 1_000_000_000n,
        minAmountOut: 1_900_000_000n,
      }),
      expect.any(Function)
    )
    expect(chain.spend).toHaveBeenCalledWith(
      expect.objectContaining({
        key: fakeKey,
        service: SERVICE,
        units: 1_990_000_000n,
      })
    )
    // Mint is final before the spend starts; the connection is closed.
    expect(chain.calls).toEqual(["mint", "spend", "disconnect"])
    // Once to read the deposit before the spend, once to credit it.
    expect(d.refresh).toHaveBeenCalledTimes(2)
    expect(result.spentUnits).toBe(1_990_000_000n)
    expect(result.credited).toBe(true)
    expect(result.creditedUnits).toBe(1_990_000_000n)
    expect(result.status?.creditedUnits).toBe("1990000000")
  })

  it("falls back to the chain quote only on a network failure", async () => {
    const chain = fakeChain()
    const d = deps(chain, {
      backendQuote: vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    })
    await payWithTao(
      { uid: "user-1", status: status(), account, amountRao: 1_000_000_000n },
      () => undefined,
      d
    )
    expect(chain.quote).toHaveBeenCalledWith(1_000_000_000n)
    // 95% of the chain's 2 gamma quote.
    expect(chain.mint).toHaveBeenCalledWith(
      expect.objectContaining({ minAmountOut: 1_900_000_000n }),
      expect.any(Function)
    )
  })

  it("shows a backend refusal instead of asking the chain", async () => {
    const chain = fakeChain()
    const refusal = Object.assign(new Error("409"), {
      status: 409,
      code: "chain_gamma_mint_unavailable",
    })
    const d = deps(chain, {
      backendQuote: vi.fn(async () => {
        throw refusal
      }),
    })
    await expect(
      payWithTao(
        { uid: "user-1", status: status(), account, amountRao: 1n },
        () => undefined,
        d
      )
    ).rejects.toBe(refusal)
    expect(d.connect).not.toHaveBeenCalled()
    expect(d.linkKey).not.toHaveBeenCalled()
    expect(d.transactionSigner).not.toHaveBeenCalled()
  })

  it("spends what refresh reads at the finalized head, before asking the chain", async () => {
    const chain = fakeChain({ depositAfterMint: 1_990_000_000n })
    const fresh = status({
      keys: [
        linkedKey(ALICE, { balance: "1980000000", spendable: "1980000000" }),
      ],
    })
    const d = deps(chain, { refresh: vi.fn(async () => fresh) })
    const result = await payWithTao(
      { uid: "user-1", status: status(), account, amountRao: 1n },
      () => undefined,
      d
    )
    expect(chain.deposit).not.toHaveBeenCalled()
    expect(chain.spend).toHaveBeenCalledWith(
      expect.objectContaining({ units: 1_980_000_000n })
    )
    expect(result.spentUnits).toBe(1_980_000_000n)
  })

  it("skips linking when the key is already on the account", async () => {
    const chain = fakeChain()
    const d = deps(chain)
    const phases: string[] = []
    await payWithTao(
      {
        uid: "user-1",
        status: status({ keys: [linkedKey(ALICE)] }),
        account,
        amountRao: 1n,
      },
      (phase) => phases.push(phase),
      d
    )
    expect(d.linkKey).not.toHaveBeenCalled()
    expect(phases[0]).toBe("wallet")
  })

  it("finishes even when refresh is rate limited", async () => {
    const chain = fakeChain()
    const d = deps(chain, {
      refresh: vi.fn(async () => {
        throw Object.assign(new Error("429"), { status: 429 })
      }),
    })
    const phases: string[] = []
    const result = await payWithTao(
      { uid: "user-1", status: status(), account, amountRao: 1n },
      (phase) => phases.push(phase),
      d
    )
    expect(result.status).toBeNull()
    expect(result.credited).toBe(false)
    expect(result.creditedUnits).toBe(0n)
    expect(phases.at(-1)).toBe("done")
  })

  it("does not spend when the mint fails, and closes the connection", async () => {
    const chain = fakeChain()
    chain.mint = vi.fn(async () => {
      throw Object.assign(new Error("rejected"), {
        code: "bittensor_wallet_rejected",
      })
    })
    const d = deps(chain)
    await expect(
      payWithTao(
        { uid: "user-1", status: status(), account, amountRao: 1n },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "bittensor_wallet_rejected" })
    expect(chain.spend).not.toHaveBeenCalled()
    expect(chain.disconnect).toHaveBeenCalled()
    expect(d.refresh).not.toHaveBeenCalled()
  })

  it("refuses while the service is not published, before any chain work", async () => {
    const chain = fakeChain()
    const d = deps(chain)
    const closed = status({ servicePublished: false })
    expect(paymentBlock(closed)).toBe("opening_soon")
    expect(paymentBlock(status({ gammaEnabled: null }))).toBe("opening_soon")
    expect(paymentBlock(status({ serviceHotkey: null }))).toBe("opening_soon")
    expect(paymentBlock(status({ chainAvailable: false }))).toBe("unavailable")
    expect(paymentBlock(status())).toBeNull()
    await expect(
      payWithTao(
        { uid: "user-1", status: closed, account, amountRao: 1n },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_unavailable" })
    expect(d.connect).not.toHaveBeenCalled()
    expect(d.loadOrCreateKey).not.toHaveBeenCalled()
  })

  it("never dials an RPC the app does not trust", async () => {
    const chain = fakeChain()
    const d = deps(chain)
    await expect(
      payWithTao(
        {
          uid: "user-1",
          status: status({ rpcUrl: "wss://evil.example:443" }),
          account,
          amountRao: 1n,
        },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_rpc_untrusted" })
    expect(d.connect).not.toHaveBeenCalled()
  })
})

describe("finishPendingDeposit (resume after a closed tab)", () => {
  it("spends the waiting deposit without minting", async () => {
    const chain = fakeChain({ depositAfterMint: 300_000_000n })
    const d = deps(chain)
    const pendingStatus = status({
      keys: [
        linkedKey(ALICE, { balance: "300000000", spendable: "300000000" }),
      ],
    })
    expect(pendingDeposit(pendingStatus, fakeKey)?.address).toBe(ALICE)
    const phases: string[] = []
    const result = await finishPendingDeposit(
      { uid: "user-1", status: pendingStatus },
      (phase) => phases.push(phase),
      d
    )
    expect(chain.mint).not.toHaveBeenCalled()
    expect(chain.spend).toHaveBeenCalledWith(
      expect.objectContaining({ units: 300_000_000n, service: SERVICE })
    )
    expect(phases).toEqual(["spending", "crediting", "done"])
    expect(result.spentUnits).toBe(300_000_000n)
  })

  it("does not offer to finish a deposit below 0.1 gamma that is not the whole balance", () => {
    const small = status({
      keys: [linkedKey(ALICE, { balance: "500000000", spendable: "50000000" })],
    })
    expect(pendingDeposit(small, fakeKey)).toBeUndefined()
  })

  it("refuses when this browser does not hold the payment key", async () => {
    const chain = fakeChain()
    const d = deps(chain, { loadKey: vi.fn(async () => null) })
    await expect(
      finishPendingDeposit(
        {
          uid: "user-1",
          status: status({
            keys: [
              linkedKey(ALICE, {
                balance: "300000000",
                spendable: "300000000",
              }),
            ],
          }),
        },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_key_missing" })
    expect(d.connect).not.toHaveBeenCalled()
  })

  it("says nothing is pending when the key is here but holds nothing", async () => {
    const chain = fakeChain()
    const d = deps(chain)
    await expect(
      finishPendingDeposit(
        { uid: "user-1", status: status({ keys: [linkedKey(ALICE)] }) },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_nothing_pending" })
    expect(d.connect).not.toHaveBeenCalled()
  })
})

describe("after a mint, when the deposit can't be read", () => {
  it("asks the chain when refresh shows a stale zero deposit", async () => {
    const chain = fakeChain({ depositAfterMint: 1_990_000_000n })
    const stale = status({
      keys: [linkedKey(ALICE, { balance: "0", spendable: "0" })],
    })
    const d = deps(chain, { refresh: vi.fn(async () => stale) })
    await payWithTao(
      { uid: "user-1", status: status(), account, amountRao: 1n },
      () => undefined,
      d
    )
    expect(chain.deposit).toHaveBeenCalledWith(ALICE)
    expect(chain.spend).toHaveBeenCalledWith(
      expect.objectContaining({ units: 1_990_000_000n })
    )
  })

  it("reports it unreadable, never as nothing to spend", async () => {
    const chain = fakeChain()
    chain.deposit = vi.fn(async () => {
      throw new Error("runtime API down")
    })
    const d = deps(chain, {
      refresh: vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    })
    await expect(
      payWithTao(
        { uid: "user-1", status: status(), account, amountRao: 1n },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_deposit_unreadable" })
    expect(chain.mint).toHaveBeenCalled()
    expect(chain.spend).not.toHaveBeenCalled()
  })

  it("never spends the card's pre-mint deposit figure", async () => {
    const chain = fakeChain()
    chain.deposit = vi.fn(async () => null)
    const d = deps(chain, {
      refresh: vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    })
    const known = status({
      keys: [
        linkedKey(ALICE, { balance: "400000000", spendable: "400000000" }),
      ],
    })
    await expect(
      payWithTao(
        { uid: "user-1", status: known, account, amountRao: 1n },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_deposit_unreadable" })
    expect(chain.spend).not.toHaveBeenCalled()
  })

  it("never reports too little after a finalized mint it couldn't read", async () => {
    // The pre-mint status held a deposit too small to spend on its own.
    const chain = fakeChain()
    chain.deposit = vi.fn(async () => null)
    const d = deps(chain, {
      refresh: vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    })
    const known = status({
      keys: [linkedKey(ALICE, { balance: "500000000", spendable: "50000000" })],
    })
    await expect(
      payWithTao(
        { uid: "user-1", status: known, account, amountRao: 1n },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_deposit_unreadable" })
  })
})

describe("Finish reads the deposit fresh", () => {
  const pendingStatus = () =>
    status({
      keys: [
        linkedKey(ALICE, { balance: "300000000", spendable: "300000000" }),
      ],
    })

  it("does not spend the card's figure when refresh says nothing is there", async () => {
    const chain = fakeChain()
    chain.deposit = vi.fn(async () => null)
    const d = deps(chain, {
      refresh: vi.fn(async () =>
        status({ keys: [linkedKey(ALICE, { balance: "0", spendable: "0" })] })
      ),
    })
    await expect(
      finishPendingDeposit(
        { uid: "user-1", status: pendingStatus() },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_no_deposit" })
    expect(chain.spend).not.toHaveBeenCalled()
  })

  it("asks the chain when refresh shows nothing, and spends what the chain reads", async () => {
    const chain = fakeChain({ depositAfterMint: 250_000_000n })
    const d = deps(chain, {
      refresh: vi.fn(async () =>
        status({ keys: [linkedKey(ALICE, { balance: "0", spendable: "0" })] })
      ),
    })
    const result = await finishPendingDeposit(
      { uid: "user-1", status: pendingStatus() },
      () => undefined,
      d
    )
    expect(chain.deposit).toHaveBeenCalledWith(ALICE)
    // The chain's fresh 0.25, not the card's cached 0.3.
    expect(chain.spend).toHaveBeenCalledWith(
      expect.objectContaining({ units: 250_000_000n })
    )
    expect(result.spentUnits).toBe(250_000_000n)
  })

  it("refuses when refresh and the chain both show nothing spendable", async () => {
    const chain = fakeChain({ depositAfterMint: 0n })
    const d = deps(chain, {
      refresh: vi.fn(async () =>
        status({ keys: [linkedKey(ALICE, { balance: "0", spendable: "0" })] })
      ),
    })
    await expect(
      finishPendingDeposit(
        { uid: "user-1", status: pendingStatus() },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_no_deposit" })
    expect(chain.spend).not.toHaveBeenCalled()
  })

  it("refuses a chain read whose spendable exceeds its balance", async () => {
    const chain = fakeChain()
    chain.deposit = vi.fn(async () => ({
      balance: 100_000_000n,
      spendable: 200_000_000n,
    }))
    const d = deps(chain, {
      refresh: vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    })
    await expect(
      finishPendingDeposit(
        { uid: "user-1", status: pendingStatus() },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_spend_too_small" })
    expect(chain.spend).not.toHaveBeenCalled()
  })

  it("does not spend the card's figure when nothing can be read", async () => {
    const chain = fakeChain()
    chain.deposit = vi.fn(async () => {
      throw new Error("runtime API down")
    })
    const d = deps(chain, {
      refresh: vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    })
    await expect(
      finishPendingDeposit(
        { uid: "user-1", status: pendingStatus() },
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_unavailable" })
    expect(chain.spend).not.toHaveBeenCalled()
  })
})

describe("payWithStake (use my $DITTO)", () => {
  const stakeInput = (
    overrides: Partial<Parameters<typeof payWithStake>[0]> = {}
  ) => ({
    uid: "user-1",
    status: status(),
    account,
    originHotkey: VALIDATOR,
    amountAlpha: 10_000_000_000n,
    ...overrides,
  })

  it("rejects stake below the reviewed minimum before signing", async () => {
    const d = deps(fakeChain())
    await expect(
      payWithStake(stakeInput({ reviewedMinimum: 3800000001n }), {}, d)
    ).rejects.toMatchObject({ code: "chain_gamma_quote_failed" })
    expect(d.transactionSigner).not.toHaveBeenCalled()
  })
  it("burns stake into the payment key's deposit, then spends and credits as for TAO", async () => {
    const chain = fakeChain()
    const d = deps(chain)
    const phases: string[] = []
    const result = await payWithStake(
      stakeInput(),
      (phase) => phases.push(phase),
      d
    )
    expect(phases).toEqual([
      "linking",
      "wallet",
      "minting",
      "minted",
      "spending",
      "crediting",
      "done",
    ])
    expect(d.backendStakeQuote).toHaveBeenCalledWith(10_000_000_000n)
    expect(d.backendQuote).not.toHaveBeenCalled()
    expect(chain.stakePositions).toHaveBeenCalledWith(
      BOB,
      expect.arrayContaining([ALICE])
    )
    expect(chain.mintWithStake).toHaveBeenCalledWith(
      {
        coldkey: BOB,
        signer: expect.anything(),
        hotkey: ALICE,
        originHotkey: VALIDATOR,
        amountAlpha: 10_000_000_000n,
        minAmountOut: 3_800_000_000n,
      },
      expect.any(Function)
    )
    expect(chain.mint).not.toHaveBeenCalled()
    expect(chain.calls).toEqual(["mintWithStake", "spend", "disconnect"])
    expect(result.spentUnits).toBe(1_990_000_000n)
  })

  it("never burns from the payment key, linked or local", async () => {
    const chain = fakeChain()
    const linked = status({ keys: [linkedKey(SERVICE)] })
    const d = deps(chain)
    await expect(
      payWithStake(
        stakeInput({ status: linked, originHotkey: SERVICE }),
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_stake_origin_invalid" })
    expect(d.backendStakeQuote).not.toHaveBeenCalled()
    // This browser's own key (ALICE) as the origin.
    await expect(
      payWithStake(stakeInput({ originHotkey: ALICE }), () => undefined, d)
    ).rejects.toMatchObject({ code: "chain_gamma_stake_origin_invalid" })
    expect(chain.mintWithStake).not.toHaveBeenCalled()
    expect(d.transactionSigner).not.toHaveBeenCalled()
  })

  it("refuses more than the position holds, before any signature", async () => {
    const chain = fakeChain()
    const d = deps(chain)
    await expect(
      payWithStake(
        stakeInput({ amountAlpha: 50_000_000_001n }),
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_stake_too_low" })
    chain.stakePositions = vi.fn(async () => [])
    await expect(
      payWithStake(stakeInput(), () => undefined, d)
    ).rejects.toMatchObject({ code: "chain_gamma_stake_too_low" })
    expect(chain.mintWithStake).not.toHaveBeenCalled()
    expect(d.linkKey).not.toHaveBeenCalled()
  })

  it("falls back to the chain's stake quote only on a network failure", async () => {
    const chain = fakeChain()
    const d = deps(chain, {
      backendStakeQuote: vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    })
    await payWithStake(stakeInput(), () => undefined, d)
    expect(chain.quoteWithStake).toHaveBeenCalledWith(10_000_000_000n)
    expect(chain.mintWithStake).toHaveBeenCalledWith(
      expect.objectContaining({ minAmountOut: 2_850_000_000n }),
      expect.any(Function)
    )
  })

  it("is refused like a TAO payment while the service is unpublished", async () => {
    const chain = fakeChain()
    const d = deps(chain)
    await expect(
      payWithStake(
        stakeInput({ status: status({ servicePublished: false }) }),
        () => undefined,
        d
      )
    ).rejects.toMatchObject({ code: "chain_gamma_unavailable" })
    expect(d.connect).not.toHaveBeenCalled()
  })
})

describe("btcli commands (subtensor v497 CLI)", () => {
  it("writes the exact commands", () => {
    expect(btcliNewHotkeyCommand()).toBe("btcli wallet new-hotkey -H ditto_pay")
    expect(btcliSignHotkeyCommand("Link it | n 1", "posix")).toBe(
      "btcli wallet sign --use-hotkey -H ditto_pay --message 'Link it | n 1'"
    )
    expect(btcliSignHotkeyCommand("Link it | n 1", "cmd")).toBe(
      'btcli wallet sign --use-hotkey -H ditto_pay --message "Link it | n 1"'
    )
    expect(btcliMintCommand("0.5")).toBe(
      "btcli gamma mint --netuid 118 --hotkey ditto_pay --amount-tao 0.5"
    )
    expect(btcliMintCommand(null)).toBe(
      "btcli gamma mint --netuid 118 --hotkey ditto_pay --amount-tao TAO_AMOUNT"
    )
    // Backend-sourced addresses are quoted for the shell.
    expect(btcliSpendCommand(SERVICE, "0.3", "posix")).toBe(
      `btcli gamma spend --netuid 118 --service-hotkey '${SERVICE}' --amount-gamma 0.3 -H ditto_pay`
    )
    expect(btcliSpendCommand(SERVICE, "0.3", "cmd")).toBe(
      `btcli gamma spend --netuid 118 --service-hotkey "${SERVICE}" --amount-gamma 0.3 -H ditto_pay`
    )
    expect(btcliMoveCommand(ALICE, BOB, "posix")).toBe(
      `btcli gamma move --netuid 118 --origin-hotkey '${ALICE}' --destination-hotkey '${BOB}' --amount-gamma all`
    )
  })

  it("writes the mint-with-stake command (v497 MintGammaWithStake flags)", () => {
    expect(btcliMintWithStakeCommand(null, null)).toBe(
      "btcli gamma mint-with-stake --netuid 118 --hotkey ditto_pay --origin-hotkey VALIDATOR_HOTKEY --amount-alpha ALPHA_AMOUNT"
    )
    expect(btcliMintWithStakeCommand(VALIDATOR, "12.5", "posix")).toBe(
      `btcli gamma mint-with-stake --netuid 118 --hotkey ditto_pay --origin-hotkey '${VALIDATOR}' --amount-alpha 12.5`
    )
  })

  it("never puts shell operators in a copied command", () => {
    const hostile = "5Evil; rm -rf ~ && echo $(id) > /tmp/x"
    const commands = [
      btcliMoveCommand(ALICE, null, "posix"),
      btcliSpendCommand(SERVICE, null, "posix"),
      btcliMintCommand(null),
    ]
    expect(commands[0]).toContain(
      "--destination-hotkey NEW_KEY_ADDRESS --amount-gamma all"
    )
    expect(commands[1]).toContain("--amount-gamma SPENDABLE_GAMMA -H")
    for (const command of commands) expect(command).not.toMatch(/[<>;&|$`]/)
    // A hostile service hotkey from the backend stays one quoted argument.
    expect(btcliSpendCommand(hostile, "1", "posix")).toContain(
      `--service-hotkey '${hostile}' --amount-gamma 1`
    )
  })
})

describe("post-spend crediting poll (DITTO-2803 race)", () => {
  it("retries lagging refreshes with backoff and only reports done+credited once credit lands", async () => {
    const spent = 2_180_899_698n
    const chain = fakeChain({ depositAfterMint: spent })
    const staleDeposit = status({
      creditedUnits: "0",
      keys: [
        linkedKey(ALICE, {
          balance: spent.toString(),
          spendable: spent.toString(),
        }),
      ],
    })
    const creditedStatus = status({
      creditedGamma: "2.180899698",
      creditedUnits: spent.toString(),
      lastScanBlock: 9_729_754,
      keys: [
        {
          ...linkedKey(ALICE, null),
          creditedGamma: "2.180899698",
          creditedUnits: spent.toString(),
        },
      ],
    })
    let refreshCall = 0
    const slept: number[] = []
    const phases: string[] = []
    const finalized: unknown[] = []
    const d = deps(chain, {
      refresh: vi.fn(async () => {
        refreshCall++
        // Call 1: pre-spend deposit check; calls 2-3: lagging post-spend refreshes; call 4: credited.
        return refreshCall <= 3 ? staleDeposit : creditedStatus
      }),
      sleep: vi.fn(async (ms: number) => {
        slept.push(ms)
      }),
    })

    const result = await payWithTao(
      { uid: "user-1", status: status(), account, amountRao: 15_000_000n },
      {
        onPhase: (phase) => phases.push(phase),
        onSpendFinalized: (spend) => finalized.push(spend),
      },
      d
    )

    expect(finalized).toHaveLength(1)
    expect(phases).toEqual([
      "linking",
      "wallet",
      "minting",
      "minted",
      "spending",
      "crediting",
      "done",
    ])
    // Chain websocket was closed before waiting on backend refreshes.
    expect(chain.calls).toEqual(["mint", "spend", "disconnect"])
    expect(d.refresh).toHaveBeenCalledTimes(4)
    expect(slept).toEqual([CREDIT_POLL_DELAYS_MS[0], CREDIT_POLL_DELAYS_MS[1]])
    expect(result.credited).toBe(true)
    expect(result.creditedUnits).toBe(spent)
    expect(result.status).toEqual(creditedStatus)
  })

  it("respects 429 rate-limit delays (and Retry-After) while waiting for credit", async () => {
    const spent = 2_180_899_698n
    const chain = fakeChain({ depositAfterMint: spent })
    const creditedStatus = status({
      creditedUnits: spent.toString(),
      keys: [
        {
          ...linkedKey(ALICE, null),
          creditedUnits: spent.toString(),
        },
      ],
    })
    const slept: number[] = []
    let postSpendCalls = 0
    const d = deps(chain, {
      refresh: vi.fn(async () => {
        if (chain.spentTotal() === 0n) return status()
        postSpendCalls++
        if (postSpendCalls === 1) {
          throw new DittoHTTPError(429, "HTTP 429: Too Many Requests")
        }
        if (postSpendCalls === 2) {
          throw new DittoBackendError({
            status: 429,
            code: "chain_gamma_rate_limited",
            action: "wait",
            retryAfterMs: 12_000,
            message: "Checking too often. Wait a few seconds and try again.",
          })
        }
        return creditedStatus
      }),
      sleep: vi.fn(async (ms: number) => {
        slept.push(ms)
      }),
    })

    const result = await payWithTao(
      { uid: "user-1", status: status(), account, amountRao: 15_000_000n },
      () => undefined,
      d
    )

    expect(result.credited).toBe(true)
    expect(result.creditedUnits).toBe(spent)
    // First 429 respects the 5 s floor; second respects Retry-After 12 s.
    expect(slept).toEqual([CREDIT_RATE_LIMIT_FLOOR_MS, 12_000])
  })

  it("stops within the 2-minute bound when refresh never credits and never claims credited", async () => {
    const spent = 2_180_899_698n
    const chain = fakeChain({ depositAfterMint: spent })
    const stale = status({
      creditedUnits: "0",
      keys: [
        linkedKey(ALICE, {
          balance: spent.toString(),
          spendable: spent.toString(),
        }),
      ],
    })
    const slept: number[] = []
    const d = deps(chain, {
      refresh: vi.fn(async () => stale),
      sleep: vi.fn(async (ms: number) => {
        slept.push(ms)
      }),
    })

    const result = await payWithTao(
      { uid: "user-1", status: status(), account, amountRao: 15_000_000n },
      () => undefined,
      d
    )

    const totalSlept = slept.reduce((sum, ms) => sum + ms, 0)
    expect(totalSlept).toBeGreaterThan(0)
    expect(totalSlept).toBeLessThanOrEqual(CREDIT_POLL_TIMEOUT_MS)
    expect(result.credited).toBe(false)
    expect(result.creditedUnits).toBe(0n)
    expect(result.status).toEqual(stale)
  })

  it("never claims credited while creditedUnits is unchanged even when deposit is empty", () => {
    const spend = {
      keyAddress: ALICE,
      spentUnits: 2_180_899_698n,
      baselineCreditedUnits: 0n,
      baselineKeyCreditedUnits: 0n,
      preSpendDepositUnits: 2_180_899_698n,
    }
    const paused = status({
      creditedUnits: "0",
      keys: [
        {
          ...linkedKey(ALICE, null),
          creditedUnits: "0",
          uncreditedUnits: "2180899698",
        },
      ],
    })
    expect(evaluateSpendCredit(paused, spend)).toEqual({
      credited: false,
      creditedUnits: 0n,
      depositCleared: true,
    })
  })

  it("credits within 95% tolerance or when credited grew and deposit cleared, and ignores another key's credit", () => {
    const spend = {
      keyAddress: ALICE,
      spentUnits: 2_000_000_000n,
      baselineCreditedUnits: 1_000_000_000n,
      baselineKeyCreditedUnits: 1_000_000_000n,
      preSpendDepositUnits: 2_000_000_000n,
    }
    // 95% of 2e9 = 1.9e9 -> credited even if deposit snapshot lagged.
    const within95 = status({
      creditedUnits: "2900000000",
      keys: [
        {
          ...linkedKey(ALICE, {
            balance: "2000000000",
            spendable: "2000000000",
          }),
          creditedUnits: "2900000000",
        },
      ],
    })
    expect(evaluateSpendCredit(within95, spend)).toEqual({
      credited: true,
      creditedUnits: 1_900_000_000n,
      depositCleared: false,
    })

    // Small credit + cleared deposit with no uncredited balance -> credited.
    const partialCleared = status({
      creditedUnits: "2500000000",
      keys: [{ ...linkedKey(ALICE, null), creditedUnits: "2500000000" }],
    })
    expect(evaluateSpendCredit(partialCleared, spend)).toEqual({
      credited: true,
      creditedUnits: 1_500_000_000n,
      depositCleared: true,
    })

    // Another linked key credited while ALICE is unchanged -> not credited.
    const otherKeyCredited = status({
      creditedUnits: "3000000000",
      keys: [
        {
          ...linkedKey(ALICE, {
            balance: "2000000000",
            spendable: "2000000000",
          }),
          creditedUnits: "1000000000",
        },
        { ...linkedKey(BOB, null), creditedUnits: "2000000000" },
      ],
    })
    expect(evaluateSpendCredit(otherKeyCredited, spend)).toEqual({
      credited: false,
      creditedUnits: 0n,
      depositCleared: false,
    })
  })

  it("suppresses only the stale finalized deposit and expires after TTL or a larger mint", () => {
    const t0 = 1_700_000_000_000
    const spend = {
      keyAddress: ALICE,
      spentUnits: 2_180_899_698n,
      baselineCreditedUnits: 0n,
      baselineKeyCreditedUnits: 0n,
      preSpendDepositUnits: 2_180_899_698n,
      finalizedAt: t0,
    }
    const staleKey = linkedKey(ALICE, {
      balance: "2180899698",
      spendable: "2180899698",
    })
    expect(isStaleFinalizedDeposit(staleKey, spend, t0 + 10_000)).toBe(true)
    // After deposit was observed cleared, any later deposit is a new mint.
    expect(
      isStaleFinalizedDeposit(
        staleKey,
        { ...spend, depositSeenCleared: true },
        t0 + 10_000
      )
    ).toBe(false)
    // A strictly larger balance is a new mint and is not suppressed.
    const largerMint = linkedKey(ALICE, {
      balance: "5000000000",
      spendable: "5000000000",
    })
    expect(isStaleFinalizedDeposit(largerMint, spend, t0 + 10_000)).toBe(false)
    // Expired past TTL.
    expect(
      isStaleFinalizedDeposit(staleKey, spend, t0 + FINALIZED_SPEND_TTL_MS + 1)
    ).toBe(false)

    // sessionStorage round-trip and expiry.
    sessionStorage.clear()
    saveFinalizedSpend("user-1", spend)
    expect(loadFinalizedSpend("user-1", t0 + 1_000)).toEqual({
      ...spend,
      credited: false,
      depositSeenCleared: false,
    })
    expect(
      loadFinalizedSpend("user-1", t0 + FINALIZED_SPEND_TTL_MS + 1)
    ).toBeNull()
    clearFinalizedSpend("user-1")
  })

  it("exits promptly when aborted during the post-spend credit wait", async () => {
    const chain = fakeChain({ depositAfterMint: 1_990_000_000n })
    const controller = new AbortController()
    const d = deps(chain, {
      refresh: vi.fn(async () => status()),
      sleep: vi.fn(async (_ms, signal) => {
        controller.abort()
        expect(signal?.aborted).toBe(true)
      }),
    })
    const result = await payWithTao(
      { uid: "user-1", status: status(), account, amountRao: 1n },
      { signal: controller.signal },
      d
    )
    expect(result.credited).toBe(false)
    // Only 1 pre-spend + 1 post-spend refresh before abort stopped polling.
    expect(d.refresh).toHaveBeenCalledTimes(2)
  })
})

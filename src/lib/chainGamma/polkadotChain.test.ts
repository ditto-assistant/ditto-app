import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FINNEY_GENESIS } from "./chainCodec"
import { TX_DEADLINE_MS } from "./txWait"

// A fake @polkadot/api: no socket is opened and nothing is signed.
const fake = vi.hoisted(() => ({
  connect: vi.fn(),
  providerDisconnect: vi.fn(),
  create: vi.fn(),
  apiDisconnect: vi.fn(),
}))
vi.mock("@polkadot/api", () => ({
  WsProvider: class {
    connect = fake.connect
    disconnect = fake.providerDisconnect
  },
  ApiPromise: { create: fake.create },
}))
vi.mock("@polkadot/keyring", () => ({ Keyring: class {} }))

const { connectAlphaLock, connectChainGamma } = await import("./polkadotChain")

// Public dev addresses: //Alice as the payment key, //Dave as a validator.
const PAYMENT_KEY = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const VALIDATOR = "5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy"

const endpoint = {
  rpcUrl: "wss://entrypoint-finney.opentensor.ai:443",
  genesisHash: FINNEY_GENESIS,
  netuid: 118,
}

beforeEach(() => {
  fake.connect.mockReset().mockResolvedValue(undefined)
  fake.providerDisconnect.mockReset().mockResolvedValue(undefined)
  fake.apiDisconnect.mockReset().mockResolvedValue(undefined)
  fake.create.mockReset().mockResolvedValue({
    genesisHash: { toHex: () => FINNEY_GENESIS },
    disconnect: fake.apiDisconnect,
  })
})

it.each([
  { prior: null, eligible: true },
  { prior: { deposit: { balance: 123 }, spendable: 123 }, eligible: false },
  { prior: {}, eligible: false },
])(
  "checks the parent before using an included deposit ($prior)",
  async ({ prior, eligible }) => {
    const at = vi.fn(async (hash: string) => ({
      call: {
        gammaRuntimeApi: {
          getGammaDeposit: async () => ({
            toJSON: () =>
              hash === "parent"
                ? prior
                : { deposit: { balance: 456 }, spendable: 456 },
          }),
        },
      },
    }))
    fake.create.mockResolvedValue({
      genesisHash: { toHex: () => FINNEY_GENESIS },
      rpc: { chain: { getHeader: async () => ({ parentHash: "parent" }) } },
      at,
      disconnect: fake.apiDisconnect,
    })
    const chain = await connectChainGamma(endpoint)
    expect(await chain.deposit(PAYMENT_KEY, "mint")).toEqual(
      eligible ? { balance: 456n, spendable: 456n } : null
    )
    expect(at.mock.calls.flat()).toEqual(
      eligible ? ["parent", "mint"] : ["parent"]
    )
  }
)

describe("mint deadline", () => {
  afterEach(() => vi.useRealTimers())

  // A fake extrinsic whose signAndSend asks the signer, as @polkadot/api
  // does, then hears nothing back from the node.
  function withFakeMint(free = 1000000n, results: unknown[] = []) {
    const submitted = vi.fn()
    const signAndSend = vi.fn(
      async (
        _address: string,
        options: { signer: { signPayload(p: unknown): Promise<unknown> } },
        notify: (result: unknown) => void
      ) => {
        await options.signer.signPayload({ address: "5x" })
        submitted()
        results.forEach(notify)
        return () => undefined
      }
    )
    fake.create.mockResolvedValue({
      genesisHash: { toHex: () => FINNEY_GENESIS },
      disconnect: fake.apiDisconnect,
      query: {
        system: {
          account: { multi: async () => [{ data: { free, frozen: 1n } }] },
        },
      },
      consts: { balances: { existentialDeposit: 2n } },
      tx: {
        subtensorModule: {
          mintGamma: () => ({
            signAndSend,
            paymentInfo: async () => ({ partialFee: { toBigInt: () => 10n } }),
          }),
        },
      },
      registry: {},
      call: {},
    })
    return { submitted }
  }

  it("reports only successful inclusion and retraction while waiting for finality", async () => {
    const status = { isInBlock: true, asInBlock: { toHex: () => "0xblock" } }
    withFakeMint(1000000n, [
      { status, events: [] },
      {
        status,
        events: [{ event: { section: "system", method: "ExtrinsicSuccess" } }],
      },
      { status: { isRetracted: true } },
      {
        status: { isFinalized: true, asFinalized: { toHex: () => "0xfinal" } },
      },
    ])
    const chain = await connectChainGamma(endpoint)
    const onIncluded = vi.fn()
    expect(
      await chain.mint({
        coldkey: "5x",
        signer: {
          signPayload: vi.fn(async () => ({ id: 1, signature: "0x01" })),
        },
        hotkey: "5y",
        amountRao: 1n,
        minAmountOut: 1n,
        onIncluded,
      })
    ).toEqual({ blockHash: "0xfinal" })
    expect(onIncluded.mock.calls).toEqual([["0xblock"], [null]])
  })

  it("reserves the existential deposit and fee before asking for a signature", async () => {
    const { submitted } = withFakeMint(12n)
    const sign = vi.fn()
    await expect(mintWith(sign)).rejects.toMatchObject({
      code: "chain_gamma_insufficient_balance",
    })
    expect(sign).not.toHaveBeenCalled()
    expect(submitted).not.toHaveBeenCalled()
  })

  const mintWith = async (
    signPayload: () => Promise<{ id: number; signature: string }>
  ) => {
    const chain = await connectChainGamma(endpoint)
    return chain.mint({
      coldkey: "5x",
      signer: { signPayload },
      hotkey: "5y",
      amountRao: 1n,
      minAmountOut: 1n,
    })
  }

  it("says the payment may still land when the wallet signed in time", async () => {
    const { submitted } = withFakeMint()
    vi.useFakeTimers()
    const waiting = mintWith(async () => ({ id: 1, signature: "0x01" }))
    const settled = expect(waiting).rejects.toMatchObject({
      code: "chain_gamma_tx_pending",
    })
    await vi.advanceTimersByTimeAsync(TX_DEADLINE_MS)
    await settled
    expect(submitted).toHaveBeenCalled()
  })

  it("says nothing was sent, and sends nothing, when the wallet answers too late", async () => {
    const { submitted } = withFakeMint()
    vi.useFakeTimers()
    let approve: (value: { id: number; signature: string }) => void = () =>
      undefined
    const waiting = mintWith(
      () =>
        new Promise((resolve) => {
          approve = resolve
        })
    )
    const settled = expect(waiting).rejects.toMatchObject({
      code: "chain_gamma_wallet_timeout",
    })
    await vi.advanceTimersByTimeAsync(TX_DEADLINE_MS)
    await settled
    approve({ id: 1, signature: "0x01" })
    await vi.advanceTimersByTimeAsync(0)
    expect(submitted).not.toHaveBeenCalled()
  })
})

describe("stake calls", () => {
  it("sends mint_gamma_with_stake with v497 argument order and reads stake", async () => {
    const signAndSend = vi.fn(async () => () => undefined)
    let free = 0n
    const mintGammaWithStake = vi.fn(() => ({
      signAndSend,
      paymentInfo: async () => ({ partialFee: { toBigInt: () => 10n } }),
    }))
    const getStakeInfoForColdkey = vi.fn(async () => ({
      toJSON: () => [
        { hotkey: VALIDATOR, coldkey: "5c", netuid: 118, stake: 7_000_000_000 },
        { hotkey: VALIDATOR, coldkey: "5c", netuid: 3, stake: 1 },
      ],
    }))
    fake.create.mockResolvedValue({
      genesisHash: { toHex: () => FINNEY_GENESIS },
      disconnect: fake.apiDisconnect,
      query: {
        system: {
          account: { multi: async () => [{ data: { free, frozen: 0n } }] },
        },
      },
      consts: { balances: { existentialDeposit: 2n } },
      tx: { subtensorModule: { mintGammaWithStake } },
      registry: {},
      call: { stakeInfoRuntimeApi: { getStakeInfoForColdkey } },
    })
    const chain = await connectChainGamma(endpoint)
    await expect(chain.stakePositions("5coldkey", [])).resolves.toEqual([
      { hotkey: VALIDATOR, alphaUnits: 7_000_000_000n },
    ])
    expect(getStakeInfoForColdkey).toHaveBeenCalledWith("5coldkey")
    await expect(
      chain.mintWithStake({
        coldkey: "5coldkey",
        signer: { signPayload: vi.fn() },
        hotkey: PAYMENT_KEY,
        originHotkey: VALIDATOR,
        amountAlpha: 1n,
        minAmountOut: 1n,
      })
    ).rejects.toMatchObject({ code: "chain_gamma_insufficient_balance" })
    expect(signAndSend).not.toHaveBeenCalled()
    mintGammaWithStake.mockClear()
    free = 12n
    void chain.mintWithStake({
      coldkey: "5coldkey",
      signer: { signPayload: vi.fn() },
      hotkey: PAYMENT_KEY,
      originHotkey: VALIDATOR,
      amountAlpha: 7_000_000_000n,
      minAmountOut: 6_000_000n,
    })
    expect(mintGammaWithStake).toHaveBeenCalledWith(
      VALIDATOR,
      PAYMENT_KEY,
      118,
      7_000_000_000n,
      6_000_000n,
      null
    )
    // The payment key can never be the origin.
    await expect(
      chain.mintWithStake({
        coldkey: "5coldkey",
        signer: { signPayload: vi.fn() },
        hotkey: PAYMENT_KEY,
        originHotkey: PAYMENT_KEY,
        amountAlpha: 1n,
        minAmountOut: 1n,
      })
    ).rejects.toMatchObject({ code: "chain_gamma_stake_origin_invalid" })
    expect(mintGammaWithStake).toHaveBeenCalledTimes(1)
  })
})

describe("connectChainGamma", () => {
  it("reads a refused socket as unavailable and closes the provider", async () => {
    fake.connect.mockRejectedValue(new Error("ECONNREFUSED"))
    await expect(connectChainGamma(endpoint)).rejects.toMatchObject({
      code: "chain_gamma_unavailable",
    })
    expect(fake.providerDisconnect).toHaveBeenCalled()
    expect(fake.create).not.toHaveBeenCalled()
  })

  it("reads a failed API handshake as unavailable and closes the provider", async () => {
    fake.create.mockRejectedValue(new Error("handshake"))
    await expect(connectChainGamma(endpoint)).rejects.toMatchObject({
      code: "chain_gamma_unavailable",
    })
    expect(fake.providerDisconnect).toHaveBeenCalled()
  })

  it("disconnects from a node on another chain", async () => {
    fake.create.mockResolvedValue({
      genesisHash: { toHex: () => `0x${"11".repeat(32)}` },
      disconnect: fake.apiDisconnect,
    })
    await expect(connectChainGamma(endpoint)).rejects.toMatchObject({
      code: "chain_gamma_wrong_chain",
    })
    expect(fake.apiDisconnect).toHaveBeenCalled()
  })

  it("never dials an untrusted host", async () => {
    await expect(
      connectChainGamma({ ...endpoint, rpcUrl: "wss://evil.example:443" })
    ).rejects.toMatchObject({ code: "chain_gamma_rpc_untrusted" })
    expect(fake.connect).not.toHaveBeenCalled()
  })
})

describe("alpha lock", () => {
  const FEE = 1_000n

  function fakeLockApi(
    options: { free?: bigint; lock?: unknown; decaying?: boolean | null } = {}
  ) {
    const batched = Promise.withResolvers<unknown[]>()
    const signAndSend = vi.fn()
    const json = (value: unknown) => async () => ({ toJSON: () => value })
    fake.create.mockResolvedValue({
      genesisHash: { toHex: () => FINNEY_GENESIS },
      disconnect: fake.apiDisconnect,
      consts: { balances: { existentialDeposit: 500n } },
      query: {
        system: {
          account: {
            multi: async () => [
              { data: { free: options.free ?? 1_000_000n, frozen: 0n } },
            ],
          },
        },
      },
      rpc: {
        chain: {
          getHeader: async () => ({
            hash: "head",
            number: { toNumber: () => 1_100 },
          }),
        },
      },
      at: async () => ({
        query: {
          subtensorModule: {
            lock: json(options.lock ?? null),
            decayingLock: json(options.decaying ?? null),
            unlockRate: json(100),
          },
        },
      }),
      tx: {
        utility: {
          batchAll: (calls: unknown[]) => {
            batched.resolve(calls)
            return {
              signAndSend,
              paymentInfo: async () => ({
                partialFee: { toBigInt: () => FEE },
              }),
            }
          },
        },
        subtensorModule: {
          lockStake: (...args: unknown[]) => ["lockStake", ...args],
          setPerpetualLock: (...args: unknown[]) => [
            "setPerpetualLock",
            ...args,
          ],
        },
      },
    })
    return { batched: batched.promise, signAndSend }
  }

  const input = (addUnits: bigint) => ({
    coldkey: PAYMENT_KEY,
    signer: { signPayload: vi.fn() } as never,
    hotkey: VALIDATOR,
    addUnits,
  })

  it.each([
    {
      addUnits: 5n,
      calls: [
        ["lockStake", VALIDATOR, 118, 5n],
        ["setPerpetualLock", 118, true],
      ],
    },
    // Nothing to add: only stop the existing lock from unlocking.
    { addUnits: 0n, calls: [["setPerpetualLock", 118, true]] },
  ])("asks for one signature ($addUnits)", async ({ addUnits, calls }) => {
    const { batched } = fakeLockApi()
    const chain = await connectAlphaLock(endpoint)
    void chain.lock(input(addUnits)).catch(() => undefined)
    expect(await batched).toEqual(calls)
  })

  it("never asks the wallet when it can't pay the network fee", async () => {
    const { signAndSend } = fakeLockApi({ free: 500n + FEE - 1n })
    const chain = await connectAlphaLock(endpoint)
    await expect(chain.lock(input(5n))).rejects.toMatchObject({
      code: "chain_gamma_insufficient_balance",
    })
    expect(signAndSend).not.toHaveBeenCalled()
  })

  // Same rule as the backend: mass * exp(-blocks / rate) unless permanent.
  it.each([
    { name: "no lock", lock: null, decaying: null, want: 0n },
    {
      name: "a permanent lock",
      lock: { lockedMass: "0x2ba7def3000", lastUpdate: 1_000 },
      decaying: false,
      want: 3_000_000_000_000n,
    },
    {
      name: "a lock that is unlocking",
      lock: { lockedMass: 1_000_000, lastUpdate: 1_000 },
      decaying: null,
      want: 367_879n,
    },
  ])("reads $name", async ({ lock, decaying, want }) => {
    fakeLockApi({ lock, decaying })
    const chain = await connectAlphaLock(endpoint)
    expect(await chain.lockedUnits(PAYMENT_KEY, VALIDATOR)).toBe(want)
  })

  it("doesn't call a node that can't read stake an empty wallet", async () => {
    fake.create.mockResolvedValue({
      genesisHash: { toHex: () => FINNEY_GENESIS },
      call: {},
      disconnect: fake.apiDisconnect,
    })
    const chain = await connectAlphaLock(endpoint)
    await expect(chain.stakedUnits(PAYMENT_KEY)).rejects.toMatchObject({
      code: "chain_gamma_unavailable",
    })
  })

  it("refuses to guess at a lock it can't read", async () => {
    fakeLockApi({ lock: { amount: 5 } })
    const chain = await connectAlphaLock(endpoint)
    await expect(
      chain.lockedUnits(PAYMENT_KEY, VALIDATOR)
    ).rejects.toMatchObject({ code: "chain_gamma_unavailable" })
  })
})

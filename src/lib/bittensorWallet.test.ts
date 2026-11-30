import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  connectWallets,
  connectWalletSource,
  listInjectedWallets,
  normalizeSignature,
  publicKeyHex,
  resetWalletConnections,
  sameWalletKey,
  shortAddress,
  signWithWallet,
  utf8ToHex,
  walletDisplayName,
  WalletError,
  walletTransactionSigner,
  watchInjectedWallets,
} from "./bittensorWallet"

// Substrate development keys (//Alice, //Bob): public test vectors, never funds.
const ALICE = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"
const ALICE_POLKADOT = "15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5"
const ALICE_KEY =
  "d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d"
const BOB = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"
const SIG = `0x${"ab".repeat(64)}`

type Ext = {
  enable: ReturnType<typeof vi.fn>
  accounts: ReturnType<typeof vi.fn>
  signRaw?: ReturnType<typeof vi.fn>
}

function extension(
  accounts: { address: string; name?: string; type?: string }[],
  options: { reject?: boolean; signRaw?: ReturnType<typeof vi.fn> | null } = {}
): Ext {
  const get = vi.fn(async () => accounts)
  const signRaw =
    options.signRaw === null
      ? undefined
      : (options.signRaw ?? vi.fn(async () => ({ id: 1, signature: SIG })))
  const enable = vi.fn(async () => {
    if (options.reject) throw new Error("Rejected by user")
    return { accounts: { get }, signer: { signRaw } }
  })
  return { enable, accounts: get, signRaw }
}

function install(extensions: Record<string, Ext>) {
  window.injectedWeb3 = Object.fromEntries(
    Object.entries(extensions).map(([key, ext]) => [
      key,
      { enable: ext.enable, version: "1" },
    ])
  ) as unknown as NonNullable<Window["injectedWeb3"]>
}

describe("bittensorWallet", () => {
  beforeEach(() => resetWalletConnections())
  afterEach(() => {
    delete window.injectedWeb3
  })

  it("lists sr25519/ed25519 accounts from every wallet, once each", async () => {
    const talisman = extension([
      { address: ALICE, name: "Main coldkey", type: "sr25519" },
      { address: "0x1234", name: "EVM", type: "ethereum" },
    ])
    const polkadot = extension([
      // Same key written with Polkadot's prefix: offered once.
      { address: ALICE_POLKADOT, name: "Alice again" },
      { address: BOB, type: "ed25519" },
    ])
    install({ talisman, "polkadot-js": polkadot })

    const accounts = await connectWallets({ waitMs: 0 })

    expect(talisman.enable).toHaveBeenCalledWith("Ditto")
    expect(accounts).toEqual([
      {
        address: ALICE,
        name: "Main coldkey",
        source: "talisman",
        cryptoType: "sr25519",
      },
      {
        address: BOB,
        name: shortAddress(BOB),
        source: "polkadot-js",
        cryptoType: "ed25519",
      },
    ])
  })

  it("says there is no wallet when nothing is injected", async () => {
    await expect(connectWallets({ waitMs: 0 })).rejects.toMatchObject({
      code: "bittensor_wallet_no_extension",
    })
  })

  it("reports a declined connection only when every wallet declines", async () => {
    install({ talisman: extension([{ address: ALICE }], { reject: true }) })
    await expect(connectWallets({ waitMs: 0 })).rejects.toMatchObject({
      kind: "rejected",
    })

    resetWalletConnections()
    install({
      talisman: extension([{ address: ALICE }], { reject: true }),
      subwallet: extension([{ address: BOB }]),
    })
    const accounts = await connectWallets({ waitMs: 0 })
    expect(accounts.map((a) => a.source)).toEqual(["subwallet"])
  })

  it("says no coldkey when wallets share only unusable accounts", async () => {
    install({ talisman: extension([{ address: "0xabc", type: "ethereum" }]) })
    await expect(connectWallets({ waitMs: 0 })).rejects.toMatchObject({
      kind: "no_accounts",
    })
  })

  it("signs the exact UTF-8 bytes of the challenge as raw bytes", async () => {
    const talisman = extension([{ address: ALICE }])
    install({ talisman })
    const [account] = await connectWallets({ waitMs: 0 })
    const message = "heyditto.ai wants you to sign in: nonce ä1 ✓"

    const signature = await signWithWallet(account!, message)

    expect(signature).toBe(SIG)
    expect(talisman.signRaw).toHaveBeenCalledWith({
      address: ALICE,
      data: utf8ToHex(message),
      type: "bytes",
    })
    const bytes = new TextEncoder().encode(message)
    expect(utf8ToHex(message)).toBe(`0x${Buffer.from(bytes).toString("hex")}`)
  })

  it("maps a declined signature and a signer-less wallet to wallet errors", async () => {
    install({
      talisman: extension([{ address: ALICE }], {
        signRaw: vi.fn(async () => {
          throw new Error("Cancelled")
        }),
      }),
    })
    const [account] = await connectWallets({ waitMs: 0 })
    const declined = await signWithWallet(account!, "m").catch((e) => e)
    expect(declined).toBeInstanceOf(WalletError)
    expect(declined.code).toBe("bittensor_wallet_rejected")

    resetWalletConnections()
    install({ talisman: extension([{ address: ALICE }], { signRaw: null }) })
    const [again] = await connectWallets({ waitMs: 0 })
    await expect(signWithWallet(again!, "m")).rejects.toMatchObject({
      kind: "unsupported",
    })
  })

  it("calls a wallet that injects no signer unsupported, not a crash", async () => {
    // enable() succeeds and lists accounts, but there is no signer object.
    window.injectedWeb3 = {
      bare: {
        enable: vi.fn(async () => ({
          accounts: { get: vi.fn(async () => [{ address: ALICE }]) },
        })),
        version: "1",
      },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    const [account] = await connectWallets({ waitMs: 0 })
    const failure = await signWithWallet(account!, "m").catch((e) => e)
    expect(failure).toBeInstanceOf(WalletError)
    expect(failure.code).toBe("bittensor_wallet_unsupported")
  })

  it("normalizes signatures to bare 64-byte 0x hex", () => {
    const bare = "cd".repeat(64)
    expect(normalizeSignature(bare)).toBe(`0x${bare}`)
    expect(normalizeSignature(`0x${bare.toUpperCase()}`)).toBe(`0x${bare}`)
    // MultiSignature-prefixed (0x01 sr25519) is stripped to the 64 bytes.
    expect(normalizeSignature(`0x01${bare}`)).toBe(`0x${bare}`)
    expect(normalizeSignature("0x1234")).toBeNull()
    expect(normalizeSignature(`0x02${bare}`)).toBeNull()
  })

  it("matches one key across SS58 network prefixes", () => {
    expect(publicKeyHex(ALICE)).toBe(ALICE_KEY)
    expect(publicKeyHex(ALICE_POLKADOT)).toBe(ALICE_KEY)
    expect(sameWalletKey(ALICE, ALICE_POLKADOT)).toBe(true)
    expect(sameWalletKey(ALICE, BOB)).toBe(false)
    expect(publicKeyHex("not-an-address")).toBeNull()
  })

  describe("walletTransactionSigner", () => {
    const account = {
      address: ALICE,
      name: "Alice",
      source: "talisman",
      cryptoType: "sr25519" as const,
    }
    function withSignPayload(signPayload?: ReturnType<typeof vi.fn>) {
      const enable = vi.fn(async () => ({
        accounts: { get: vi.fn(async () => []) },
        signer: { signPayload },
      }))
      window.injectedWeb3 = {
        talisman: { enable, version: "1" },
      } as unknown as NonNullable<Window["injectedWeb3"]>
    }

    it("passes the payload to the extension and returns its signature", async () => {
      const signPayload = vi.fn(async () => ({ id: 7, signature: SIG }))
      withSignPayload(signPayload)
      const signer = await walletTransactionSigner(account)
      const payload = { address: ALICE, method: "0x0700", nonce: "0x00" }
      await expect(signer.signPayload(payload)).resolves.toEqual({
        id: 7,
        signature: SIG,
      })
      expect(signPayload).toHaveBeenCalledWith(payload)
    })

    it("refuses an extension without signPayload", async () => {
      withSignPayload(undefined)
      await expect(walletTransactionSigner(account)).rejects.toMatchObject({
        kind: "unsupported",
      })
    })

    it("never signs for another address", async () => {
      const signPayload = vi.fn(async () => ({ id: 1, signature: SIG }))
      withSignPayload(signPayload)
      const signer = await walletTransactionSigner(account)
      await expect(signer.signPayload({ address: BOB })).rejects.toBeInstanceOf(
        WalletError
      )
      expect(signPayload).not.toHaveBeenCalled()
    })

    it("reads a decline as rejected", async () => {
      withSignPayload(
        vi.fn(async () => {
          throw new Error("Cancelled")
        })
      )
      const signer = await walletTransactionSigner(account)
      await expect(
        signer.signPayload({ address: ALICE })
      ).rejects.toMatchObject({ kind: "rejected" })
    })
  })

  it("passively detects Substrate extensions with Taostats prioritized without calling enable()", () => {
    const polkadot = extension([{ address: ALICE }])
    const taostats = extension([{ address: BOB }])
    const talisman = extension([{ address: ALICE }])
    install({
      "polkadot-js": polkadot,
      talisman,
      taostats,
      "custom-tao": extension([{ address: ALICE }]),
    })

    const wallets = listInjectedWallets()

    expect(wallets).toEqual([
      { source: "taostats", name: "Taostats" },
      { source: "talisman", name: "Talisman" },
      { source: "polkadot-js", name: "Polkadot.js" },
      { source: "custom-tao", name: "Custom Tao" },
    ])
    expect(polkadot.enable).not.toHaveBeenCalled()
    expect(taostats.enable).not.toHaveBeenCalled()
    expect(talisman.enable).not.toHaveBeenCalled()
    expect(walletDisplayName("crucible-wallet")).toBe("Crucible")
    expect(walletDisplayName("subwallet-js")).toBe("SubWallet")
  })

  it("watches for late-injecting extensions without calling enable()", async () => {
    vi.useFakeTimers()
    try {
      const seen: string[][] = []
      const stop = watchInjectedWallets(
        (wallets) => seen.push(wallets.map((w) => w.source)),
        { delaysMs: [50, 200] }
      )
      expect(seen).toEqual([[]])

      const taostats = extension([{ address: ALICE }])
      install({ taostats })
      await vi.advanceTimersByTimeAsync(60)

      expect(seen).toEqual([[], ["taostats"]])
      expect(taostats.enable).not.toHaveBeenCalled()
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it("connectWalletSource connects only the chosen extension", async () => {
    const taostats = extension([{ address: ALICE, name: "TAO Coldkey" }])
    const talisman = extension([{ address: BOB, name: "Talisman Key" }])
    install({ taostats, talisman })

    const accounts = await connectWalletSource("taostats")

    expect(accounts).toEqual([
      {
        address: ALICE,
        name: "TAO Coldkey",
        source: "taostats",
        cryptoType: "sr25519",
      },
    ])
    expect(taostats.enable).toHaveBeenCalledWith("Ditto")
    expect(talisman.enable).not.toHaveBeenCalled()
  })

  it("watches for wallets injected after the initial delay window and stops on cleanup", async () => {
    vi.useFakeTimers()
    try {
      const seen: string[][] = []
      const stop = watchInjectedWallets(
        (wallets) => seen.push(wallets.map((w) => w.source)),
        { delaysMs: [50], pollIntervalMs: 500 }
      )
      await vi.advanceTimersByTimeAsync(100)
      expect(seen).toEqual([[]])

      install({ taostats: extension([{ address: ALICE }]) })
      await vi.advanceTimersByTimeAsync(500)
      expect(seen).toEqual([[], ["taostats"]])

      stop()
      install({
        taostats: extension([{ address: ALICE }]),
        talisman: extension([{ address: BOB }]),
      })
      await vi.advanceTimersByTimeAsync(2000)
      expect(seen).toEqual([[], ["taostats"]])
    } finally {
      vi.useRealTimers()
    }
  })

  it("distinguishes user rejection from extension runtime errors in connectWalletSource", async () => {
    install({
      taostats: extension([{ address: ALICE }], { reject: true }),
    })
    await expect(connectWalletSource("taostats")).rejects.toMatchObject({
      kind: "rejected",
      code: "bittensor_wallet_rejected",
    })

    resetWalletConnections()
    window.injectedWeb3 = {
      taostats: {
        enable: vi.fn(async () => {
          throw new Error(
            "The message port closed before a response was received."
          )
        }),
        version: "1",
      },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    await expect(connectWalletSource("taostats")).rejects.toMatchObject({
      kind: "connect_failed",
      code: "bittensor_wallet_connect_failed",
    })
  })

  it("ignores Object.prototype keys in walletDisplayName and reports stale selection as connect_failed", async () => {
    expect(walletDisplayName("constructor")).toBe("Constructor")
    expect(walletDisplayName("toString")).toBe("ToString")

    install({ talisman: extension([{ address: ALICE }]) })
    await expect(connectWalletSource("taostats")).rejects.toMatchObject({
      kind: "connect_failed",
      code: "bittensor_wallet_connect_failed",
    })
    await expect(
      connectWallets({ sources: ["taostats"] })
    ).rejects.toMatchObject({
      kind: "connect_failed",
      code: "bittensor_wallet_connect_failed",
    })
  })

  it("classifies plain-object rejections as rejected and mixed runtime+empty failures as connect_failed", async () => {
    window.injectedWeb3 = {
      taostats: {
        enable: vi.fn(async () => {
          throw { message: "User cancelled" }
        }),
        version: "1",
      },
    } as unknown as NonNullable<Window["injectedWeb3"]>
    await expect(connectWalletSource("taostats")).rejects.toMatchObject({
      kind: "rejected",
      code: "bittensor_wallet_rejected",
    })

    resetWalletConnections()
    window.injectedWeb3 = {
      taostats: {
        enable: vi.fn(async () => {
          throw new Error(
            "The message port closed before a response was received."
          )
        }),
        version: "1",
      },
      talisman: extension([]),
    } as unknown as NonNullable<Window["injectedWeb3"]>
    await expect(connectWallets({ waitMs: 0 })).rejects.toMatchObject({
      kind: "connect_failed",
      code: "bittensor_wallet_connect_failed",
    })
  })

  it("recognizes Crucible Wallet by friendly name and orders it near the top", () => {
    install({
      "polkadot-js": extension([{ address: ALICE }]),
      "crucible-wallet": extension([{ address: BOB }]),
    })
    expect(walletDisplayName("crucible-wallet")).toBe("Crucible")
    expect(listInjectedWallets().map((w) => w.source)).toEqual([
      "crucible-wallet",
      "polkadot-js",
    ])
  })
})

/**
 * The real Pay with TAO chain adapter (DITTO-2803) over `@polkadot/api`.
 * Only `payment.ts` imports this module, and only with `import()`, so the
 * library stays out of the main bundle until someone uses the card.
 *
 * It signs nothing itself: a mint is signed by the person's wallet
 * extension (their coldkey) and a spend by the browser's payment key.
 */
import { ApiPromise, type SubmittableResult, WsProvider } from "@polkadot/api"
import { Keyring } from "@polkadot/keyring"
import type { Signer, SubmittableExtrinsic } from "@polkadot/api/types"
import {
  assertGenesis,
  ChainGammaError,
  depositFromJSON,
  mintGammaArgs,
  mintGammaWithStakeArgs,
  quoteGammaFromJSON,
  stakePositionsFromJSON,
  trustedRpcUrl,
} from "./chainCodec"
import type { AlphaLockChain } from "@/lib/alphaLock"
import type { ChainEndpoint, ChainGammaChain } from "./payment"
import { sendUntilFinalized } from "./txWait"
import type { WalletTransactionSigner } from "@/lib/bittensorWallet"

/** A runtime API result; only its codec JSON is read. */
type RuntimeCall = (...args: unknown[]) => Promise<{ toJSON(): unknown }>

function runtimeCall(
  api: Pick<ApiPromise, "call">,
  name: string
): RuntimeCall | undefined {
  const section = (api.call as unknown as Record<string, unknown>)[
    "gammaRuntimeApi"
  ] as Record<string, RuntimeCall | undefined> | undefined
  return section?.[name]
}

function subtensorTx(
  api: ApiPromise,
  name:
    | "mintGamma"
    | "mintGammaWithStake"
    | "spendGamma"
    | "lockStake"
    | "setPerpetualLock"
): (...args: unknown[]) => SubmittableExtrinsic<"promise"> {
  const fn = api.tx["subtensorModule"]?.[name]
  if (typeof fn !== "function") {
    throw new ChainGammaError("chain_gamma_unavailable", `no ${name} call`)
  }
  return fn as unknown as (
    ...args: unknown[]
  ) => SubmittableExtrinsic<"promise">
}

function failureName(api: ApiPromise, result: SubmittableResult): string {
  const error = result.dispatchError
  if (!error) return "unknown"
  if (error.isModule) {
    try {
      const meta = api.registry.findMetaError(error.asModule)
      return `${meta.section}.${meta.name}`
    } catch {
      return "module error"
    }
  }
  return error.type
}

/**
 * Sends an extrinsic the person's wallet (their coldkey) signs, until it is
 * finalized. An approval that arrives after the deadline must not send: the
 * card has already told the person nothing went out.
 */
function sendSignedByWallet(
  api: ApiPromise,
  tx: SubmittableExtrinsic<"promise">,
  input: {
    coldkey: string
    signer: WalletTransactionSigner
    onSigned?: () => void
    onIncluded?: (blockHash: string | null) => void
  },
  onSubmitted: ((hash?: string) => void) | undefined,
  funding: "tao" | "stake" = "tao"
): Promise<{ blockHash: string }> {
  return sendUntilFinalized<SubmittableResult>(
    (callback, deadline) => {
      const signer: WalletTransactionSigner = {
        async signPayload(payload) {
          if (deadline.expired()) {
            throw new ChainGammaError("chain_gamma_wallet_timeout")
          }
          const signed = await input.signer.signPayload(payload)
          // Expired while the wallet was open: the timeout already said
          // nothing was sent, so this signature is dropped unsubmitted.
          if (deadline.expired()) {
            throw new ChainGammaError("chain_gamma_wallet_timeout")
          }
          // From here a timeout means "may still land", never "nothing
          // was sent" (same tick as the check above, so no gap).
          input.onSigned?.()
          deadline.markSigned()
          return signed
        },
      }
      return tx.signAndSend(
        input.coldkey,
        { signer: signer as unknown as Signer },
        (result) => {
          callback(result)
          if (!input.onIncluded) return
          if (result.status.isRetracted) input.onIncluded(null)
          if (
            result.status.isInBlock &&
            !result.dispatchError &&
            result.events.some(
              ({ event }) =>
                event.section === "system" &&
                event.method === "ExtrinsicSuccess"
            )
          ) {
            input.onIncluded(result.status.asInBlock.toHex())
          }
        }
      )
    },
    {
      funding,
      onSubmitted,
      describeFailure: (result) => failureName(api, result),
    }
  )
}

/** Connects to a trusted node on the expected chain, or throws. */
async function openApi(endpoint: ChainEndpoint): Promise<ApiPromise> {
  const url = trustedRpcUrl(endpoint.rpcUrl)
  // Any failure to reach the node (refused socket, DNS, a handshake that
  // never completes) is "unavailable" to callers, and leaves no open
  // socket behind.
  let provider: WsProvider | undefined
  let api: ApiPromise
  try {
    provider = new WsProvider(url, false)
    await provider.connect()
    api = await ApiPromise.create({
      provider,
      noInitWarn: true,
      throwOnConnect: true,
    })
  } catch {
    await provider?.disconnect().catch(() => undefined)
    throw new ChainGammaError("chain_gamma_unavailable")
  }
  try {
    assertGenesis(api.genesisHash.toHex(), endpoint.genesisHash)
  } catch (error) {
    await api.disconnect().catch(() => undefined)
    throw error
  }
  return api
}

/** Null when the node cannot say, which is not the same as no stake. */
async function readStakePositions(
  api: ApiPromise,
  coldkey: string,
  netuid: number,
  excludeHotkeys: readonly string[]
) {
  const section = (api.call as unknown as Record<string, unknown>)[
    "stakeInfoRuntimeApi"
  ] as Record<string, RuntimeCall | undefined> | undefined
  const call = section?.["getStakeInfoForColdkey"]
  if (!call) return null
  return stakePositionsFromJSON(
    (await call(coldkey)).toJSON(),
    netuid,
    excludeHotkeys
  )
}

/** The TAO each address can spend: free, less what is frozen or must stay. */
async function freeBalances(api: ApiPromise, addresses: string[]) {
  const accounts = await api.query.system.account.multi(addresses)
  const minimum = BigInt(api.consts.balances.existentialDeposit.toString())
  const result = new Map<string, bigint>()
  accounts.forEach((account, index) => {
    const { free, frozen } = (
      account as unknown as { data: { free: bigint; frozen: bigint } }
    ).data
    const locked = BigInt(frozen)
    const available = BigInt(free) - (locked > minimum ? locked : minimum)
    result.set(addresses[index], available > 0n ? available : 0n)
  })
  return result
}

/** Throws unless the coldkey can pay `amountRao` and the network fee. */
async function requireFunds(
  api: ApiPromise,
  tx: SubmittableExtrinsic<"promise">,
  coldkey: string,
  amountRao: bigint
) {
  // Recheck at signing time. The list can be stale and excludes network fees.
  const [wallets, fee] = await Promise.all([
    freeBalances(api, [coldkey]),
    tx.paymentInfo(coldkey),
  ]).catch(() => {
    throw new ChainGammaError("chain_gamma_unavailable")
  })
  const available = wallets.get(coldkey)
  if (available === undefined)
    throw new ChainGammaError("chain_gamma_unavailable")
  if (available < amountRao + fee.partialFee.toBigInt()) {
    throw new ChainGammaError("chain_gamma_insufficient_balance")
  }
}

const storageUnits = (value: unknown): bigint => {
  // JSON holds small integers as numbers and larger ones as hex strings.
  if (typeof value === "number" || typeof value === "string")
    return BigInt(value)
  throw new ChainGammaError("chain_gamma_unavailable", "unknown lock layout")
}

/**
 * What the coldkey still has locked to the hotkey, at one block. Mirrors the
 * backend's subtensor.AlphaLockAt. A layout it does not know is an error:
 * guessing "nothing locked" would lock too much.
 */
async function readLockedUnits(
  api: ApiPromise,
  coldkey: string,
  netuid: number,
  hotkey: string
): Promise<bigint> {
  const header = await api.rpc.chain.getHeader()
  const query = (await api.at(header.hash)).query["subtensorModule"]
  if (!query?.["lock"] || !query["decayingLock"] || !query["unlockRate"])
    throw new ChainGammaError("chain_gamma_unavailable", "no lock storage")
  const [state, decaying, rate] = await Promise.all([
    query["lock"](coldkey, netuid, hotkey),
    query["decayingLock"](coldkey, netuid),
    query["unlockRate"](),
  ])
  const lock = state.toJSON() as Record<string, unknown> | null
  if (lock === null) return 0n
  const mass = storageUnits(lock["lockedMass"])
  if (mass === 0n || decaying.toJSON() === false) return mass
  const blocks =
    header.number.toNumber() - Number(storageUnits(lock["lastUpdate"]))
  const left = BigInt(
    Math.floor(
      Number(mass) * Math.exp(-blocks / Number(storageUnits(rate.toJSON())))
    )
  )
  return left < mass ? left : mass
}

/**
 * The chain adapter for Lock to subscribe (DITTO-5006). The person's coldkey
 * signs; the alpha never leaves their wallet.
 */
export async function connectAlphaLock(
  endpoint: ChainEndpoint
): Promise<AlphaLockChain> {
  const api = await openApi(endpoint)
  const netuid = endpoint.netuid
  return {
    async stakedUnits(coldkey) {
      const positions = await readStakePositions(api, coldkey, netuid, [])
      if (!positions)
        throw new ChainGammaError("chain_gamma_unavailable", "no stake info")
      return positions.reduce((sum, p) => sum + p.alphaUnits, 0n)
    },
    lockedUnits: (coldkey, hotkey) =>
      readLockedUnits(api, coldkey, netuid, hotkey),
    async lock(input, onSubmitted) {
      // A new lock unlocks over time unless the coldkey says otherwise, so
      // both calls go in one signature: either both happen or neither does.
      const calls = [
        ...(input.addUnits > 0n
          ? [
              subtensorTx(api, "lockStake")(
                input.hotkey,
                netuid,
                input.addUnits
              ),
            ]
          : []),
        subtensorTx(api, "setPerpetualLock")(netuid, true),
      ]
      const batchAll = api.tx["utility"]?.["batchAll"]
      if (typeof batchAll !== "function") {
        throw new ChainGammaError("chain_gamma_unavailable", "no batchAll call")
      }
      const tx = batchAll(calls) as SubmittableExtrinsic<"promise">
      await requireFunds(api, tx, input.coldkey, 0n)
      return sendSignedByWallet(api, tx, input, onSubmitted, "stake")
    },
    async disconnect() {
      await api.disconnect().catch(() => undefined)
    },
  }
}

export async function connectChainGamma(
  endpoint: ChainEndpoint
): Promise<ChainGammaChain> {
  const api = await openApi(endpoint)
  const netuid = endpoint.netuid

  const balances = (addresses: string[]) => freeBalances(api, addresses)
  const checkFunds = (
    tx: SubmittableExtrinsic<"promise">,
    coldkey: string,
    amountRao: bigint
  ) => requireFunds(api, tx, coldkey, amountRao)

  return {
    // Fixed-width call fields. Use the selected signer for nonce sizing and
    // placeholders for the fee query only, before a payment key exists.
    async mintFee(coldkey, mode) {
      const tx =
        mode === "tao"
          ? subtensorTx(api, "mintGamma")(coldkey, netuid, 1n, 1n, null)
          : subtensorTx(api, "mintGammaWithStake")(
              coldkey,
              coldkey,
              netuid,
              1n,
              1n,
              null
            )
      return (await tx.paymentInfo(coldkey)).partialFee.toBigInt()
    },
    balances,
    async quote(amountRao) {
      // The backend quote comes first (payment.ts); this is its fallback.
      const call = runtimeCall(api, "simMintGamma")
      if (!call) {
        throw new ChainGammaError("chain_gamma_quote_failed", "no runtime API")
      }
      return quoteGammaFromJSON((await call(netuid, amountRao)).toJSON())
    },

    async deposit(hotkey, blockHash) {
      // A spend can outlive a retracted mint. Only pipeline from an
      // explicitly empty parent, never from an unreadable prior deposit.
      if (blockHash) {
        const header = await api.rpc.chain.getHeader(blockHash)
        const before = runtimeCall(
          await api.at(header.parentHash),
          "getGammaDeposit"
        )
        if (!before) return null
        const prior = (await before(netuid, hotkey)).toJSON()
        if (prior !== null && depositFromJSON(prior)?.balance !== 0n)
          return null
      }
      const call = runtimeCall(
        blockHash ? await api.at(blockHash) : api,
        "getGammaDeposit"
      )
      if (!call) return null
      return depositFromJSON((await call(netuid, hotkey)).toJSON())
    },

    async mint(input, onSubmitted) {
      const tx = subtensorTx(
        api,
        "mintGamma"
      )(
        ...mintGammaArgs({
          hotkey: input.hotkey,
          netuid,
          amountRao: input.amountRao,
          minAmountOut: input.minAmountOut,
        })
      )
      await checkFunds(tx, input.coldkey, input.amountRao)
      return sendSignedByWallet(api, tx, input, onSubmitted)
    },

    async quoteWithStake(amountAlpha) {
      // The backend quote comes first (payment.ts); this is its fallback.
      const call = runtimeCall(api, "simMintGammaWithStake")
      if (!call) {
        throw new ChainGammaError("chain_gamma_quote_failed", "no runtime API")
      }
      return quoteGammaFromJSON((await call(netuid, amountAlpha)).toJSON())
    },

    async stakePositions(coldkey, excludeHotkeys) {
      return (
        (await readStakePositions(api, coldkey, netuid, excludeHotkeys)) ?? []
      )
    },

    async mintWithStake(input, onSubmitted) {
      const tx = subtensorTx(
        api,
        "mintGammaWithStake"
      )(
        ...mintGammaWithStakeArgs({
          originHotkey: input.originHotkey,
          destinationHotkey: input.hotkey,
          netuid,
          amountAlpha: input.amountAlpha,
          minAmountOut: input.minAmountOut,
        })
      )
      await checkFunds(tx, input.coldkey, 0n)
      return sendSignedByWallet(api, tx, input, onSubmitted, "stake")
    },

    async spend(input, onSubmitted) {
      const keyring = new Keyring({ type: "ed25519", ss58Format: 42 })
      const pair = keyring.addFromSeed(input.key.seed())
      if (pair.address !== input.key.address) {
        throw new ChainGammaError("chain_gamma_key_missing")
      }
      const tx = subtensorTx(api, "spendGamma")(
        input.service,
        netuid,
        input.units
      )
      try {
        return await sendUntilFinalized<SubmittableResult>(
          (callback) => tx.signAndSend(pair, callback),
          {
            onSubmitted,
            describeFailure: (result) => failureName(api, result),
            // The payment key signs inside signAndSend, at once.
            signed: true,
          }
        )
      } finally {
        keyring.removePair(pair.address)
      }
    },

    async disconnect() {
      await api.disconnect().catch(() => undefined)
    },
  }
}

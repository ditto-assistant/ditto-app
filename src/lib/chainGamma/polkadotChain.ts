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
import type { ChainEndpoint, ChainGammaChain } from "./payment"
import { sendUntilFinalized } from "./txWait"
import type { WalletTransactionSigner } from "@/lib/bittensorWallet"

/** A runtime API result; only its codec JSON is read. */
type RuntimeCall = (...args: unknown[]) => Promise<{ toJSON(): unknown }>

function runtimeCall(api: ApiPromise, name: string): RuntimeCall | undefined {
  const section = (api.call as unknown as Record<string, unknown>)[
    "gammaRuntimeApi"
  ] as Record<string, RuntimeCall | undefined> | undefined
  return section?.[name]
}

function subtensorTx(
  api: ApiPromise,
  name: "mintGamma" | "mintGammaWithStake" | "spendGamma"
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
  input: { coldkey: string; signer: WalletTransactionSigner },
  onSubmitted?: () => void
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
          deadline.markSigned()
          return signed
        },
      }
      return tx.signAndSend(
        input.coldkey,
        { signer: signer as unknown as Signer },
        callback
      )
    },
    { onSubmitted, describeFailure: (result) => failureName(api, result) }
  )
}

export async function connectChainGamma(
  endpoint: ChainEndpoint
): Promise<ChainGammaChain> {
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
  const netuid = endpoint.netuid

  async function balances(addresses: string[]) {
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

  return {
    balances,
    async quote(amountRao) {
      // The backend quote comes first (payment.ts); this is its fallback.
      const call = runtimeCall(api, "simMintGamma")
      if (!call) {
        throw new ChainGammaError("chain_gamma_quote_failed", "no runtime API")
      }
      return quoteGammaFromJSON((await call(netuid, amountRao)).toJSON())
    },

    async deposit(hotkey) {
      const call = runtimeCall(api, "getGammaDeposit")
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
      // Recheck at signing time. The list can be stale and excludes network fees.
      const [wallets, fee] = await Promise.all([
        balances([input.coldkey]),
        tx.paymentInfo(input.coldkey),
      ]).catch(() => {
        throw new ChainGammaError("chain_gamma_unavailable")
      })
      const available = wallets.get(input.coldkey)
      if (available === undefined)
        throw new ChainGammaError("chain_gamma_unavailable")
      if (available < input.amountRao + fee.partialFee.toBigInt()) {
        throw new ChainGammaError("chain_gamma_insufficient_balance")
      }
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
      const section = (api.call as unknown as Record<string, unknown>)[
        "stakeInfoRuntimeApi"
      ] as Record<string, RuntimeCall | undefined> | undefined
      const call = section?.["getStakeInfoForColdkey"]
      if (!call) return []
      return stakePositionsFromJSON(
        (await call(coldkey)).toJSON(),
        netuid,
        excludeHotkeys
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
      return sendSignedByWallet(api, tx, input, onSubmitted)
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

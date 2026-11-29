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
  encodeQuoteArgs,
  quoteGammaFromJSON,
  quoteGammaFromScale,
  trustedRpcUrl,
} from "./chainCodec"
import type { ChainEndpoint, ChainGammaChain } from "./payment"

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
  name: "mintGamma" | "spendGamma"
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
 * Sends and resolves once the block holding the extrinsic is finalized,
 * rejecting when it failed, was dropped, or was refused before inclusion.
 */
function sendUntilFinalized(
  api: ApiPromise,
  send: (callback: (result: SubmittableResult) => void) => Promise<() => void>,
  onSubmitted?: () => void
): Promise<{ blockHash: string }> {
  return new Promise((resolve, reject) => {
    let unsubscribe: (() => void) | undefined
    let settled = false
    let announced = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      unsubscribe?.()
      fn()
    }
    send((result) => {
      const status = result.status
      if (
        !announced &&
        (status.isReady || status.isBroadcast || status.isInBlock)
      ) {
        announced = true
        onSubmitted?.()
      }
      if (result.dispatchError) {
        finish(() =>
          reject(
            new ChainGammaError(
              "chain_gamma_tx_failed",
              failureName(api, result)
            )
          )
        )
        return
      }
      if (status.isFinalized) {
        finish(() => resolve({ blockHash: status.asFinalized.toHex() }))
        return
      }
      if (
        status.isDropped ||
        status.isInvalid ||
        status.isUsurped ||
        status.isFinalityTimeout
      ) {
        finish(() =>
          reject(new ChainGammaError("chain_gamma_tx_dropped", status.type))
        )
      }
    }).then(
      (unsub) => {
        unsubscribe = unsub
        if (settled) unsub()
      },
      (error: unknown) => finish(() => reject(error))
    )
  })
}

export async function connectChainGamma(
  endpoint: ChainEndpoint
): Promise<ChainGammaChain> {
  const url = trustedRpcUrl(endpoint.rpcUrl)
  const provider = new WsProvider(url, false)
  await provider.connect()
  let api: ApiPromise
  try {
    api = await ApiPromise.create({
      provider,
      noInitWarn: true,
      throwOnConnect: true,
    })
  } catch {
    await provider.disconnect().catch(() => undefined)
    throw new ChainGammaError("chain_gamma_unavailable")
  }
  try {
    assertGenesis(api.genesisHash.toHex(), endpoint.genesisHash)
  } catch (error) {
    await api.disconnect().catch(() => undefined)
    throw error
  }
  const netuid = endpoint.netuid

  return {
    async quote(amountRao) {
      const call = runtimeCall(api, "simMintGamma")
      if (call)
        return quoteGammaFromJSON((await call(netuid, amountRao)).toJSON())
      const args = encodeQuoteArgs(netuid, amountRao)
      const raw = await api.rpc.state.call(
        "GammaRuntimeApi_sim_mint_gamma",
        args
      )
      return quoteGammaFromScale(raw.toU8a(true))
    },

    async deposit(hotkey) {
      const call = runtimeCall(api, "getGammaDeposit")
      if (!call) return null
      return depositFromJSON((await call(netuid, hotkey)).toJSON())
    },

    async mint(input, onSubmitted) {
      const tx = subtensorTx(api, "mintGamma")(
        input.hotkey,
        netuid,
        input.amountRao,
        input.minAmountOut,
        null
      )
      return sendUntilFinalized(
        api,
        (callback) =>
          tx.signAndSend(
            input.coldkey,
            { signer: input.signer as unknown as Signer },
            callback
          ),
        onSubmitted
      )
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
        return await sendUntilFinalized(
          api,
          (callback) => tx.signAndSend(pair, callback),
          onSubmitted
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

/**
 * Waiting for a Pay with TAO extrinsic to finalize, with a deadline. Kept
 * free of `@polkadot/api` imports (the result is typed structurally) so it
 * is testable without loading the library.
 */
import { ChainGammaError } from "./chainCodec"

/**
 * How long one transaction may take, from asking the wallet to finality.
 * Generous: a person may take minutes to approve in the extension, and
 * finality itself takes about a minute.
 */
export const TX_DEADLINE_MS = 10 * 60_000

/** The parts of `SubmittableResult` this reads. */
export type TxResult = {
  status: {
    type: string
    isReady: boolean
    isBroadcast: boolean
    isInBlock: boolean
    isFinalized: boolean
    isDropped: boolean
    isInvalid: boolean
    isUsurped: boolean
    isFinalityTimeout: boolean
    asFinalized: { toHex(): string }
  }
  dispatchError?: unknown
}

export type TxDeadline = {
  /** True once the wait has given up; a late wallet approval must not send. */
  expired(): boolean
}

/**
 * Sends and resolves once the block holding the extrinsic is finalized.
 * Rejects when it failed, was dropped or refused, or when `timeoutMs`
 * passes first:
 *
 * - before anything was submitted (the wallet never answered):
 *   `chain_gamma_wallet_timeout`, nothing was sent;
 * - after it was submitted: `chain_gamma_tx_pending`, it may still land, so
 *   the person checks Finish later instead of paying again.
 *
 * The timer is cleared whichever way it settles.
 */
export function sendUntilFinalized<R extends TxResult>(
  send: (
    callback: (result: R) => void,
    deadline: TxDeadline
  ) => Promise<() => void>,
  options: {
    onSubmitted?: () => void
    describeFailure: (result: R) => string
    timeoutMs?: number
  }
): Promise<{ blockHash: string }> {
  return new Promise((resolve, reject) => {
    let unsubscribe: (() => void) | undefined
    let settled = false
    let announced = false
    let expired = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      unsubscribe?.()
      fn()
    }
    const timer = setTimeout(() => {
      expired = true
      finish(() =>
        reject(
          new ChainGammaError(
            announced ? "chain_gamma_tx_pending" : "chain_gamma_wallet_timeout"
          )
        )
      )
    }, options.timeoutMs ?? TX_DEADLINE_MS)
    const deadline: TxDeadline = { expired: () => expired }

    let sending: Promise<() => void>
    try {
      sending = send((result) => {
        if (settled) return
        const status = result.status
        if (
          !announced &&
          (status.isReady || status.isBroadcast || status.isInBlock)
        ) {
          announced = true
          options.onSubmitted?.()
        }
        if (result.dispatchError) {
          finish(() =>
            reject(
              new ChainGammaError(
                "chain_gamma_tx_failed",
                options.describeFailure(result)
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
      }, deadline)
    } catch (error) {
      finish(() => reject(error))
      return
    }
    sending.then(
      (unsub) => {
        unsubscribe = unsub
        if (settled) unsub()
      },
      (error: unknown) => finish(() => reject(error))
    )
  })
}

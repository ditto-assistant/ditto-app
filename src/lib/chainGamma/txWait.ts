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
  txHash?: { toHex(): string }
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
  /**
   * Record that a signature now exists (the wallet returned one in time).
   * From here a timeout can no longer say nothing was sent: the signed
   * extrinsic may still be submitted and land.
   */
  markSigned(): void
}

/**
 * Sends and resolves once the block holding the extrinsic is finalized.
 * Rejects when it failed, was dropped or refused, or when `timeoutMs`
 * passes first:
 *
 * - before any signature existed (the wallet never answered):
 *   `chain_gamma_wallet_timeout`, nothing was sent, and a later approval is
 *   refused (`expired()`);
 * - once a signature exists (`markSigned`, or `signed: true` for a key the
 *   app signs with itself) or anything was submitted:
 *   `chain_gamma_tx_pending`, it may still land, so the person checks Finish
 *   later instead of paying again.
 *
 * The timer is cleared whichever way it settles.
 */
export function sendUntilFinalized<R extends TxResult>(
  send: (
    callback: (result: R) => void,
    deadline: TxDeadline
  ) => Promise<() => void>,
  options: {
    onSubmitted?: (hash?: string) => void
    describeFailure: (result: R) => string
    funding?: "tao" | "stake"
    timeoutMs?: number
    /** The extrinsic is signed as soon as `send` runs (a local key). */
    signed?: boolean
  }
): Promise<{ blockHash: string }> {
  return new Promise((resolve, reject) => {
    let unsubscribe: (() => void) | undefined
    let settled = false
    let announced = false
    let expired = false
    let signed = options.signed === true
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
            announced || signed
              ? "chain_gamma_tx_pending"
              : "chain_gamma_wallet_timeout"
          )
        )
      )
    }, options.timeoutMs ?? TX_DEADLINE_MS)
    const deadline: TxDeadline = {
      expired: () => expired,
      markSigned: () => {
        signed = true
      },
    }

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
          options.onSubmitted?.(result.txHash?.toHex())
        }
        if (result.dispatchError) {
          const detail = options.describeFailure(result)
          finish(() =>
            reject(
              new ChainGammaError(
                /^subtensorModule[.]NotEnoughBalanceToStake$/i.test(detail)
                  ? options.funding === "stake"
                    ? "chain_gamma_stake_too_low"
                    : "chain_gamma_insufficient_balance"
                  : "chain_gamma_tx_failed",
                detail
              )
            )
          )
          return
        }
        if (status.isFinalized) {
          finish(() => resolve({ blockHash: status.asFinalized.toHex() }))
          return
        }
        // Not finalized in the node's window: it was in a block and may
        // still finalize, so this is "may still land", never a retryable
        // drop that invites a second payment.
        if (status.isFinalityTimeout) {
          finish(() =>
            reject(new ChainGammaError("chain_gamma_tx_pending", status.type))
          )
          return
        }
        if (status.isDropped || status.isInvalid || status.isUsurped) {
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

/** The server refused the request, so it created nothing. */
export class CreationRefusedError extends Error {
  override name = "CreationRefusedError"
}

/**
 * The request failed and the last look for its result failed too, so nobody
 * knows whether the thing exists. `cause` is what the request failed with.
 */
export class CreationUnconfirmedError extends Error {
  override name = "CreationUnconfirmedError"
}

const LOOK_EVERY_MS = 4_000
const LOOKS_AFTER_FAILURE = 2

/**
 * Settle a create request whose answer may be late or lost.
 *
 * While the request is open, and a little after it fails, `lookUp` asks the
 * server for the created thing itself. Whichever finds it first wins, so a
 * lost answer does not read as a failure. `lookUp` resolves undefined while
 * there is nothing yet, and rejects when it can't tell. A refusal
 * (CreationRefusedError) fails at once.
 */
export function settleCreation<T>(
  request: Promise<T>,
  lookUp: () => Promise<T | undefined>
): Promise<T> {
  return new Promise((resolve, reject) => {
    let done = false
    let looking = false
    let failure: { error: unknown } | undefined
    let looksLeft = LOOKS_AFTER_FAILURE
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (settle: () => void) => {
      if (done) return
      done = true
      clearTimeout(timer)
      settle()
    }
    const look = async () => {
      if (done || looking) return
      looking = true
      // A look that began before the failure may have been too early to count.
      const counts = failure !== undefined
      let unknown = false
      let found: T | undefined
      try {
        // TLA+ (Init -> requestFailsTransient -> lookThrowsSync): catch both
        // synchronous throws and async rejections so looking never deadlocks.
        found = await lookUp()
      } catch {
        unknown = true
      }
      looking = false
      if (done) return
      if (found !== undefined) return finish(() => resolve(found))
      if (counts) looksLeft -= 1
      const failed = failure
      if (failed && looksLeft <= 0)
        return finish(() =>
          reject(
            unknown
              ? new CreationUnconfirmedError("Creation unconfirmed", {
                  cause: failed.error,
                })
              : failed.error
          )
        )
      timer = setTimeout(look, LOOK_EVERY_MS)
    }
    timer = setTimeout(look, LOOK_EVERY_MS)
    request.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => {
        if (error instanceof CreationRefusedError)
          return finish(() => reject(error))
        failure = { error }
        if (done || looking) return
        clearTimeout(timer)
        void look()
      }
    )
  })
}

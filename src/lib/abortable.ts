/** Stop waiting even when the underlying SDK promise does not support abort.
 * The operation is never started for an already-aborted signal; late results
 * are consumed but cannot resume the caller or dispatch its next request. */
export function abortable<T>(
  signal: AbortSignal | null | undefined,
  operation: () => Promise<T>
): Promise<T> {
  if (!signal) return operation()
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener("abort", abort, { once: true })
    const cleanup = () => signal.removeEventListener("abort", abort)
    try {
      operation().then(
        (value) => {
          cleanup()
          resolve(value)
        },
        (error: unknown) => {
          cleanup()
          reject(error)
        }
      )
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

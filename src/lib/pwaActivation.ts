/**
 * Wait for the actual worker, including updates installed by another client.
 *
 * `timeoutMs` bounds the wait; leave it undefined when the caller owns the
 * deadline. A worker told to skip waiting can legitimately stay `installed`
 * for a long time: Chromium holds the activation until the outgoing worker
 * has finished every request it is answering, in every window, so a single
 * slow image held the user's update past a fixed 10 s here and showed "Update
 * didn't finish" for an update that then completed on its own.
 */
export const activateWorker = (
  worker: ServiceWorker,
  requestActivation: () => Promise<void>,
  timeoutMs?: number
): Promise<void> =>
  new Promise((resolve, reject) => {
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      if (timeout !== undefined) clearTimeout(timeout)
      worker.removeEventListener("statechange", check)
      if (error) reject(error)
      else resolve()
    }
    const check = () => {
      if (worker.state === "activated") finish()
      else if (worker.state === "redundant")
        finish(new Error("Update worker was replaced"))
    }
    const timeout =
      timeoutMs === undefined
        ? undefined
        : setTimeout(
            () => finish(new Error("Update worker did not activate")),
            timeoutMs
          )
    worker.addEventListener("statechange", check)
    if (worker.state === "activated" || worker.state === "redundant") {
      check()
      return
    }
    try {
      void requestActivation().catch((error) =>
        finish(error instanceof Error ? error : new Error(String(error)))
      )
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)))
    }
  })

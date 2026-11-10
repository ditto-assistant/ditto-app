/** Wait for the actual worker, including updates installed by another client. */
export const activateWorker = (
  worker: ServiceWorker,
  requestActivation: () => Promise<void>
): Promise<void> =>
  new Promise((resolve, reject) => {
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      worker.removeEventListener("statechange", check)
      if (error) reject(error)
      else resolve()
    }
    const check = () => {
      if (worker.state === "activated") finish()
      else if (worker.state === "redundant")
        finish(new Error("Update worker was replaced"))
    }
    const timeout = setTimeout(
      () => finish(new Error("Update worker did not activate")),
      10_000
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

export interface ProvisionAttempt<T, R> {
  item: T
  value?: R
  error?: Error
  attempts: number
}

export interface ProvisionOptions {
  concurrency?: number
  attempts?: number
  timeoutMs?: number
}

/** Run independent preview-persona work without one hung account blocking all. */
export async function provisionConcurrently<T, R>(
  items: T[],
  worker: (item: T, signal: AbortSignal, attempt: number) => Promise<R>,
  options: ProvisionOptions = {}
): Promise<ProvisionAttempt<T, R>[]> {
  const concurrency = Math.max(1, options.concurrency ?? 3)
  const maxAttempts = Math.max(1, options.attempts ?? 2)
  const timeoutMs = Math.max(1, options.timeoutMs ?? 75_000)
  const results = new Array<ProvisionAttempt<T, R>>(items.length)
  let next = 0

  async function runOne(index: number) {
    const item = items[index]
    let lastError = new Error("provisioning did not run")
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const timeout = new Promise<never>((_resolve, reject) =>
          controller.signal.addEventListener(
            "abort",
            () =>
              reject(
                new Error("provisioning timed out after " + timeoutMs + "ms")
              ),
            { once: true }
          )
        )
        const value = await Promise.race([
          worker(item, controller.signal, attempt),
          timeout,
        ])
        results[index] = { item, value, attempts: attempt }
        return
      } catch (error) {
        lastError =
          controller.signal.aborted && !(error instanceof Error)
            ? new Error("provisioning timed out after " + timeoutMs + "ms")
            : error instanceof Error
              ? error
              : new Error(String(error))
        if (controller.signal.aborted) {
          lastError = new Error(
            "provisioning timed out after " + timeoutMs + "ms"
          )
        }
      } finally {
        clearTimeout(timer)
      }
    }
    results[index] = { item, error: lastError, attempts: maxAttempts }
  }

  async function runner() {
    while (true) {
      const index = next++
      if (index >= items.length) return
      await runOne(index)
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, runner)
  )
  return results
}

/** A ready comment is reusable only after live credential/backend checks pass. */
export async function revalidateReadyAccounts<T extends { handle: string }, R>(
  accounts: readonly T[],
  previous: ReadonlyMap<string, R>,
  validate: (account: T, signal: AbortSignal) => Promise<void>,
  timeoutMs = 20_000
): Promise<{ reusable: Map<string, R>; pending: T[]; stale: string[] }> {
  const reusable = new Map(previous)
  const checks = await provisionConcurrently(
    accounts.filter((account) => reusable.has(account.handle)),
    async (account, signal) => {
      await validate(account, signal)
      return true
    },
    { concurrency: 3, attempts: 1, timeoutMs }
  )
  const stale: string[] = []
  for (const check of checks) {
    if (!check.value) {
      reusable.delete(check.item.handle)
      stale.push(check.item.handle)
    }
  }
  return {
    reusable,
    pending: accounts.filter((account) => !reusable.has(account.handle)),
    stale,
  }
}

export type JobResult =
  | "success"
  | "failure"
  | "cancelled"
  | "skipped"
  | undefined

export const REQUIRED_APP_VALIDATIONS = [
  "LINT",
  "KNIP",
  "FAIRCOPY",
  "TYPECHECK",
  "CAPABILITIES",
  "TEST",
  "FRIEND_SEARCH_LAYOUT",
  "SCROLL",
  "STABILITY",
  "CONTRACTS",
] as const

const BROWSER_VALIDATIONS = ["SCROLL", "STABILITY", "CONTRACTS"] as const

/** A required app gate may pass only when every required job succeeded. */
export function requiredAppGate(
  results: Record<string, JobResult>,
  browserChanged: string | undefined = "true"
): boolean {
  if (browserChanged !== "true" && browserChanged !== "false") return false
  return REQUIRED_APP_VALIDATIONS.every((name) => {
    const expected =
      browserChanged === "false" &&
      BROWSER_VALIDATIONS.some((browserName) => browserName === name)
        ? "skipped"
        : "success"
    return results[name] === expected
  })
}

/** Only a successful path check may declare that no app validation is needed. */
export function maySkipAppValidation(
  appChanged: string | undefined,
  changesResult: JobResult
): boolean {
  return appChanged === "false" && changesResult === "success"
}

/**
 * The iOS keyboard suite runs on its own path scope, which can select it even
 * when no other app validation is needed (an ios/ change, say), so it is
 * checked on every path: it must succeed when selected and be skipped when not.
 */
export function keyboardGate(
  keyboardChanged: string | undefined,
  result: JobResult
): boolean {
  if (keyboardChanged === "true") return result === "success"
  if (keyboardChanged === "false") return result === "skipped"
  return false
}

export function appValidationGate(
  appChanged: string | undefined,
  changesResult: JobResult,
  results: Record<string, JobResult>,
  browserChanged: string | undefined = "true",
  keyboardChanged: string | undefined = "true"
) {
  return (
    changesResult === "success" &&
    keyboardGate(keyboardChanged, results.KEYBOARD) &&
    (maySkipAppValidation(appChanged, changesResult) ||
      (appChanged === "true" && requiredAppGate(results, browserChanged)))
  )
}

if (import.meta.main) {
  const results: Record<string, JobResult> = {
    ...Object.fromEntries(
      REQUIRED_APP_VALIDATIONS.map((name) => [
        name,
        process.env[name] as JobResult,
      ])
    ),
    KEYBOARD: process.env.KEYBOARD as JobResult,
  }
  if (
    !appValidationGate(
      process.env.APP_CHANGED,
      process.env.CHANGES as JobResult,
      results,
      process.env.BROWSER_CHANGED,
      process.env.KEYBOARD_CHANGED
    )
  ) {
    console.error({
      changes: process.env.CHANGES,
      appChanged: process.env.APP_CHANGED,
      keyboardChanged: process.env.KEYBOARD_CHANGED,
      ...results,
    })
    process.exitCode = 1
  }
}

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

/** A required app gate may pass only when every required job succeeded. */
export function requiredAppGate(results: Record<string, JobResult>): boolean {
  return REQUIRED_APP_VALIDATIONS.every((name) => results[name] === "success")
}

/** Only a successful path check may declare that no app validation is needed. */
export function maySkipAppValidation(
  appChanged: string | undefined,
  changesResult: JobResult
): boolean {
  return appChanged === "false" && changesResult === "success"
}

export function appValidationGate(
  appChanged: string | undefined,
  changesResult: JobResult,
  results: Record<string, JobResult>
) {
  return (
    changesResult === "success" &&
    (maySkipAppValidation(appChanged, changesResult) ||
      (appChanged === "true" && requiredAppGate(results)))
  )
}

if (import.meta.main) {
  const results = Object.fromEntries(
    REQUIRED_APP_VALIDATIONS.map((name) => [
      name,
      process.env[name] as JobResult,
    ])
  )
  if (
    !appValidationGate(
      process.env.APP_CHANGED,
      process.env.CHANGES as JobResult,
      results
    )
  ) {
    console.error({
      changes: process.env.CHANGES,
      appChanged: process.env.APP_CHANGED,
      ...results,
    })
    process.exitCode = 1
  }
}

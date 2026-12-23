/**
 * The simulator's Terms of Service state, shared by the in-app simulator
 * (mockFetchDittoAPI) and the standalone one (simulator/routes). Plain data,
 * no app imports, so both can load it.
 *
 * Current acceptance and historical acceptance are separate, as on the
 * backend: an account that accepted an earlier version and owes the current
 * one answers `has_accepted: false, ever_accepted: true`. Accepting sets
 * both; nothing ever clears `everAccepted`.
 */
export type SimulatorTerms = {
  /** Has accepted the current version. */
  accepted: boolean
  /** Has accepted any version, ever. */
  everAccepted: boolean
}

/** The three account states the onboarding flows branch on. */
export const SIMULATOR_TERMS = {
  /** A brand-new account: nothing accepted yet. */
  never: { accepted: false, everAccepted: false },
  /** Accepted an earlier version; owes the current one. */
  outdated: { accepted: false, everAccepted: true },
  /** Accepted the current version. */
  current: { accepted: true, everAccepted: true },
} as const satisfies Record<string, SimulatorTerms>

export type SimulatorTermsName = keyof typeof SIMULATOR_TERMS

export function isSimulatorTermsName(
  value: unknown
): value is SimulatorTermsName {
  return typeof value === "string" && Object.hasOwn(SIMULATOR_TERMS, value)
}

export function createSimulatorTerms(initial: SimulatorTerms) {
  let state: SimulatorTerms = { ...initial }
  return {
    accepted: (): boolean => state.accepted,
    /** Record acceptance of the current version. */
    accept(): void {
      state = { accepted: true, everAccepted: true }
    },
    /** Set current acceptance; once accepted, `everAccepted` stays true. */
    set(next: Partial<SimulatorTerms>): void {
      const accepted = next.accepted ?? state.accepted
      state = {
        accepted,
        everAccepted: state.everAccepted || accepted || !!next.everAccepted,
      }
    },
    /** The body of `GET /api/v2/users/:id/tos-status`. */
    status(version: string, acceptedAt: string) {
      return {
        has_accepted: state.accepted,
        ever_accepted: state.everAccepted,
        tos_version: state.accepted ? version : undefined,
        accepted_at: state.accepted ? acceptedAt : undefined,
      }
    },
  }
}

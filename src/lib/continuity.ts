export interface ContinuityScope {
  readonly userId: string
  readonly kgId: string
  readonly threadId: string
}

export interface ContinuitySource {
  readonly id: string
  readonly kind: "message" | "run"
  readonly version: string
  readonly label: string
  readonly excerpt: string
  readonly occurredAt: string
}

export interface ContinuityClaim {
  readonly text: string
  // Explicit means stated in the cited source, not necessarily a user commitment.
  readonly basis: "explicit" | "inferred"
  readonly sourceIds: readonly string[]
  readonly uncertainty?: string
}

export interface ContinuityRecap {
  readonly schemaVersion: 1
  readonly id: string
  readonly revision: number
  readonly scope: ContinuityScope
  readonly generatedAt: string
  readonly sourceCutoffAt: string
  readonly coverage: "complete" | "partial"
  readonly purpose: ContinuityClaim
  readonly changed: readonly ContinuityClaim[]
  readonly stoppingPoint: ContinuityClaim
  readonly nextStep: ContinuityClaim | null
  readonly sources: readonly ContinuitySource[]
}

export type ContinuityView = "compact" | "details" | "next"

export type ContinuityResolution =
  | { kind: "ready"; recap: ContinuityRecap }
  | { kind: "unavailable"; reason: "scope" | "access" | "evidence" }

/** The caller must establish current access to the entire source set. */
export function resolveContinuityRecap(
  recap: ContinuityRecap,
  access: {
    scope: ContinuityScope | null
    canRead: boolean | undefined
    unavailableSourceIds?: readonly string[]
  }
): ContinuityResolution {
  const scope = access.scope
  if (
    !scope?.userId ||
    !scope.threadId ||
    scope.userId !== recap.scope.userId ||
    scope.kgId !== recap.scope.kgId ||
    scope.threadId !== recap.scope.threadId
  ) {
    return { kind: "unavailable", reason: "scope" }
  }
  if (access.canRead !== true) {
    return { kind: "unavailable", reason: "access" }
  }

  const sourceIds = new Set(recap.sources.map((source) => source.id))
  const cutoff = Date.parse(recap.sourceCutoffAt)
  const generated = Date.parse(recap.generatedAt)
  const claims = [recap.purpose, ...recap.changed, recap.stoppingPoint]
  if (recap.nextStep) claims.push(recap.nextStep)
  if (
    recap.schemaVersion !== 1 ||
    !Number.isInteger(recap.revision) ||
    recap.revision < 1 ||
    !Number.isFinite(cutoff) ||
    !Number.isFinite(generated) ||
    cutoff > generated ||
    sourceIds.size !== recap.sources.length ||
    recap.sources.some(
      (source) =>
        !source.id ||
        !source.version ||
        !Number.isFinite(Date.parse(source.occurredAt)) ||
        Date.parse(source.occurredAt) > cutoff
    ) ||
    access.unavailableSourceIds?.some((id) => sourceIds.has(id)) ||
    claims.some(
      (claim) =>
        claim.sourceIds.length === 0 ||
        claim.sourceIds.some((id) => !sourceIds.has(id))
    )
  ) {
    return { kind: "unavailable", reason: "evidence" }
  }
  return { kind: "ready", recap }
}

/** Bounded view commands only; compound, factual and action requests need clarification. */
export function routeContinuityViewRequest(
  request: string
): { kind: "view"; view: ContinuityView } | { kind: "clarify" } {
  if (request.length > 160) return { kind: "clarify" }
  const normalized = request
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .replace(/^please /u, "")
    .replace(/[.!?]+$/u, "")
  switch (normalized) {
    case "compact":
    case "make it shorter":
    case "make this shorter":
      return { kind: "view", view: "compact" }
    case "details":
    case "show details":
    case "more detail":
      return { kind: "view", view: "details" }
    case "focus next":
    case "focus on the next step":
    case "show only the next step":
      return { kind: "view", view: "next" }
    default:
      return { kind: "clarify" }
  }
}

export function isContinuityDemoEnabled(input: {
  search: string
  isDevelopment: boolean
  isSimulator: boolean
  isStaging: boolean
}): boolean {
  const values = new URLSearchParams(input.search).getAll("continueDemo")
  return (
    (input.isDevelopment || input.isSimulator || input.isStaging) &&
    values.length === 1 &&
    values[0] === "1"
  )
}

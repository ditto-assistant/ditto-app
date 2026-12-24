export interface BackendErrorPayload {
  status: number
  message: string
  code?: string
  /** Request id the failure is logged and recorded under (go-kit errs). */
  ref?: string
  /** What the user can do: sign_in, add_credits, update_settings, ... */
  action?: string
  retryable?: boolean
  retryAfterMs?: number
  /** Per-field validation problems: {"email": "is required"}. */
  fields?: Record<string, string>
  /** Structured context for an actionable backend error. */
  params?: Record<string, unknown>
  blockedCategories?: string[]
  categories?: string[]
}

export class DittoHTTPError extends Error {
  readonly status: number
  readonly payload?: unknown
  readonly bodyText?: string
  /**
   * The backend's reference for this failure (`ref` in the body, or the
   * Request-Id header). Show it next to the error so the team can find it.
   */
  readonly referenceId?: string

  constructor(
    status: number,
    message: string,
    options: {
      payload?: unknown
      bodyText?: string
      cause?: unknown
      referenceId?: string
    } = {}
  ) {
    super(message, { cause: options.cause })
    this.name = "DittoHTTPError"
    this.status = status
    this.payload = options.payload
    this.bodyText = options.bodyText
    this.referenceId = options.referenceId
  }
}

export class DittoBackendError extends DittoHTTPError {
  readonly backendMessage: string
  readonly payload: BackendErrorPayload

  constructor(
    payload: BackendErrorPayload,
    options: {
      userMessage?: string
      bodyText?: string
      cause?: unknown
      referenceId?: string
    } = {}
  ) {
    super(
      payload.status,
      options.userMessage ?? `HTTP ${payload.status}: ${payload.message}`,
      {
        payload,
        bodyText: options.bodyText,
        cause: options.cause,
        referenceId: options.referenceId ?? payload.ref,
      }
    )
    this.name = "DittoBackendError"
    this.backendMessage = payload.message
    this.payload = payload
  }
}

export class AuthRequiredError extends DittoHTTPError {
  constructor(message = "User not logged in") {
    super(401, message)
    this.name = "AuthRequiredError"
  }
}

export class ResponseValidationError extends Error {
  constructor(message: string, options: { cause?: unknown } = {}) {
    super(message, { cause: options.cause })
    this.name = "ResponseValidationError"
  }
}

/** Response metadata for optional API routes, without retaining the body. */
export class NonJSONResponseError extends ResponseValidationError {
  readonly responseStatus: number
  readonly responseContentType: string

  constructor(
    message: string,
    options: {
      cause?: unknown
      responseStatus: number
      responseContentType: string
    }
  ) {
    super(message, options)
    this.name = "NonJSONResponseError"
    this.responseStatus = options.responseStatus
    this.responseContentType = options.responseContentType
  }
}

export const ErrorPaymentRequired = new DittoBackendError(
  { status: 402, message: "payment required" },
  { userMessage: "Payment Required. Please check your account balance." }
)

/**
 * RFC 9457 Problem Details for HTTP APIs.
 * https://www.rfc-editor.org/rfc/rfc9457
 */
export interface ProblemDetail {
  type: string
  title: string
  status: number
  detail: string
  [key: string]: unknown
}

export function isProblemDetail(value: unknown): value is ProblemDetail {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "status" in value &&
    typeof (value as ProblemDetail).type === "string" &&
    typeof (value as ProblemDetail).status === "number"
  )
}

export function isBackendErrorPayload(
  value: unknown
): value is BackendErrorPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    "status" in value &&
    "message" in value &&
    typeof (value as BackendErrorPayload).status === "number" &&
    typeof (value as BackendErrorPayload).message === "string"
  )
}

export class ProblemDetailError extends DittoHTTPError {
  constructor(
    public readonly problem: ProblemDetail,
    referenceId?: string
  ) {
    super(problem.status, problem.detail || problem.title, {
      payload: problem,
      referenceId:
        referenceId ??
        (typeof problem.ref === "string" ? problem.ref : undefined),
    })
    this.name = "ProblemDetailError"
  }
}

export const MODERATION_BLOCKED_CODE = "moderation_blocked"

export const ANDROID_MODERATION_BLOCKED_CATEGORIES = [
  "sexual",
  "sexual/minors",
  "violence",
  "violence/graphic",
  "self-harm",
  "self-harm/intent",
  "self-harm/instructions",
  "hate",
  "hate/threatening",
  "harassment",
  "harassment/threatening",
] as const

export type AndroidModerationBlockedCategory =
  (typeof ANDROID_MODERATION_BLOCKED_CATEGORIES)[number]

export interface ModerationBlockedPayload {
  status?: number
  message?: string
  detail?: string
  code?: string
  generatedOutput?: boolean
  generated_output?: boolean
  pairID?: string
  pairId?: string
  blockedCategories?: string[]
  categories?: string[] | Record<string, boolean>
  moderationId?: string
}

export class ModerationBlockedError extends DittoHTTPError {
  readonly blockedCategories: AndroidModerationBlockedCategory[]

  constructor(
    payload: ModerationBlockedPayload = {},
    options: { bodyText?: string; cause?: unknown } = {}
  ) {
    const status = payload.status ?? 451
    const message =
      payload.message ??
      payload.detail ??
      "Request blocked by Android safety checks"
    super(status, message, {
      payload: { ...payload, code: MODERATION_BLOCKED_CODE, status },
      bodyText: options.bodyText,
      cause: options.cause,
    })
    this.name = "ModerationBlockedError"
    this.blockedCategories = getModerationBlockedCategories(payload)
  }
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

export function getErrorStatus(error: unknown): number | undefined {
  if (error instanceof DittoHTTPError) return error.status
  if (error instanceof Error && "cause" in error) {
    const cause = error.cause
    if (
      typeof cause === "object" &&
      cause !== null &&
      "status" in cause &&
      typeof (cause as { status?: unknown }).status === "number"
    ) {
      return (cause as { status: number }).status
    }
  }
  if (error instanceof Error) {
    const httpMatch = error.message.match(/\bHTTP\s+(\d{3})\b/i)
    if (httpMatch) {
      return Number(httpMatch[1])
    }
    const statusLeadMatch = error.message.match(
      /\b(\d{3})\s+(Payment Required|Unauthorized|Forbidden|Not Found|Too Many Requests)\b/i
    )
    if (statusLeadMatch) {
      return Number(statusLeadMatch[1])
    }
  }
  return undefined
}

export function getErrorCode(error: unknown): string | undefined {
  const directCode = errorCodeFromRecord(asRecord(error))
  if (directCode) return directCode

  if (error instanceof Error && "cause" in error) {
    return errorCodeFromRecord(asRecord(error.cause))
  }
  return undefined
}

export function isConnectorSendRejected(
  error: unknown,
  actionId: string,
  sessionId: string
): boolean {
  if (
    !(error instanceof DittoBackendError) ||
    error.status !== 422 ||
    error.payload.code !== "connector_send_rejected" ||
    error.payload.action !== "fix_input"
  )
    return false
  const params = asRecord(error.payload.params)
  return params?.actionId === actionId && params?.sessionId === sessionId
}

export function hasErrorStatus(error: unknown, status: number): boolean {
  return getErrorStatus(error) === status
}

const TERMINAL_POLL_STATUSES = new Set([400, 402, 403, 404, 405, 410, 422])

/**
 * True when an HTTP error is permanent for the same GET/poll request (bad
 * request, payment required, forbidden, deleted or missing resource, or
 * unprocessable entity). Repeating the same timer tick or retry cannot recover
 * from these; transient errors (network failures, 401 while credential
 * revalidation runs, 408, 429, 5xx) return false so polling can recover.
 */
export function isTerminalPollError(error: unknown): boolean {
  const status = getErrorStatus(error)
  return status !== undefined && TERMINAL_POLL_STATUSES.has(status)
}

export function isPaymentRequiredError(
  error: unknown
): error is DittoHTTPError {
  if (hasErrorStatus(error, 402)) return true
  return (
    error instanceof Error &&
    error.message.toLowerCase().includes("payment required")
  )
}

export function isUsageAccessError(error: unknown): boolean {
  if (isPaymentRequiredError(error)) return true
  if (getErrorStatus(error) !== 401) return false

  const message = getErrorMessage(error).toLowerCase()
  return (
    message.includes("openrouter.ai/api/v1/chat/completions") &&
    message.includes("user not found")
  )
}

export function isProviderKeyUndecryptableError(error: unknown): boolean {
  if (getErrorStatus(error) !== 422) return false

  const message = getErrorMessage(error).toLowerCase()
  return (
    message.includes("saved provider key could not be decrypted") ||
    message.includes("stored provider key could not be decrypted")
  )
}

export function isModerationBlockedError(error: unknown): boolean {
  if (error instanceof ModerationBlockedError) return true

  if (error instanceof DittoHTTPError) {
    if (hasModerationBlockedCode(error.payload)) return true
    const status = error.status
    const message = error.message.toLowerCase()
    return (
      (status === 400 || status === 451) &&
      (message.includes(MODERATION_BLOCKED_CODE) ||
        message.includes("moderation blocked") ||
        message.includes("blocked by android safety"))
    )
  }

  if (error instanceof Error) {
    const message = error.message.toLowerCase()
    return (
      message.includes(MODERATION_BLOCKED_CODE) ||
      message.includes("moderation blocked") ||
      message.includes("blocked by android safety")
    )
  }

  return hasModerationBlockedCode(error)
}

export function getModerationBlockedCategories(
  value: unknown
): AndroidModerationBlockedCategory[] {
  const record = asRecord(value)
  if (!record) return []

  const categoryCandidates = [
    record.blockedCategories,
    record.categories,
    asRecord(record.error)?.blockedCategories,
    asRecord(record.error)?.categories,
    asRecord(record.problem)?.blockedCategories,
    asRecord(record.problem)?.categories,
  ]

  const rawCategories = categoryCandidates.flatMap((candidate) => {
    if (Array.isArray(candidate)) return candidate
    const categoryRecord = asRecord(candidate)
    if (!categoryRecord) return []
    return Object.entries(categoryRecord)
      .filter(([, flagged]) => flagged === true)
      .map(([category]) => category)
  })

  return rawCategories.filter(
    (category): category is AndroidModerationBlockedCategory =>
      typeof category === "string" &&
      ANDROID_MODERATION_BLOCKED_CATEGORIES.includes(
        category as AndroidModerationBlockedCategory
      )
  )
}

export function getModerationBlockedPairID(value: unknown): string {
  const record = asRecord(value)
  if (!record) return ""

  return firstString(
    record.pairID,
    record.pairId,
    record.pair_id,
    record.memoryID,
    record.memoryId,
    asRecord(record.error)?.pairID,
    asRecord(record.error)?.pairId,
    asRecord(record.error)?.pair_id,
    asRecord(record.problem)?.pairID,
    asRecord(record.problem)?.pairId,
    asRecord(record.problem)?.pair_id
  )
}

export function isGeneratedOutputModerationBlock(value: unknown): boolean {
  const record = asRecord(value)
  if (!record) return false

  const candidates = [
    record.generatedOutput,
    record.generated_output,
    asRecord(record.error)?.generatedOutput,
    asRecord(record.error)?.generated_output,
    asRecord(record.problem)?.generatedOutput,
    asRecord(record.problem)?.generated_output,
  ]
  return candidates.some((candidate) => candidate === true)
}

function hasModerationBlockedCode(value: unknown): boolean {
  const record = asRecord(value)
  if (!record) return false

  const code = firstString(record.code, asRecord(record.error)?.code)
  if (code.toLowerCase().replace(/-/g, "_") === MODERATION_BLOCKED_CODE) {
    return true
  }

  const type = firstString(record.type, asRecord(record.error)?.type)
  if (type.toLowerCase().replace(/-/g, "_").includes(MODERATION_BLOCKED_CODE)) {
    return true
  }

  return false
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string") return value
  }
  return ""
}

function errorCodeFromRecord(
  record: Record<string, unknown> | null
): string | undefined {
  if (!record) return undefined
  const code = firstString(
    record.code,
    asRecord(record.payload)?.code,
    asRecord(record.problem)?.code,
    asRecord(record.error)?.code
  ).trim()
  return code || undefined
}

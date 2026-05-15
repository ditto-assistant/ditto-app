export interface BackendErrorPayload {
  status: number
  message: string
}

export class DittoHTTPError extends Error {
  readonly status: number
  readonly payload?: unknown
  readonly bodyText?: string

  constructor(
    status: number,
    message: string,
    options: {
      payload?: unknown
      bodyText?: string
      cause?: unknown
    } = {}
  ) {
    super(message, { cause: options.cause })
    this.name = "DittoHTTPError"
    this.status = status
    this.payload = options.payload
    this.bodyText = options.bodyText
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
    } = {}
  ) {
    super(
      payload.status,
      options.userMessage ?? `HTTP ${payload.status}: ${payload.message}`,
      {
        payload,
        bodyText: options.bodyText,
        cause: options.cause,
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
  constructor(public readonly problem: ProblemDetail) {
    super(problem.status, problem.detail || problem.title, { payload: problem })
    this.name = "ProblemDetailError"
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

export function hasErrorStatus(error: unknown, status: number): boolean {
  return getErrorStatus(error) === status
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

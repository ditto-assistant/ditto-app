export const ErrorPaymentRequired = new Error(
  "Payment Required. Please check your token balance.",
  {
    cause: {
      status: 402,
      message: "Payment Required. Please check your token balance.",
    },
  }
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

export class ProblemDetailError extends Error {
  constructor(public readonly problem: ProblemDetail) {
    super(problem.detail || problem.title)
    this.name = "ProblemDetailError"
  }
}

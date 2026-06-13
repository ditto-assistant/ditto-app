import { z, ZodType } from "zod"
import type { ZodIssue } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { Result } from "@/types/common"
import {
  AuthRequiredError,
  DittoBackendError,
  DittoHTTPError,
  ErrorPaymentRequired,
  isBackendErrorPayload,
  isProblemDetail,
  ProblemDetailError,
  ResponseValidationError,
} from "@/types/errors"
import { fetchWithDittoHeaders } from "./fetch"

export interface FetchDittoAPIOptions {
  /** HTTP method (default: "GET") */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  /** Request body for non-GET requests */
  body?: unknown
  /** Additional headers */
  headers?: Record<string, string>
  /** Browser HTTP cache mode for this request */
  cache?: RequestCache
}

/**
 * Core fetch + validate function for Ditto API calls.
 *
 * Used by both:
 * - `useDittoQuery` (hook layer)
 * - API functions like `getUser()` (imperative layer)
 *
 * @example
 * ```ts
 * // In an API function
 * export async function getUser(): Promise<Result<User>> {
 *   return fetchDittoAPI(
 *     (userId) => `/api/v2/users/${userId}`,
 *     UserSchema
 *   )
 * }
 *
 * // With options
 * export async function updateUser(data: UpdateData): Promise<Result<User>> {
 *   return fetchDittoAPI(
 *     (userId) => `/api/v2/users/${userId}`,
 *     UserSchema,
 *     { method: "PATCH", body: data }
 *   )
 * }
 * ```
 */
export async function fetchDittoAPI<TSchema extends ZodType<unknown>>(
  url: string | ((userId: string) => string),
  schema: TSchema,
  options: FetchDittoAPIOptions = {}
): Promise<Result<z.infer<TSchema>>> {
  try {
    const resolvedUrl =
      typeof url === "string"
        ? url.startsWith("http")
          ? url
          : `${getAPIBaseURL()}${url}`
        : url
    const response = await fetchWithDittoHeaders(resolvedUrl, {
      method: options.method ?? "GET",
      cache: options.cache,
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    })
    if (response.status === 401) {
      return { err: new AuthRequiredError() }
    }
    const contentLength = response.headers.get("content-length")
    let text = ""
    try {
      text = await response.text()
    } catch (error) {
      if (!response.ok) {
        return {
          err: new DittoHTTPError(
            response.status,
            `HTTP ${response.status}: Unknown error`,
            { cause: error, bodyText: "Unknown error" }
          ),
        }
      }
      throw error
    }

    if (!response.ok) {
      return {
        err: parseDittoErrorResponse(response, text),
      }
    }

    if (response.status === 204 || contentLength === "0" || !text) {
      return { ok: undefined as z.infer<TSchema> }
    }

    const contentType = response.headers.get("content-type") ?? ""
    if (contentType && !isJSONContentType(contentType)) {
      return {
        err: new DittoHTTPError(
          response.status,
          `Expected JSON response but received ${contentType}`,
          { bodyText: text }
        ),
      }
    }

    const rawData: unknown = JSON.parse(text)
    const parseResult = schema.safeParse(rawData)
    if (!parseResult.success) {
      console.error("[fetchDittoAPI] Response validation failed", {
        path: resolvedUrl,
        issues: summarizeZodIssues(parseResult.error.issues),
      })
      return {
        err: new ResponseValidationError(
          `Invalid response: ${parseResult.error.message}`,
          { cause: parseResult.error }
        ),
      }
    }
    return { ok: parseResult.data }
  } catch (error) {
    console.error("[fetchDittoAPI] Error:", error)
    return {
      err: error instanceof Error ? error : new Error("Unknown error occurred"),
    }
  }
}

function summarizeZodIssues(issues: ZodIssue[]) {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join(".") : "(root)",
    code: issue.code,
    message: issue.message,
  }))
}

function isJSONContentType(contentType: string): boolean {
  const normalized = contentType.toLowerCase().split(";")[0]?.trim() ?? ""
  return normalized === "application/json" || normalized.endsWith("+json")
}

/**
 * Throwing version of fetchDittoAPI for use in query functions.
 * Converts Result<T> to Promise<T>, throwing on error.
 */
export async function fetchDittoAPIOrThrow<TSchema extends ZodType<unknown>>(
  url: string | ((userId: string) => string),
  schema: TSchema,
  options: FetchDittoAPIOptions = {}
): Promise<z.infer<TSchema>> {
  const result = await fetchDittoAPI(url, schema, options)
  if (result.err) {
    throw result.err
  }
  if (!("ok" in result)) {
    throw new Error("No data returned")
  }
  // Handle 204 No Content responses
  if (result.ok === undefined) {
    return undefined as z.infer<TSchema>
  }
  return result.ok
}

function parseDittoErrorResponse(response: Response, text: string): Error {
  const contentType = response.headers.get("content-type") ?? ""
  const trimmedText = text.trim()

  if (contentType.includes("application/problem+json")) {
    const parsed = tryParseJSON(trimmedText)
    if (isProblemDetail(parsed)) {
      return new ProblemDetailError(parsed)
    }
  }

  const parsed = tryParseJSON(trimmedText)
  if (isBackendErrorPayload(parsed)) {
    if (parsed.status === 402) return ErrorPaymentRequired
    return new DittoBackendError(parsed, { bodyText: trimmedText })
  }

  if (response.status === 402) {
    return ErrorPaymentRequired
  }

  if (
    parsed &&
    typeof parsed === "object" &&
    "message" in parsed &&
    typeof (parsed as { message?: unknown }).message === "string"
  ) {
    return new DittoHTTPError(
      response.status,
      `HTTP ${response.status}: ${(parsed as { message: string }).message}`,
      { payload: parsed, bodyText: trimmedText }
    )
  }

  if (
    parsed &&
    typeof parsed === "object" &&
    "error" in parsed &&
    typeof (parsed as { error?: unknown }).error === "string"
  ) {
    return new DittoHTTPError(
      response.status,
      `HTTP ${response.status}: ${(parsed as { error: string }).error}`,
      { payload: parsed, bodyText: trimmedText }
    )
  }

  return new DittoHTTPError(
    response.status,
    `HTTP ${response.status}: ${trimmedText || "Unknown error"}`,
    { bodyText: trimmedText || "Unknown error" }
  )
}

function tryParseJSON(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

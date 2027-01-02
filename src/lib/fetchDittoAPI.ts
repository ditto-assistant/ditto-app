import { z, ZodType } from "zod"
import type { User } from "firebase/auth"
import type { ZodIssue } from "zod"
import { PassphraseKdfSchema } from "./sovereign/kdfParams"
import { getAPIBaseURL } from "@/firebaseConfig"
import { Result } from "@/types/common"
import {
  AuthRequiredError,
  DittoBackendError,
  DittoHTTPError,
  ErrorPaymentRequired,
  isBackendErrorPayload,
  isProblemDetail,
  NonJSONResponseError,
  ProblemDetailError,
  ResponseValidationError,
} from "@/types/errors"
import {
  fetchWithDittoHeaders,
  fetchWithDittoHeadersForUser,
  waitForAuthReady,
} from "./fetch"
import { abortable } from "./abortable"
import { AccountTransitionPendingError } from "./principalGate"

export interface FetchDittoAPIOptions {
  /** HTTP method (default: "GET") */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  /**
   * Request body for non-GET requests. Anything but a FormData is sent as
   * JSON; a FormData is passed through untouched so the browser can set the
   * multipart boundary itself (a hand-set Content-Type makes the server unable
   * to parse the parts).
   */
  body?: unknown
  /** Additional headers */
  headers?: Record<string, string>
  /** Browser HTTP cache mode for this request */
  cache?: RequestCache
  /** Abort signal so latency-sensitive callers can cancel in-flight requests */
  signal?: AbortSignal
  /** Cookie policy for cross-origin first-party API surfaces such as iframes. */
  credentials?: RequestCredentials
  /**
   * Immutable Firebase principal for account-scoped async workflows. Left out,
   * the current user; `null` is nobody, and the request is refused.
   */
  user?: User | null
  /** Drop a request if the active account no longer matches its captured URL scope. */
  expectedUserID?: string
  /**
   * Let the browser finish this request after the document is discarded.
   * Used by the composer-draft unload flush, where a cancelled request means
   * the server copy of someone's unsent text stays stale.
   */
  keepalive?: boolean
}

const credentialField =
  /[{,]"(?:passphrase|currentPassphrase|newPassphrase|recoveryCode)":/i

function containsVaultCredential(url: unknown, body: string) {
  if (!credentialField.test(body)) return false
  if (url !== "/api/v6/sovereign/enroll") return true
  // v1 keybags call the public KDF parameters "passphrase". Exclude only
  // that exact, strictly validated object from inspection of the wire JSON.
  const copy = JSON.parse(body)
  const params = copy?.kdfParams
  if (
    params?.v !== 1 ||
    !PassphraseKdfSchema.safeParse(params.passphrase).success
  )
    return true
  delete params.passphrase
  return credentialField.test(JSON.stringify(copy))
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
  if (options.user === null) return { err: new AccountTransitionPendingError() }
  try {
    const resolvedUrl =
      typeof url === "string"
        ? url.startsWith("http")
          ? url
          : `${getAPIBaseURL()}${url}`
        : url
    const isForm =
      typeof FormData !== "undefined" && options.body instanceof FormData
    // Capture the same principal for both calls. Never infer eligibility
    // from the client feature flag, a missing field, or a cached keyring.
    // Inspect exactly the bytes we'll send, including toJSON output. Refuse
    // unknown destinations even when an account can still use legacy Secrets.
    const body = isForm
      ? (options.body as FormData)
      : options.body
        ? JSON.stringify(options.body)
        : undefined
    const passwordRequest =
      typeof body === "string" && containsVaultCredential(url, body)
    if (
      body &&
      typeof body !== "string" &&
      Array.from(body.keys()).some((k) =>
        /^(?:passphrase|currentPassphrase|newPassphrase|recoveryCode)$/i.test(k)
      )
    )
      return {
        err: new Error("Vault credentials cannot be uploaded as form data"),
      }
    if (
      passwordRequest &&
      (typeof url !== "string" ||
        !/^\/api\/(?:v5\/(?:secrets(?:[/?]|$)|graphs\/[^/?]+\/encryption(?:[/?]|$))|v2\/users\/[^/?]+\/automations\/[^/?]+\/event-triggers$)/.test(
          url
        ) ||
        /(?:[\\\t\r\n#]|%2e|%2f|%5c|\/\.\.?(?:[/?]|$))/i.test(url))
    )
      return {
        err: new Error("Vault credentials cannot be sent to this destination"),
      }
    const principal =
      options.expectedUserID || passwordRequest
        ? (options.user ?? (await abortable(options.signal, waitForAuthReady)))
        : options.user
    if (options.expectedUserID && principal?.uid !== options.expectedUserID) {
      return { err: new AccountTransitionPendingError() }
    }
    if (passwordRequest) {
      const base = getAPIBaseURL()
      if (
        !principal ||
        typeof resolvedUrl !== "string" ||
        !resolvedUrl.startsWith(base + "/api/")
      )
        return { err: new Error("Cannot verify vault access") }
      const policy = await fetchWithDittoHeadersForUser(
        principal,
        base + "/api/v5/secrets/keyring",
        {
          method: "GET",
          cache: "no-store",
          redirect: "error",
          signal: options.signal,
        }
      )
      if (
        !policy.ok ||
        (await policy.json().catch(() => null))?.legacyPasswordAllowed !==
          true ||
        base !== getAPIBaseURL() ||
        (await abortable(options.signal, waitForAuthReady))?.uid !==
          principal.uid
      ) {
        return {
          err: new Error(
            "Legacy password access unavailable. Unlock your vault on this device."
          ),
        }
      }
    }
    const requestOptions: RequestInit = {
      ...(passwordRequest ? { redirect: "error" as const } : {}),
      method: options.method ?? "GET",
      cache: options.cache,
      keepalive: options.keepalive,
      signal: options.signal,
      credentials: options.credentials,
      headers: isForm
        ? { ...options.headers }
        : {
            "Content-Type": "application/json",
            ...options.headers,
          },
      body,
    }
    const response = principal
      ? await fetchWithDittoHeadersForUser(
          principal,
          resolvedUrl,
          requestOptions
        )
      : await fetchWithDittoHeaders(resolvedUrl, requestOptions)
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

    if (
      response.status === 204 ||
      response.status === 205 ||
      contentLength === "0" ||
      !text.trim()
    ) {
      return { ok: undefined as z.infer<TSchema> }
    }

    let rawData: unknown
    try {
      rawData = JSON.parse(text)
    } catch (cause) {
      return {
        err: new NonJSONResponseError(
          "Ditto returned an unexpected response. This action may not be available on the current server yet. Please try again after the service has updated.",
          {
            cause,
            responseStatus: response.status,
            responseContentType: response.headers.get("content-type") ?? "",
          }
        ),
      }
    }
    const parseResult = schema.safeParse(rawData)
    if (!parseResult.success) {
      console.error("[fetchDittoAPI] Response validation failed", {
        path: resolvedUrl,
        issues: summarizeZodIssues(parseResult.error.issues),
      })
      // The zod issue list stays on `cause` (and in the console line above);
      // the message is what a surface would show if it rendered it raw.
      return {
        err: new ResponseValidationError(
          "Ditto returned a response this version of the app doesn't understand.",
          { cause: parseResult.error }
        ),
      }
    }
    return { ok: parseResult.data }
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError"))
      console.error("[fetchDittoAPI] Error:", error)
    return {
      err:
        error instanceof Error || error instanceof DOMException
          ? error
          : new Error("Unknown error occurred"),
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

/**
 * Map a non-OK Response + body text to a typed Ditto error. Exported so
 * raw-fetch call sites (multipart uploads, blob downloads) can produce the
 * same error shapes as fetchDittoAPI instead of opaque `HTTP 4xx: {…}`
 * strings.
 */
export function parseDittoErrorResponse(
  response: Response,
  text: string
): Error {
  const contentType = response.headers.get("content-type") ?? ""
  const trimmedText = text.trim()
  // Every backend response carries its request id; the error body repeats it
  // as `ref`. Either finds the log line and the error_events row.
  const referenceId = response.headers.get("request-id") ?? undefined

  if (contentType.includes("application/problem+json")) {
    const parsed = tryParseJSON(trimmedText)
    if (isProblemDetail(parsed)) {
      return new ProblemDetailError(parsed, referenceId)
    }
  }

  const parsed = tryParseJSON(trimmedText)
  if (isBackendErrorPayload(parsed)) {
    if (parsed.status === 402 && !parsed.action && !parsed.ref) {
      return ErrorPaymentRequired
    }
    return new DittoBackendError(parsed, {
      bodyText: trimmedText,
      referenceId: parsed.ref ?? referenceId,
      userMessage:
        parsed.status === 402 ? ErrorPaymentRequired.message : undefined,
    })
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
      { payload: parsed, bodyText: trimmedText, referenceId }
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
      { payload: parsed, bodyText: trimmedText, referenceId }
    )
  }

  return new DittoHTTPError(
    response.status,
    `HTTP ${response.status}: ${/^\s*</.test(text) || contentType.includes("text/html") ? "The service is temporarily unavailable. Please try again shortly." : trimmedText || "Unknown error"}`,
    {
      payload: parsed && typeof parsed === "object" ? parsed : undefined,
      bodyText: trimmedText || "Unknown error",
      referenceId,
    }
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

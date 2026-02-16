import { ZodType, z } from "zod"
import { BASE_URL } from "@/firebaseConfig"
import { Result } from "@/types/common"
import { ErrorPaymentRequired } from "@/types/errors"
import { fetchWithDittoHeaders } from "./fetch"

export interface FetchDittoAPIOptions {
  /** HTTP method (default: "GET") */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  /** Request body for non-GET requests */
  body?: unknown
  /** Additional headers */
  headers?: Record<string, string>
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
          : `${BASE_URL}${url}`
        : url
    const response = await fetchWithDittoHeaders(resolvedUrl, {
      method: options.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    })
    if (response.status === 401) {
      return { err: "User not logged in" }
    }
    if (response.status === 402) {
      return { err: ErrorPaymentRequired.message }
    }
    if (!response.ok) {
      const errorText = await response.text().catch(() => "Unknown error")
      console.error("[fetchDittoAPI] Request failed:", {
        url: resolvedUrl,
        status: response.status,
        statusText: response.statusText,
        errorPreview: errorText.substring(0, 200),
      })
      return { err: `HTTP ${response.status}: ${errorText}` }
    }
    if (response.status === 204) {
      return { ok: undefined as z.infer<TSchema> }
    }
    const rawData: unknown = await response.json()
    const parseResult = schema.safeParse(rawData)
    if (!parseResult.success) {
      console.error(
        `"[fetchDittoAPI] Zod validation failed: for path ${resolvedUrl}`,
        z.treeifyError(parseResult.error)
      )
      return { err: `Invalid response: ${parseResult.error.message}` }
    }
    return { ok: parseResult.data }
  } catch (error) {
    console.error("[fetchDittoAPI] Error:", {
      url: typeof url === "string" ? url : "dynamic",
      error,
    })
    return {
      err: error instanceof Error ? error.message : "Unknown error occurred",
    }
  }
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
    throw new Error(result.err)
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

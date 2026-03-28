/**
 * Simulator-mode replacement for @/lib/fetchDittoAPI.
 * Uses mockFetch directly — no Firebase, no BASE_URL from firebaseConfig.
 */

import { z, ZodType } from "zod"
import { Result } from "@/types/common"
import {
  ErrorPaymentRequired,
  isProblemDetail,
  ProblemDetailError,
} from "@/types/errors"
import { fetchWithDittoHeaders } from "./mockFetch"

export interface FetchDittoAPIOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  body?: unknown
  headers?: Record<string, string>
}

export async function fetchDittoAPI<TSchema extends ZodType<unknown>>(
  url: string | ((userId: string) => string),
  schema: TSchema,
  options: FetchDittoAPIOptions = {}
): Promise<Result<z.infer<TSchema>>> {
  try {
    const response = await fetchWithDittoHeaders(url, {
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
      const contentType = response.headers.get("content-type") ?? ""
      if (contentType.includes("application/problem+json")) {
        try {
          const problem: unknown = await response.json()
          if (isProblemDetail(problem)) {
            throw new ProblemDetailError(problem)
          }
        } catch (e) {
          if (e instanceof ProblemDetailError) throw e
        }
      }
      const errorText = await response.text().catch(() => "Unknown error")
      return { err: `HTTP ${response.status}: ${errorText}` }
    }
    const contentLength = response.headers.get("content-length")
    if (response.status === 204 || contentLength === "0") {
      return { ok: undefined as z.infer<TSchema> }
    }
    const text = await response.text()
    if (!text) {
      return { ok: undefined as z.infer<TSchema> }
    }
    const rawData: unknown = JSON.parse(text)
    const parseResult = schema.safeParse(rawData)
    if (!parseResult.success) {
      console.error(
        `"[fetchDittoAPI] Zod validation failed: for path ${url}`,
        z.treeifyError(parseResult.error)
      )
      return { err: `Invalid response: ${parseResult.error.message}` }
    }
    return { ok: parseResult.data }
  } catch (error) {
    console.error("[fetchDittoAPI] Error:", error)
    return {
      err: error instanceof Error ? error.message : "Unknown error occurred",
    }
  }
}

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
  if (result.ok === undefined) {
    return undefined as z.infer<TSchema>
  }
  return result.ok
}

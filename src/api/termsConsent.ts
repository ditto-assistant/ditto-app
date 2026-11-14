import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

/**
 * A consent request opened by `heyditto consent` or the request_consent MCP
 * tool (DITTO-2772): an agent, or the person's own CLI, asks the account's
 * owner to accept the Terms of Service and AI processing. The owner opens
 * /mcp/consent?code=..., accepts on the consent step, and the page completes
 * the request so the agent can continue.
 */
export const TermsConsentRequestSchema = z.object({
  status: z.enum(["pending", "completed", "expired"]),
  expiresAt: z.string(),
  clientKind: z.string().optional(),
  cliVersion: z.string().optional(),
  forThisAccount: z.boolean(),
  fromAgent: z.boolean(),
})
export type TermsConsentRequest = z.infer<typeof TermsConsentRequestSchema>

function path(code: string, suffix = ""): string {
  return `/api/v5/terms-consent/${encodeURIComponent(code)}${suffix}`
}

export function getTermsConsentRequest(
  code: string
): Promise<Result<TermsConsentRequest>> {
  return fetchDittoAPI(path(code), TermsConsentRequestSchema)
}

export function completeTermsConsentRequest(
  code: string
): Promise<Result<TermsConsentRequest>> {
  return fetchDittoAPI(path(code, "/complete"), TermsConsentRequestSchema, {
    method: "POST",
    body: {},
  })
}

/** The backend's refusal code on a failed call, if any. */
export function termsConsentErrorCode(err: unknown): string | undefined {
  const payload = (err as { payload?: unknown } | null)?.payload
  const code = (payload as { code?: unknown } | null)?.code
  return typeof code === "string" ? code : undefined
}

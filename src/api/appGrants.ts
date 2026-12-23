import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// One app data-sharing grant (active, pending, revoked, or declined).
export const AppGrantSchema = z.object({
  id: z.number(),
  appID: z.string(),
  scope: z.string(),
  kgID: z.string(),
  isMain: z.boolean().default(false),
  status: z.string(),
  revocable: z.boolean().default(true),
  grantedAt: z.coerce.date(),
  expiresAt: z.coerce.date().optional().nullable(),
  revokedAt: z.coerce.date().optional().nullable(),
  // Populated on PENDING requests so the consent screen is auditable: the
  // requesting app's display name and the admin account's owner email.
  appName: z.string().optional().default(""),
  adminEmail: z.string().optional().default(""),
})

// Per-connected-app summary: display name + launch URL ("Open / Sign in with
// Ditto" target — the dev's app_url; empty when unset).
export const AppConnSchema = z.object({
  appID: z.string(),
  name: z.string().default(""),
  launchURL: z.string().optional().default(""),
})

export const AppGrantsResponseSchema = z.object({
  grants: z.array(AppGrantSchema).default([]),
  pending: z.array(AppGrantSchema).default([]),
  apps: z.array(AppConnSchema).default([]),
})

export type AppConn = z.infer<typeof AppConnSchema>
export type AppGrant = z.infer<typeof AppGrantSchema>
export type AppGrantsResponse = z.infer<typeof AppGrantsResponseSchema>

const OkSchema = z.object({ ok: z.boolean().default(true) })

export function getAppGrants(): Promise<Result<AppGrantsResponse>> {
  return fetchDittoAPI("/api/v5/app-grants", AppGrantsResponseSchema)
}

export function approveAppGrants(
  appID: string,
  scopes: string[]
): Promise<Result<z.infer<typeof OkSchema>>> {
  return fetchDittoAPI("/api/v5/app-grants/approve", OkSchema, {
    method: "POST",
    body: { appID, scopes },
  })
}

export function declineAppGrants(
  appID: string,
  scopes: string[]
): Promise<Result<z.infer<typeof OkSchema>>> {
  return fetchDittoAPI("/api/v5/app-grants/decline", OkSchema, {
    method: "POST",
    body: { appID, scopes },
  })
}

/** Revoke specific scopes, or the whole app when scopes is empty. */
export function revokeAppGrants(
  appID: string,
  scopes: string[] = []
): Promise<Result<z.infer<typeof OkSchema>>> {
  return fetchDittoAPI("/api/v5/app-grants/revoke", OkSchema, {
    method: "POST",
    body: { appID, scopes },
  })
}

// ===========================================================================
// OAuth consent requests (the returnable consent-URL flow, /apps/consent/{id})
// ===========================================================================

// The poll/screen view of a consent request, returned by
// GET /api/v5/consent-requests/{id}. Mirrors the backend ConsentRequestView. It
// carries no secret and is public-read, so the screen can fetch it before the
// user authenticates. `requestedScopes` is the frozen set the app asked for; the
// user approves only a subset of these and main-KG scopes are never pre-checked.
export const ConsentRequestSchema = z.object({
  consentID: z.string().default(""),
  appID: z.string().default(""),
  appName: z.string().optional().default(""),
  adminEmail: z.string().optional().default(""),
  // pending | approved | declined | expired | consumed
  status: z.string().default("pending"),
  requestedScopes: z.array(z.string()).default([]),
  // Present only once the request is approved (the issued subset).
  approvedScopes: z.array(z.string()).optional().default([]),
  state: z.string().optional().default(""),
  callbackStatus: z.string().optional().default(""),
  expiresAt: z.string().optional().default(""),
  consumedAt: z.string().optional().default(""),
})

export const ConsentRequestResponseSchema = z.object({
  consentRequest: ConsentRequestSchema,
})

export type ConsentRequest = z.infer<typeof ConsentRequestSchema>

const ConsentDecisionSchema = z.object({
  ok: z.boolean().default(true),
  status: z.string().default(""),
  approvedScopes: z.array(z.string()).default([]),
  consentID: z.string().default(""),
})

export type ConsentDecision = z.infer<typeof ConsentDecisionSchema>

/** Fetch a consent request by its single-use id (public-read poll + screen). */
export function getConsentRequest(
  id: string
): Promise<Result<z.infer<typeof ConsentRequestResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/consent-requests/${encodeURIComponent(id)}`,
    ConsentRequestResponseSchema,
    { cache: "no-store" }
  )
}

/**
 * Approve a consent request, posting ONLY the user-checked subset of scopes.
 * The server re-validates approved ⊆ requested and issues exactly that subset;
 * the checkbox state here is never trusted on its own.
 */
export function approveConsentRequest(
  id: string,
  approvedScopes: string[]
): Promise<Result<ConsentDecision>> {
  return fetchDittoAPI(
    `/api/v5/consent-requests/${encodeURIComponent(id)}/approve`,
    ConsentDecisionSchema,
    { method: "POST", body: { approvedScopes } }
  )
}

/** Decline a consent request (declines everything). */
export function declineConsentRequest(
  id: string
): Promise<Result<ConsentDecision>> {
  return fetchDittoAPI(
    `/api/v5/consent-requests/${encodeURIComponent(id)}/decline`,
    ConsentDecisionSchema,
    { method: "POST", body: {} }
  )
}

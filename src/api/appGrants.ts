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

export const AppGrantsResponseSchema = z.object({
  grants: z.array(AppGrantSchema).default([]),
  pending: z.array(AppGrantSchema).default([]),
})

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

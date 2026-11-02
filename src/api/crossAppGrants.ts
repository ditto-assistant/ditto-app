import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Cross-app interop grants (Phase 5, doc §2.6). A user authorizes one APPROVED
// app (the grantee) to read another of their apps' isolated KGs (the granter).
// Read-only first (memories:read:app) and select-some by default — a specific
// granter is preferred; an empty/allow-all granter is de-emphasized in the UI.
//
// All endpoints are Firebase-authed and operate ONLY on the calling user's own
// grants — the backend takes the user id from the verified token, never the body.

export const DEFAULT_CROSS_APP_SCOPE = "memories:read:app"

// One persisted cross-app grant. Mirrors the backend CrossAppGrantView; fields
// are tolerant so backend additions / partial rows don't break parsing.
export const CrossAppGrantSchema = z.object({
  id: z.number().optional().default(0),
  granteeAppID: z.string().optional().default(""),
  // "" = allow-all of the user's third-party app KGs (see allowAll).
  granterAppID: z.string().optional().default(""),
  allowAll: z.boolean().optional().default(false),
  scope: z.string().optional().default(DEFAULT_CROSS_APP_SCOPE),
  // active | revoked
  status: z.string().optional().default("active"),
  grantedAt: z.coerce.date().optional(),
  revokedAt: z.coerce.date().optional().nullable(),
})

export type CrossAppGrant = z.infer<typeof CrossAppGrantSchema>

export const CrossAppGrantsResponseSchema = z.object({
  grants: z.array(CrossAppGrantSchema).default([]),
})

export type CrossAppGrantsResponse = z.infer<
  typeof CrossAppGrantsResponseSchema
>

const GrantResponseSchema = z.object({
  grant: CrossAppGrantSchema,
})

const OkSchema = z.object({ ok: z.boolean().default(true) })

export function getCrossAppGrants(): Promise<Result<CrossAppGrantsResponse>> {
  return fetchDittoAPI("/api/v5/cross-app-grants", CrossAppGrantsResponseSchema)
}

export interface CrossAppGrantInput {
  granteeAppID: string
  // Omit (or pass "") to grant allow-all of the user's third-party app KGs.
  granterAppID?: string
  // Defaults to memories:read:app server-side; read-only is the only scope today.
  scope?: string
}

export function grantCrossApp(
  input: CrossAppGrantInput
): Promise<Result<z.infer<typeof GrantResponseSchema>>> {
  return fetchDittoAPI("/api/v5/cross-app-grants", GrantResponseSchema, {
    method: "POST",
    body: {
      granteeAppID: input.granteeAppID,
      ...(input.granterAppID ? { granterAppID: input.granterAppID } : {}),
      ...(input.scope ? { scope: input.scope } : {}),
    },
  })
}

export function revokeCrossApp(
  input: CrossAppGrantInput
): Promise<Result<z.infer<typeof OkSchema>>> {
  return fetchDittoAPI("/api/v5/cross-app-grants/revoke", OkSchema, {
    method: "POST",
    body: {
      granteeAppID: input.granteeAppID,
      ...(input.granterAppID ? { granterAppID: input.granterAppID } : {}),
      ...(input.scope ? { scope: input.scope } : {}),
    },
  })
}

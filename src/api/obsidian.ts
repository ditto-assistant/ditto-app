import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

export const ObsidianConnectionSchema = z.looseObject({
  id: z.string(),
  vaultId: z.string(),
  vaultName: z.string(),
  host: z.string(),
  region: z.string().optional().default(""),
  encryptionVersion: z.number().int().optional().default(3),
  deviceName: z.string().optional().default("Ditto Cloud"),
  lastSyncVersion: z.number().int().optional().default(0),
  lastSyncedAt: z.string().nullable().optional(),
  lastError: z.string().optional().default(""),
  status: z.string().optional().default("connected"),
  createdAt: z.string().optional().default(""),
})
export type ObsidianConnection = z.infer<typeof ObsidianConnectionSchema>

const ObsidianConnectionsListSchema = z.looseObject({
  connections: z
    .array(ObsidianConnectionSchema)
    .nullable()
    .transform((v) => v ?? []),
})

export const ObsidianAuthVaultOptionSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  region: z.string().optional().default(""),
  host: z.string(),
  encryptionVersion: z.number().int().optional().default(3),
  managedEncryption: z.boolean().optional().default(false),
  shared: z.boolean().optional().default(false),
})
export type ObsidianAuthVaultOption = z.infer<
  typeof ObsidianAuthVaultOptionSchema
>

export const ObsidianAuthResultSchema = z.looseObject({
  mfaRequired: z.boolean().optional().default(false),
  sessionToken: z.string().optional().default(""),
  accountName: z.string().optional().default(""),
  accountEmail: z.string().optional().default(""),
  vaults: z
    .array(ObsidianAuthVaultOptionSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
})
export type ObsidianAuthResult = z.infer<typeof ObsidianAuthResultSchema>

const ObsidianConnectionResponseSchema = z.looseObject({
  connection: ObsidianConnectionSchema,
})

const ObsidianDeleteResponseSchema = z.looseObject({
  deleted: z.boolean(),
})

export function listObsidianConnections(): Promise<
  Result<ObsidianConnection[]>
> {
  return fetchDittoAPI(
    () => "/api/v5/obsidian/connections",
    ObsidianConnectionsListSchema
  ).then((r) => (r.err ? r : { ok: r.ok.connections }))
}

export function authObsidianAccount(input: {
  email: string
  password: string
  mfa?: string
}): Promise<Result<ObsidianAuthResult>> {
  return fetchDittoAPI(
    () => "/api/v5/obsidian/auth",
    ObsidianAuthResultSchema,
    {
      method: "POST",
      body: {
        email: input.email,
        password: input.password,
        mfa: input.mfa ?? "",
      },
    }
  )
}

export function connectObsidianVault(input: {
  sessionToken: string
  vaultId: string
  vaultPassword?: string
  deviceName?: string
}): Promise<Result<ObsidianConnection>> {
  return fetchDittoAPI(
    () => "/api/v5/obsidian/connections",
    ObsidianConnectionResponseSchema,
    {
      method: "POST",
      body: {
        sessionToken: input.sessionToken,
        vaultId: input.vaultId,
        vaultPassword: input.vaultPassword ?? "",
        deviceName: input.deviceName ?? "Ditto Cloud",
      },
    }
  ).then((r) => (r.err ? r : { ok: r.ok.connection }))
}

export function testObsidianConnection(
  id: string
): Promise<Result<ObsidianConnection>> {
  return fetchDittoAPI(
    () => `/api/v5/obsidian/connections/${encodeURIComponent(id)}/test`,
    ObsidianConnectionResponseSchema,
    { method: "POST" }
  ).then((r) => (r.err ? r : { ok: r.ok.connection }))
}

export function deleteObsidianConnection(id: string): Promise<Result<boolean>> {
  return fetchDittoAPI(
    () => `/api/v5/obsidian/connections/${encodeURIComponent(id)}`,
    ObsidianDeleteResponseSchema,
    { method: "DELETE" }
  ).then((r) => (r.err ? r : { ok: r.ok === undefined ? true : r.ok.deleted }))
}

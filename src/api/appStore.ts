import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// ===== apps (one Ditto Admin account owns N apps) =====

// One app owned by the admin account. Mirrors the backend AppResponse; all
// fields tolerant so backend additions / partial rows don't break parsing.
export const AppResponseSchema = z.object({
  appID: z.string().optional().default(""),
  name: z.string().optional().default(""),
  enabled: z.boolean().optional().default(false),
  archived: z.boolean().optional().default(false),
  createdAt: z.string().optional().default(""),
})
export type AppResponse = z.infer<typeof AppResponseSchema>

export const AppsListResponseSchema = z.object({
  apps: z.array(AppResponseSchema).default([]),
})

export function listApps(): Promise<
  Result<z.infer<typeof AppsListResponseSchema>>
> {
  return fetchDittoAPI("/api/v5/admin/apps", AppsListResponseSchema)
}

export function createApp(name: string): Promise<Result<AppResponse>> {
  return fetchDittoAPI("/api/v5/admin/apps", AppResponseSchema, {
    method: "POST",
    body: { name },
  })
}

export function updateApp(
  appId: string,
  updates: { name?: string; enabled?: boolean; archived?: boolean }
): Promise<Result<AppResponse>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}`,
    AppResponseSchema,
    {
      method: "PATCH",
      body: updates,
    }
  )
}

// Permanently delete an app the caller owns. The backend removes the app + its
// keys + store metadata but PRESERVES every user's app knowledge graph/memories
// (a dev cannot delete user KGs), so app memory stays portable per user.
export function deleteApp(appId: string): Promise<Result<{ ok?: boolean }>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}`,
    DeleteAppResponseSchema,
    { method: "DELETE" }
  )
}

export const DeleteAppResponseSchema = z.object({
  ok: z.boolean().optional(),
  appID: z.string().optional(),
})

// ===== publish request (dev-facing) =====

// A developer's request to make their app publicly discoverable. Mirrors the
// backend app_publish_requests row (sqlc camelCase keys); only the fields the UI
// renders are declared, all tolerant so backend additions don't break parsing.
export const PublishRequestSchema = z.object({
  appId: z.string().optional().default(""),
  name: z.string().optional().default(""),
  tagline: z.string().optional().default(""),
  description: z.string().optional().default(""),
  iconUrl: z.string().optional().default(""),
  status: z.string().optional().default("pending"),
  reviewNotes: z.string().optional().default(""),
  requestedAt: z.string().optional().default(""),
  reviewedAt: z.string().nullable().optional(),
})
export type PublishRequest = z.infer<typeof PublishRequestSchema>

const IconUploadSchema = z.object({ iconURL: z.string() })

export interface PublishRequestInput {
  name: string
  tagline?: string
  description?: string
  iconURL?: string
}

export function getPublishRequest(
  appId: string
): Promise<Result<PublishRequest>> {
  // 404 when the dev has never submitted — callers treat that as "no request".
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/publish-request`,
    PublishRequestSchema
  )
}

export function submitPublishRequest(
  appId: string,
  input: PublishRequestInput
): Promise<Result<PublishRequest>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/publish-request`,
    PublishRequestSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export function uploadAppIcon(
  appId: string,
  contentType: string,
  dataBase64: string
): Promise<Result<z.infer<typeof IconUploadSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/icon`,
    IconUploadSchema,
    {
      method: "POST",
      body: { contentType, dataBase64 },
    }
  )
}

// ===== TestFlight invites (dev-facing) =====

export const AppInviteSchema = z.object({
  id: z.number().optional().default(0),
  token: z.string().optional().default(""),
  appId: z.string().optional().default(""),
  invitedEmail: z.string().nullable().optional(),
  // The invitee's resolved handle/name (when the invite targeted a user). The
  // raw user id is intentionally NOT exposed by the API.
  invitedUsername: z.string().optional().default(""),
  invitedFirstName: z.string().optional().default(""),
  invitedLastName: z.string().optional().default(""),
  status: z.string().optional().default("pending"),
  createdAt: z.string().optional().default(""),
})
export type AppInvite = z.infer<typeof AppInviteSchema>

export const AppInvitesResponseSchema = z.object({
  invites: z.array(AppInviteSchema).default([]),
})
const CreateInviteResponseSchema = z.object({
  invite: AppInviteSchema,
  acceptURL: z.string().optional().default(""),
})

export function listAppInvites(
  appId: string
): Promise<Result<z.infer<typeof AppInvitesResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/invites`,
    AppInvitesResponseSchema
  )
}

export function createAppInvite(
  appId: string,
  input: {
    email?: string
    username?: string
  }
): Promise<Result<z.infer<typeof CreateInviteResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/admin/apps/${encodeURIComponent(appId)}/invites`,
    CreateInviteResponseSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

// ===== invitee-facing (invites addressed to me) =====

// One tryout invite addressed to the current user, with the auditable requesting
// app name + admin account email so the invitee sees who is asking.
export const MyAppInviteSchema = z.object({
  id: z.number().optional().default(0),
  token: z.string(),
  appId: z.string().optional().default(""),
  status: z.string().optional().default("pending"),
  createdAt: z.string().optional().default(""),
  appName: z.string().optional().default(""),
  iconUrl: z.string().optional().default(""),
  adminEmail: z.string().optional().default(""),
})
export type MyAppInvite = z.infer<typeof MyAppInviteSchema>

export const MyAppInvitesResponseSchema = z.object({
  invites: z.array(MyAppInviteSchema).default([]),
})
const AcceptInviteResponseSchema = z.object({
  ok: z.boolean().default(true),
  appID: z.string().optional().default(""),
  kgID: z.string().optional().default(""),
})

export function listMyAppInvites(): Promise<
  Result<z.infer<typeof MyAppInvitesResponseSchema>>
> {
  return fetchDittoAPI("/api/v5/app-invites", MyAppInvitesResponseSchema)
}

export function acceptAppInvite(
  token: string
): Promise<Result<z.infer<typeof AcceptInviteResponseSchema>>> {
  return fetchDittoAPI(
    `/api/v5/app-invites/${encodeURIComponent(token)}/accept`,
    AcceptInviteResponseSchema,
    { method: "POST" }
  )
}

// ===== public app store catalog =====

export const StoreAppSchema = z.object({
  appId: z.string().optional().default(""),
  name: z.string().optional().default(""),
  tagline: z.string().optional().default(""),
  description: z.string().optional().default(""),
  iconUrl: z.string().optional().default(""),
  approvedAt: z.string().optional().default(""),
})
export type StoreApp = z.infer<typeof StoreAppSchema>

export const StoreAppsResponseSchema = z.object({
  apps: z.array(StoreAppSchema).default([]),
})

export function listStoreApps(): Promise<
  Result<z.infer<typeof StoreAppsResponseSchema>>
> {
  return fetchDittoAPI("/api/v5/apps", StoreAppsResponseSchema)
}

// fileToBase64 reads an image File and returns its raw base64 (no data: prefix),
// for the icon upload endpoint which takes { contentType, dataBase64 }.
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result)
      const comma = result.indexOf(",")
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error ?? new Error("file read failed"))
    reader.readAsDataURL(file)
  })
}

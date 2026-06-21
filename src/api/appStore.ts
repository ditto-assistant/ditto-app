import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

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

export function getPublishRequest(): Promise<Result<PublishRequest>> {
  // 404 when the dev has never submitted — callers treat that as "no request".
  return fetchDittoAPI(
    "/api/v5/admin/app/publish-request",
    PublishRequestSchema
  )
}

export function submitPublishRequest(
  input: PublishRequestInput
): Promise<Result<PublishRequest>> {
  return fetchDittoAPI(
    "/api/v5/admin/app/publish-request",
    PublishRequestSchema,
    {
      method: "POST",
      body: input,
    }
  )
}

export function uploadAppIcon(
  contentType: string,
  dataBase64: string
): Promise<Result<z.infer<typeof IconUploadSchema>>> {
  return fetchDittoAPI("/api/v5/admin/app/icon", IconUploadSchema, {
    method: "POST",
    body: { contentType, dataBase64 },
  })
}

// ===== TestFlight invites (dev-facing) =====

export const AppInviteSchema = z.object({
  id: z.number().optional().default(0),
  token: z.string().optional().default(""),
  appId: z.string().optional().default(""),
  invitedEmail: z.string().nullable().optional(),
  invitedUserId: z.string().nullable().optional(),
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

export function listAppInvites(): Promise<
  Result<z.infer<typeof AppInvitesResponseSchema>>
> {
  return fetchDittoAPI("/api/v5/admin/app/invites", AppInvitesResponseSchema)
}

export function createAppInvite(input: {
  email?: string
  username?: string
}): Promise<Result<z.infer<typeof CreateInviteResponseSchema>>> {
  return fetchDittoAPI(
    "/api/v5/admin/app/invites",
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

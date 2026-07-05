import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

// Ditto staff app-review surface (omniaura-only). Mirrors backend
// pkg/api/v5/staff.go AppReviewItem + the ListAppsForReview response.

export const AppReviewItemSchema = z.object({
  appId: z.string(),
  name: z.string(),
  ownerUid: z.string(),
  ownerEmail: z.string().default(""),
  ownerName: z.string().default(""),
  ownerUsername: z.string().default(""),
  trustTier: z.string().default("unapproved"),
  enabled: z.boolean().default(true),
  publishStatus: z.string().default(""),
  createdAt: z.string().default(""),
  requestedAt: z.string().default(""),
  description: z.string().default(""),
  landingURL: z.string().default(""),
  appURL: z.string().default(""),
  xURL: z.string().default(""),
  youtubeURL: z.string().default(""),
  instagramURL: z.string().default(""),
  linkedinURL: z.string().default(""),
})

export type AppReviewItem = z.infer<typeof AppReviewItemSchema>

export const AppReviewListSchema = z.object({
  apps: z.array(AppReviewItemSchema).default([]),
})

// approveAppPublishRequest / rejectAppPublishRequest act on an app's pending
// publish request (reviewer role required). Returns the raw API result.
export function approveAppPublishRequest(appId: string) {
  return fetchDittoAPI(
    `/api/v5/admin/app-review/requests/${encodeURIComponent(appId)}/approve`,
    z.unknown(),
    { method: "POST" }
  )
}

export function rejectAppPublishRequest(appId: string, reason?: string) {
  return fetchDittoAPI(
    `/api/v5/admin/app-review/requests/${encodeURIComponent(appId)}/reject`,
    z.unknown(),
    { method: "POST", body: { reason: reason ?? "" } }
  )
}

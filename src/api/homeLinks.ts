import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/** Mirrors backend pkg/services/linkindex (DITTO-2397). */
export const HomeLinkPreviewSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  image: z.string().optional(),
  siteName: z.string().optional(),
  author: z.string().optional(),
})

export const HomeLinkSchema = z.object({
  id: z.string(),
  url: z.string(),
  provider: z.string(),
  kind: z.string(),
  ref: z.string().optional(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
  mentionCount: z.number(),
  source: z.string(),
  fromSelf: z.boolean(),
  unread: z.boolean(),
  senderName: z.string().optional(),
  threadName: z.string().optional(),
  preview: HomeLinkPreviewSchema.optional(),
  previewPending: z.boolean(),
})

export const HomeLinksSchema = z.object({
  recent: z.array(HomeLinkSchema),
  missed: z.array(HomeLinkSchema),
  sealed: z.boolean(),
})

export type HomeLink = z.infer<typeof HomeLinkSchema>
export type HomeLinks = z.infer<typeof HomeLinksSchema>

export function homeLinksURL(kgID: string | undefined): string {
  const params = new URLSearchParams()
  if (kgID) params.set("kg", kgID)
  const query = params.toString()
  return `/api/v5/links/home${query ? `?${query}` : ""}`
}

/** Records an open (takes the link out of "missed") or a dismissal. */
export function markHomeLink(id: string, action: "opened" | "dismiss") {
  return fetchDittoAPIOrThrow(
    `/api/v5/links/${encodeURIComponent(id)}/${action}`,
    z.unknown(),
    { method: "POST" }
  )
}

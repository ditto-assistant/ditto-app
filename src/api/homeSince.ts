import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/** Home's "Since you were last here" digest (GET /api/v5/home/since). */
export const HomeSinceKindSchema = z.enum(["memory", "chat", "task"])
export type HomeSinceKind = z.infer<typeof HomeSinceKindSchema>

export const HomeSinceGroupSchema = z.enum([
  "waiting",
  "decided",
  "new",
  "done",
])
export type HomeSinceGroup = z.infer<typeof HomeSinceGroupSchema>

export const HomeSinceItemSchema = z.object({
  id: z.string(),
  kind: HomeSinceKindSchema,
  /** What opens it: a memory pair id, a connector session id or a job id. */
  ref: z.string(),
  title: z.string(),
  excerpt: z.string().optional(),
  who: z.string().optional(),
  provider: z.string().optional(),
  status: z.string().optional(),
  at: z.string(),
})
export type HomeSinceItem = z.infer<typeof HomeSinceItemSchema>

export const HomeSinceBulletSchema = z.object({
  group: HomeSinceGroupSchema.optional(),
  text: z.string(),
  sources: z.array(z.string()).min(1),
})
export type HomeSinceBullet = z.infer<typeof HomeSinceBulletSchema>

export const HomeSinceDigestSchema = z.object({
  since: z.string(),
  until: z.string(),
  firstVisit: z.boolean().optional(),
  capped: z.boolean().optional(),
  generatedAt: z.string(),
  headline: z.string().optional(),
  bullets: z.array(HomeSinceBulletSchema),
  openDecisions: z.array(HomeSinceBulletSchema),
  nextSteps: z.array(HomeSinceBulletSchema),
  items: z.array(HomeSinceItemSchema),
  counts: z.object({
    memories: z.number(),
    chats: z.number(),
    tasks: z.number(),
  }),
  summarized: z.boolean(),
  cached: z.boolean(),
})
export type HomeSinceDigest = z.infer<typeof HomeSinceDigestSchema>

export function homeSinceURL(kgID: string | undefined, path = ""): string {
  const params = new URLSearchParams()
  if (kgID) params.set("graph", kgID)
  const query = params.toString()
  return `/api/v5/home/since${path}${query ? `?${query}` : ""}`
}

/**
 * Records the catch-up. `until` is the digest's own end, so anything that
 * arrived after the card rendered is still news on the next visit.
 */
export function markHomeSinceSeen(kgID: string | undefined, until: string) {
  return fetchDittoAPIOrThrow(homeSinceURL(kgID, "/seen"), z.unknown(), {
    method: "POST",
    body: { until },
  })
}

import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const KnowledgeGraphSharingSettingsSchema = z.object({
  userId: z.string(),
  publicSubscriptionsEnabled: z.boolean(),
  title: z.string().optional().default(""),
  description: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export type KnowledgeGraphSharingSettings = z.infer<
  typeof KnowledgeGraphSharingSettingsSchema
>

export const KnowledgeGraphSubscriptionSchema = z.object({
  id: z.number(),
  subscriberUserId: z.string(),
  graphUserId: z.string(),
  kgId: z.string().optional(),
  graphUsername: z.string(),
  graphFirstName: z.string().optional().default(""),
  graphLastName: z.string().optional().default(""),
  graphTitle: z.string().optional().default(""),
  graphDescription: z.string().optional().default(""),
  graphEnabled: z.boolean(),
  // The owner archived the Space: it is out of memory search (graphEnabled is
  // false) until they restore it. Omitted when false.
  graphArchived: z.boolean().optional(),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export type KnowledgeGraphSubscription = z.infer<
  typeof KnowledgeGraphSubscriptionSchema
>

export const KnowledgeGraphSubscriptionsSchema = z.array(
  KnowledgeGraphSubscriptionSchema
)

export const KnowledgeGraphSubscriberSchema = z.object({
  id: z.number(),
  subscriberUserId: z.string(),
  subscriberUsername: z.string(),
  subscriberFirstName: z.string().optional().default(""),
  subscriberLastName: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})

export type KnowledgeGraphSubscriber = z.infer<
  typeof KnowledgeGraphSubscriberSchema
>

export const KnowledgeGraphSubscribersSchema = z.array(
  KnowledgeGraphSubscriberSchema
)

// kgQuery builds the optional ?kg=<appID> selector for owner-side sharing
// endpoints. Empty (the default) targets the user's main memory.
function kgQuery(kg?: string): string {
  const v = (kg ?? "").trim()
  return v ? `?kg=${encodeURIComponent(v)}` : ""
}

export interface UpdateKnowledgeGraphSharingSettingsInput {
  publicSubscriptionsEnabled: boolean
  title?: string
  description?: string
}

export async function updateKnowledgeGraphSharingSettings(
  input: UpdateKnowledgeGraphSharingSettingsInput,
  kg?: string
) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/kg/sharing-settings${kgQuery(kg)}`
  return await fetchDittoAPIOrThrow(url, KnowledgeGraphSharingSettingsSchema, {
    method: "PATCH",
    body: input,
  })
}

export async function subscribeKnowledgeGraph(handle: string, kgId?: string) {
  // Accept @owner (their personal Space) or @owner/graph-slug (a dedicated graph).
  const normalized = handle.trim().replace(/^@/, "")
  const slashAt = normalized.indexOf("/")
  const username = slashAt >= 0 ? normalized.slice(0, slashAt) : normalized
  const graphSlug = slashAt >= 0 ? normalized.slice(slashAt + 1) : ""
  const url = (userId: string) => `/api/v4/users/${userId}/kg/subscriptions`
  return await fetchDittoAPIOrThrow(url, KnowledgeGraphSubscriptionSchema, {
    method: "POST",
    body: kgId
      ? { username, kgId }
      : graphSlug
        ? { username, graphSlug }
        : { username },
  })
}

export async function unsubscribeKnowledgeGraph(username: string) {
  const normalized = username.trim().replace(/^@/, "")
  const url = (userId: string) =>
    `/api/v4/users/${userId}/kg/subscriptions/${encodeURIComponent(normalized)}`
  return await fetchDittoAPIOrThrow(url, z.void(), { method: "DELETE" })
}

// ===== per-friend sharing (share your graph with specific friends) =====

export const KnowledgeGraphFriendShareSchema = z.object({
  id: z.number(),
  ownerUserId: z.string(),
  friendUserId: z.string(),
  friendUsername: z.string().optional().default(""),
  friendFirstName: z.string().optional().default(""),
  friendLastName: z.string().optional().default(""),
  status: z.string().optional().default("active"),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})
export type KnowledgeGraphFriendShare = z.infer<
  typeof KnowledgeGraphFriendShareSchema
>
export const KnowledgeGraphFriendSharesSchema = z.array(
  KnowledgeGraphFriendShareSchema
)

export async function listKnowledgeGraphFriendShares() {
  const url = (userId: string) => `/api/v4/users/${userId}/kg/friend-shares`
  return await fetchDittoAPIOrThrow(url, KnowledgeGraphFriendSharesSchema)
}

export async function shareKnowledgeGraphWithFriend(
  username: string,
  kg?: string
) {
  const normalized = username.trim().replace(/^@/, "")
  const url = (userId: string) =>
    `/api/v4/users/${userId}/kg/friend-shares${kgQuery(kg)}`
  return await fetchDittoAPIOrThrow(url, KnowledgeGraphFriendShareSchema, {
    method: "POST",
    body: { username: normalized },
  })
}

export async function revokeKnowledgeGraphFriendShare(
  username: string,
  kg?: string
) {
  const normalized = username.trim().replace(/^@/, "")
  const url = (userId: string) =>
    `/api/v4/users/${userId}/kg/friend-shares/${encodeURIComponent(normalized)}${kgQuery(kg)}`
  return await fetchDittoAPIOrThrow(url, z.void(), { method: "DELETE" })
}

// ===== incoming shares (graphs friends have shared WITH me) =====

export const KnowledgeGraphShareToMeSchema = z.object({
  id: z.number(),
  graphUserId: z.string(),
  kgId: z.string(),
  graphUsername: z.string(),
  graphFirstName: z.string().optional().default(""),
  graphLastName: z.string().optional().default(""),
  graphTitle: z.string().optional().default(""),
  graphDescription: z.string().optional().default(""),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})
export type KnowledgeGraphShareToMe = z.infer<
  typeof KnowledgeGraphShareToMeSchema
>
export const KnowledgeGraphSharesToMeSchema = z.array(
  KnowledgeGraphShareToMeSchema
)

export async function listKnowledgeGraphSharesToMe() {
  const url = (userId: string) => `/api/v4/users/${userId}/kg/shared-with-me`
  return await fetchDittoAPIOrThrow(url, KnowledgeGraphSharesToMeSchema)
}

export async function dismissKnowledgeGraphShare(
  username: string,
  kgId?: string
) {
  const normalized = username.trim().replace(/^@/, "")
  const url = (userId: string) =>
    `/api/v4/users/${userId}/kg/shared-with-me/${encodeURIComponent(normalized)}/dismiss${kgId ? `?kgId=${encodeURIComponent(kgId)}` : ""}`
  return await fetchDittoAPIOrThrow(url, z.void(), { method: "POST" })
}

export function shareToMeDisplayName(
  share: Pick<
    KnowledgeGraphShareToMe,
    "graphFirstName" | "graphLastName" | "graphUsername" | "graphTitle"
  >
) {
  const title = share.graphTitle.trim()
  if (title) return title
  const name = [share.graphFirstName, share.graphLastName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ")
  return name || `@${share.graphUsername}`
}

export function friendShareDisplayName(
  share: Pick<
    KnowledgeGraphFriendShare,
    "friendFirstName" | "friendLastName" | "friendUsername"
  >
) {
  const name = [share.friendFirstName, share.friendLastName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ")
  return name || `@${share.friendUsername}`
}

export function knowledgeGraphDisplayName(
  graph: Pick<
    KnowledgeGraphSubscription,
    "graphFirstName" | "graphLastName" | "graphUsername" | "graphTitle"
  >
) {
  const title = graph.graphTitle.trim()
  if (title) return title
  const name = [graph.graphFirstName, graph.graphLastName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ")
  return name || `@${graph.graphUsername}`
}

export function subscriberDisplayName(
  subscriber: Pick<
    KnowledgeGraphSubscriber,
    "subscriberFirstName" | "subscriberLastName" | "subscriberUsername"
  >
) {
  const name = [subscriber.subscriberFirstName, subscriber.subscriberLastName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ")
  return name || `@${subscriber.subscriberUsername}`
}

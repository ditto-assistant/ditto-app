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
  graphUsername: z.string(),
  graphFirstName: z.string().optional().default(""),
  graphLastName: z.string().optional().default(""),
  graphTitle: z.string().optional().default(""),
  graphDescription: z.string().optional().default(""),
  graphEnabled: z.boolean(),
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

export interface UpdateKnowledgeGraphSharingSettingsInput {
  publicSubscriptionsEnabled: boolean
  title?: string
  description?: string
}

export async function updateKnowledgeGraphSharingSettings(
  input: UpdateKnowledgeGraphSharingSettingsInput
) {
  const url = (userId: string) => `/api/v4/users/${userId}/kg/sharing-settings`
  return await fetchDittoAPIOrThrow(url, KnowledgeGraphSharingSettingsSchema, {
    method: "PATCH",
    body: input,
  })
}

export async function subscribeKnowledgeGraph(username: string) {
  const url = (userId: string) => `/api/v4/users/${userId}/kg/subscriptions`
  return await fetchDittoAPIOrThrow(url, KnowledgeGraphSubscriptionSchema, {
    method: "POST",
    body: { username },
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

export async function shareKnowledgeGraphWithFriend(username: string) {
  const normalized = username.trim().replace(/^@/, "")
  const url = (userId: string) => `/api/v4/users/${userId}/kg/friend-shares`
  return await fetchDittoAPIOrThrow(url, KnowledgeGraphFriendShareSchema, {
    method: "POST",
    body: { username: normalized },
  })
}

export async function revokeKnowledgeGraphFriendShare(username: string) {
  const normalized = username.trim().replace(/^@/, "")
  const url = (userId: string) =>
    `/api/v4/users/${userId}/kg/friend-shares/${encodeURIComponent(normalized)}`
  return await fetchDittoAPIOrThrow(url, z.void(), { method: "DELETE" })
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

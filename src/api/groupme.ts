import type { User } from "firebase/auth"
import { z } from "zod"
import { ConnectorAttachmentSchema, ConnectorMessageSchema } from "./connectors"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

/** Capture both fields before asynchronous work; never resolve another account mid-action. */
export interface GroupMeScope {
  sessionId: string
  user: User
}

export const GroupMePollSchema = z.object({
  id: z.string(),
  title: z.string(),
  options: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      voteCount: z
        .number()
        .nullish()
        .transform((value) => value ?? 0),
      votedByMe: z
        .boolean()
        .nullish()
        .transform((value) => value ?? false),
    })
  ),
  multipleChoice: z.boolean().optional().default(false),
  expiresAt: z
    .string()
    .nullish()
    .transform((value) => value ?? ""),
  closed: z.boolean().optional().default(false),
  totalVotes: z.number().optional().default(0),
  public: z.boolean().optional().default(false),
  canManage: z.boolean().optional().default(false),
})
export type GroupMePoll = z.infer<typeof GroupMePollSchema>

export const GroupMeEventSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional().default(""),
  startsAt: z.string(),
  endsAt: z.string().optional().default(""),
  location: z.string().optional().default(""),
  timeZone: z.string().optional().default(""),
  isAllDay: z.boolean().optional().default(false),
  videoCall: z.boolean().optional().default(false),
  // Provider-native seconds before the event; forms convert from displayed minutes.
  reminders: z.array(z.number()).optional().default([]),
  goingCount: z.number().optional().default(0),
  rsvp: z
    .enum(["going", "not_going", "maybe"])
    .nullable()
    .optional()
    .default(null),
})
export type GroupMeEvent = z.infer<typeof GroupMeEventSchema>

export const GroupMeAlbumSchema = z.object({
  id: z.string(),
  title: z.string(),
  mediaCount: z.number().optional().default(0),
})
export type GroupMeAlbum = z.infer<typeof GroupMeAlbumSchema>
export const GroupMeAlbumDetailSchema = z.object({
  album: GroupMeAlbumSchema,
  items: z.array(ConnectorAttachmentSchema),
  nextCursor: z.string().optional().default(""),
})
export type GroupMeAlbumDetail = z.infer<typeof GroupMeAlbumDetailSchema>
export type GroupMeRichReference = {
  kind: "poll" | "event" | "album"
  id: string
  title?: string
}
export type GroupMeTab = "pins" | "polls" | "events" | "albums"

const page = <T extends z.ZodType>(schema: T) =>
  z.object({
    items: z.array(schema),
    nextCursor: z.string().optional().default(""),
  })
export const GroupMePinsSchema = page(ConnectorMessageSchema)
export const GroupMePollsSchema = page(GroupMePollSchema)
export const GroupMeEventsSchema = page(GroupMeEventSchema)
export const GroupMeAlbumsSchema = page(GroupMeAlbumSchema)

const base = (uid: string, scope: GroupMeScope) =>
  `/api/v5/users/${encodeURIComponent(uid)}/connector-threads/${encodeURIComponent(scope.sessionId)}/groupme`
const withCursor = (route: string, cursor = "") =>
  cursor ? `${route}?cursor=${encodeURIComponent(cursor)}` : route
const request = <T extends z.ZodType>(
  scope: GroupMeScope,
  route: string,
  schema: T,
  options: { method?: "GET" | "POST" | "DELETE"; body?: unknown } = {}
) =>
  fetchDittoAPI((uid) => `${base(uid, scope)}/${route}`, schema, {
    ...options,
    user: scope.user,
  })

export const listGroupMePins = (scope: GroupMeScope, cursor = "") =>
  request(scope, withCursor("pins", cursor), GroupMePinsSchema)
export const listGroupMePolls = (scope: GroupMeScope, cursor = "") =>
  request(scope, withCursor("polls", cursor), GroupMePollsSchema)
export const listGroupMeEvents = (scope: GroupMeScope, cursor = "") =>
  request(scope, withCursor("events", cursor), GroupMeEventsSchema)
export const listGroupMeAlbums = (scope: GroupMeScope, cursor = "") =>
  request(scope, withCursor("albums", cursor), GroupMeAlbumsSchema)
export const getGroupMePoll = (scope: GroupMeScope, id: string) =>
  request(scope, `polls/${encodeURIComponent(id)}`, GroupMePollSchema)
export const getGroupMeEvent = (scope: GroupMeScope, id: string) =>
  request(scope, `events/${encodeURIComponent(id)}`, GroupMeEventSchema)
export const getGroupMeAlbum = (scope: GroupMeScope, id: string, cursor = "") =>
  request(
    scope,
    withCursor(`albums/${encodeURIComponent(id)}`, cursor),
    GroupMeAlbumDetailSchema
  )

export interface CreateGroupMePoll {
  actionId: string
  title: string
  options: { title: string }[]
  multipleChoice: boolean
  public: boolean
  expiresAt?: string
}
export const createGroupMePoll = (
  scope: GroupMeScope,
  body: CreateGroupMePoll
) => request(scope, "polls", GroupMePollSchema, { method: "POST", body })
export const voteGroupMePoll = (
  scope: GroupMeScope,
  id: string,
  optionIds: string[],
  actionId: string
) =>
  request(scope, `polls/${encodeURIComponent(id)}/votes`, GroupMePollSchema, {
    method: "POST",
    body: { optionIds, actionId },
  })

export interface CreateGroupMeEvent {
  actionId: string
  title: string
  description?: string
  startsAt: string
  endsAt?: string
  location?: string
  timeZone: string
  isAllDay: boolean
  videoCall: boolean
  /** Seconds before the event, matching the provider's verified reminder values. */
  reminders?: number[]
}
export const createGroupMeEvent = (
  scope: GroupMeScope,
  body: CreateGroupMeEvent
) => request(scope, "events", GroupMeEventSchema, { method: "POST", body })
export const rsvpGroupMeEvent = (
  scope: GroupMeScope,
  id: string,
  rsvp: "going" | "not_going",
  actionId: string
) =>
  request(scope, `events/${encodeURIComponent(id)}/rsvp`, GroupMeEventSchema, {
    method: "POST",
    body: { rsvp, actionId },
  })
export const createGroupMeAlbum = (
  scope: GroupMeScope,
  title: string,
  actionId: string
) =>
  request(scope, "albums", GroupMeAlbumDetailSchema, {
    method: "POST",
    body: { title, actionId },
  })
export const addGroupMeAlbumMedia = (
  scope: GroupMeScope,
  id: string,
  files: readonly File[],
  actionId: string
) => {
  const body = new FormData()
  body.append("actionId", actionId)
  for (const file of files) body.append("file", file, file.name)
  return request(
    scope,
    `albums/${encodeURIComponent(id)}/media`,
    GroupMeAlbumDetailSchema,
    { method: "POST", body }
  )
}
export const setGroupMePin = (
  scope: GroupMeScope,
  messageId: string,
  pinned: boolean,
  actionId: string
) =>
  request(
    scope,
    `pins/${encodeURIComponent(messageId)}`,
    z.object({ messageId: z.string(), pinned: z.boolean() }),
    { method: pinned ? "POST" : "DELETE", body: { actionId } }
  )

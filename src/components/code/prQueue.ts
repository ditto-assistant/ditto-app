import type { PersonalPullRequest, PersonalPullRequestKind } from "@/api/github"
import type { QueryClient } from "@tanstack/solid-query"

type Queue = {
  identity: string
  kind: PersonalPullRequestKind | "conversations" | "archived"
  filter: string
  page: number
  peopleOnly: boolean
  focused?: boolean
  top: number
  listTop: number
  settledTop?: number
  threadId: string
  remaining: PersonalPullRequest[]
}
// One in-memory cursor per authenticated query client. Do not put filters
// or private PR rows in the URL or retain reactive query data.
const cursors = new WeakMap<QueryClient, Queue>()
export function queueIdentity(
  uid: string | undefined,
  version: number,
  connection?: { id?: string; githubUserId: number } | null
) {
  return uid && connection?.githubUserId
    ? JSON.stringify([uid, version, connection.id, connection.githubUserId])
    : ""
}
export function saveQueue(client: QueryClient, cursor: Queue) {
  if (cursor.identity) cursors.set(client, cursor)
}
export function readQueue(client: QueryClient, identity: string) {
  const cursor = cursors.get(client)
  return identity && identity === cursor?.identity ? cursor : undefined
}
export function clearQueue(client: QueryClient) {
  cursors.delete(client)
}

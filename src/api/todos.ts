import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * The Ditto to-do tracker (backend `GET/POST/PATCH/DELETE /api/v5/todos`,
 * DITTO-2398). A to-do either came from a saved memory (`origin: "extracted"`,
 * with the words it came from in `sourceText`) or was added by the person or an
 * agent.
 */
export const TODO_STATUSES = ["open", "doing", "done", "dropped"] as const
export type TodoStatus = (typeof TODO_STATUSES)[number]

export const TodoLinkSchema = z.object({
  id: z.string(),
  url: z.string(),
  ref: z.string().optional().default(""),
  // Open strings: the backend's link classifier adds providers and kinds.
  provider: z.string().optional().default("web"),
  kind: z.string().optional().default("link"),
  createdAt: z.string().optional().default(""),
})
export type TodoLink = z.infer<typeof TodoLinkSchema>

/** Jira's five priorities: 1 Highest .. 5 Lowest. */
export const TODO_PRIORITIES = [1, 2, 3, 4, 5] as const

// Provider identity is attribution supplied by the importer. It never identifies
// the authenticated actor who wrote the event.
const TodoSourceSchema = z.object({
  provider: z.string(),
  id: z.string(),
  url: z.string(),
  author: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
  mode: z.string().optional(),
  artifactId: z.string().optional(),
  fileName: z.string().optional(),
})
export type TodoSource = z.infer<typeof TodoSourceSchema>

export function originalIssue(source: TodoSource) {
  try {
    const url = new URL(source.url)
    if (url.protocol !== "https:" || url.port || url.username || url.password)
      return
    let ref: string | undefined
    if (source.provider === "github" && url.hostname === "github.com") {
      const parts = /^\/([\w.-]+)\/([\w.-]+)\/issues\/([1-9]\d*)\/?$/.exec(
        url.pathname
      )
      if (parts) ref = parts[2] + "#" + parts[3]
    } else if (
      source.provider === "jira" &&
      /^[a-z0-9-]+\.atlassian\.net$/.test(url.hostname)
    ) {
      ref = /^\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)\/?$/.exec(url.pathname)?.[1]
    } else if (source.provider === "linear" && url.hostname === "linear.app") {
      ref =
        /^\/[A-Za-z0-9_-]+\/issue\/([A-Za-z][A-Za-z0-9_]*-\d+)(?:\/[^/]*)?\/?$/.exec(
          url.pathname
        )?.[1]
    }
    if (ref) return { ref, href: url.origin + url.pathname }
  } catch {
    // Imported text may be incomplete. Keep the issue readable without a link.
  }
}
export const TodoSchema = z.object({
  id: z.string(),
  kgId: z.string().optional().default(""),
  // Kept open: an unknown status from a newer backend degrades to "open"
  // in the view rather than failing the whole list.
  status: z.string(),
  origin: z.string().optional().default("user"),
  title: z.string(),
  notes: z.string().optional().default(""),
  source: TodoSourceSchema.optional(),
  sourceText: z.string().optional(),
  sourcePairId: z.string().optional(),
  sourceKind: z.string().optional(),
  dueAt: z.string().optional(),
  completedAt: z.string().optional(),
  position: z.number().optional().default(0),
  // Jira-style handle, "LIFE-12".
  key: z.string().optional().default(""),
  projectKey: z.string().optional().default("LIFE"),
  number: z.number().optional().default(0),
  priority: z.number().optional().default(3),
  parentId: z.string().optional(),
  links: z.array(TodoLinkSchema).optional().default([]),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})
export type Todo = z.infer<typeof TodoSchema>

const TodoRefSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  status: z.string(),
})
export type TodoRef = z.infer<typeof TodoRefSchema>

/**
 * One to-do looked up on its own, with its epic and the to-dos under it. An
 * older backend sends neither, so missing `children` means "not known".
 */
export const TodoDetailSchema = TodoSchema.extend({
  parent: TodoRefSchema.optional(),
  children: z.array(TodoRefSchema).optional(),
})

export const TodoListSchema = z.object({
  items: z.array(TodoSchema).optional().default([]),
  extractionEnabled: z.boolean().optional().default(false),
})
export type TodoList = z.infer<typeof TodoListSchema>

export function createTodo({
  expectedUserID,
  ...input
}: {
  title: string
  notes?: string
  graph?: string
  parentId?: string
  dueAt?: string
  projectKey?: string
  priority?: number
  expectedUserID?: string
}) {
  return fetchDittoAPIOrThrow("/api/v5/todos", TodoSchema, {
    method: "POST",
    body: input,
    expectedUserID,
  })
}

export interface TodoPatch {
  parentId?: string
  status?: TodoStatus
  priority?: number
  projectKey?: string
  title?: string
  notes?: string
  /** null clears the due date. */
  dueAt?: string | null
}

export function updateTodo(
  id: string,
  patch: TodoPatch,
  expectedUserID?: string
) {
  return fetchDittoAPIOrThrow(
    `/api/v5/todos/${encodeURIComponent(id)}`,
    TodoSchema,
    { method: "PATCH", body: patch, expectedUserID }
  )
}

export function deleteTodo(id: string) {
  return fetchDittoAPIOrThrow(
    `/api/v5/todos/${encodeURIComponent(id)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

/** Board column for a to-do; an unknown status reads as open. */
export function todoColumn(status: string): TodoStatus {
  return (TODO_STATUSES as readonly string[]).includes(status)
    ? (status as TodoStatus)
    : "open"
}

export function addTodoLink(id: string, url: string) {
  return fetchDittoAPIOrThrow(
    `/api/v5/todos/${encodeURIComponent(id)}/links`,
    TodoLinkSchema,
    { method: "POST", body: { url } }
  )
}

export function removeTodoLink(id: string, linkId: string) {
  return fetchDittoAPIOrThrow(
    `/api/v5/todos/${encodeURIComponent(id)}/links/${encodeURIComponent(linkId)}`,
    z.unknown(),
    { method: "DELETE" }
  )
}

/**
 * The href a link chip may navigate to: the URL only when it is http(s).
 * The backend stores only normalized http(s) URLs, but a chip must not depend
 * on that: a `javascript:` or `data:` URL in an href runs when clicked.
 */
export function safeLinkHref(url: string): string | undefined {
  try {
    const { protocol } = new URL(url)
    return protocol === "http:" || protocol === "https:" ? url : undefined
  } catch {
    return undefined
  }
}

const MAX_LINK_LABEL = 60

/** Cut in the middle: addresses on one site often differ only at the end. */
function shortenMiddle(text: string): string {
  if (text.length <= MAX_LINK_LABEL) return text
  const half = (MAX_LINK_LABEL - 1) >> 1
  return `${text.slice(0, half)}…${text.slice(-half)}`
}

/** A link's names from shortest to its full address. */
function linkNames(link: TodoLink): string[] {
  try {
    const { hostname, host, pathname, search, hash } = new URL(link.url)
    const site = hostname.replace(/^www\./, "")
    const address = `${host.replace(/^www\./, "")}${pathname}${search}${hash}`
    return [link.ref || site, shortenMiddle(address), link.url]
  } catch {
    return [link.ref || link.url, link.url]
  }
}

/**
 * Short labels for one to-do's links, by link ID: the issue key or ref when
 * the classifier found one, else the site. Links that would share a label get
 * their address instead, so each can be told from the others.
 */
export function linkLabels(links: readonly TodoLink[]): Map<string, string> {
  const names = links.map(linkNames)
  const labels = names.map((options, index) => {
    const taken = new Set(names.filter((_, other) => other !== index).flat())
    return options.find((name) => !taken.has(name)) ?? options.at(-1)!
  })
  return new Map(links.map((link, index) => [link.id, labels[index]]))
}

const TodoEventSchema = z.object({
  source: TodoSourceSchema.optional(),
  at: z.string(),
  actorUid: z.string().optional(),
  // The actor's profile name or handle, when the backend knows one.
  actorName: z.string().optional(),
  field: z.string(),
  from: z.string().optional(),
  to: z.string().optional(),
  // "agent" when an agent made the change for the actor.
  via: z.string().optional(),
  // Comments only. An older backend sends no ID, so its comments can't change.
  commentId: z.string().optional(),
  editedAt: z.string().optional(),
})
export type TodoEvent = z.infer<typeof TodoEventSchema>
export const TodoHistorySchema = z.object({ events: z.array(TodoEventSchema) })
export function commentTodo(id: string, body: string, expectedUserID?: string) {
  return fetchDittoAPIOrThrow(
    `/api/v5/todos/${encodeURIComponent(id)}/comments`,
    TodoEventSchema,
    { method: "POST", body: { body }, expectedUserID }
  )
}

const commentPath = (id: string, commentId: string) =>
  `/api/v5/todos/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`

/** Replaces your own comment. The backend refuses anyone else's. */
export function editTodoComment(
  id: string,
  commentId: string,
  body: string,
  expectedUserID?: string
) {
  return fetchDittoAPIOrThrow(commentPath(id, commentId), TodoEventSchema, {
    method: "PATCH",
    body: { body },
    expectedUserID,
  })
}

export function deleteTodoComment(
  id: string,
  commentId: string,
  expectedUserID?: string
) {
  return fetchDittoAPIOrThrow(commentPath(id, commentId), z.unknown(), {
    method: "DELETE",
    expectedUserID,
  })
}

const AuditPageSchema = z.object({
  events: z.array(
    TodoEventSchema.extend({
      id: z.string(),
      todoId: z.string(),
      key: z.string(),
    }).passthrough()
  ),
  nextBefore: z.string().optional(),
})
// Do not persist audit records in the query cache or download a partial export.
export async function exportTodoAudit(
  graph: string,
  expectedUserID: string,
  signal: AbortSignal
) {
  const params = new URLSearchParams({ graph: graph === "main" ? "" : graph })
  const seen = new Set<string>()
  const chunks: BlobPart[] = [
    JSON.stringify({ graph }).slice(0, -1) + ',"events":[',
  ]
  for (;;) {
    signal.throwIfAborted()
    const page = await fetchDittoAPIOrThrow(
      `/api/v5/todos/audit?${params}`,
      AuditPageSchema,
      { expectedUserID, signal, cache: "no-store" }
    )
    if (page.events.length) {
      if (chunks.length > 1) chunks.push(",")
      chunks.push(JSON.stringify(page.events).slice(1, -1))
    }
    if (!page.nextBefore) break
    if (seen.has(page.nextBefore)) throw new Error("Repeated audit cursor")
    seen.add(page.nextBefore)
    params.set("before", page.nextBefore)
  }
  chunks.push("]}")
  return new Blob(chunks, { type: "application/json" })
}

export const todoPageSize = 200

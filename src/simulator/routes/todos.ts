/**
 * The To-dos board (`/todos`, DITTO-2398): a few read-only cards per Space.
 * Comments can be posted, edited and deleted.
 */
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { failure, route, type SimulatorRoute } from "./router"

const todo = (
  number: number,
  title: string,
  status: string,
  priority = 3,
  parentId?: string
) => ({
  id: `sim-todo-${number}`,
  kgId: "",
  status,
  title,
  key: `LIFE-${number}`,
  projectKey: "LIFE",
  number,
  priority,
  position: number,
  parentId,
  createdAt: "2026-11-13T15:00:00.000Z",
  updatedAt: "2026-11-13T15:00:00.000Z",
})

const PERSONAL = [
  todo(1, "Book the Lisbon flights", "open", 2),
  todo(2, "Send Sam the venue shortlist", "open"),
  todo(3, "Review the launch checklist", "doing", 1),
  todo(4, "Renew the domain", "done"),
  todo(5, "Print the paper invites", "dropped"),
  todo(6, "Plan the launch party", "open"),
  todo(7, "Book the caterer", "doing", 3, "sim-todo-6"),
  todo(8, "Choose the music", "open", 3, "sim-todo-6"),
]

/** A single to-do also names its epic and the to-dos under it. */
const withFamily = (item: ReturnType<typeof todo>) => ({
  ...item,
  parent: PERSONAL.find(({ id }) => id === item.parentId),
  children: PERSONAL.filter(({ parentId }) => parentId === item.id),
})

// Activity from the signed-in person, a member, an agent and Ditto itself.
type Entry = {
  at: string
  field: string
  actorUid?: string
  actorName?: string
  from?: string
  to?: string
  via?: string
  commentId?: string
  editedAt?: string
}
const HISTORY: Entry[] = [
  { at: "2026-11-13T15:00:00.000Z", field: "created", to: "extracted" },
  {
    at: "2026-11-13T15:20:00.000Z",
    actorUid: "sim-member-sam",
    actorName: "Sam Lee",
    field: "priority",
    from: "3",
    to: "2",
  },
  {
    at: "2026-11-14T09:05:00.000Z",
    actorUid: "sim-member-unnamed",
    field: "due",
    to: "2026-11-20",
  },
  {
    at: "2026-11-14T10:15:00.000Z",
    actorUid: SIMULATOR_USER_ID,
    field: "due",
    from: "2026-11-20T12:00:00Z",
    to: "2026-11-27T12:00:00Z",
    via: "agent",
  },
  {
    at: "2026-11-14T11:30:00.000Z",
    actorUid: "sim-member-sam",
    actorName: "Sam Lee",
    field: "title",
  },
  {
    at: "2026-11-14T16:42:00.000Z",
    actorUid: "sim-member-sam",
    actorName: "Sam Lee",
    field: "comment",
    to: "The morning flight has two seats left.",
    commentId: "sim-comment-sam",
  },
  {
    at: "2026-11-14T17:10:00.000Z",
    actorUid: SIMULATOR_USER_ID,
    field: "comment",
    to: "I'll book it tonight.",
    commentId: "sim-comment-own",
  },
]
const histories = new Map<string, Entry[]>()
const historyOf = (id: string) => {
  const found = histories.get(id) ?? HISTORY
  histories.set(id, found)
  return found
}
let posted = 0
const ownComment = (id: string, commentId: string) =>
  historyOf(id).find(
    (entry) =>
      entry.commentId === commentId && entry.actorUid === SIMULATOR_USER_ID
  )

export const todoRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/todos/:id/history", ({ params }) => ({
    events: historyOf(params.id),
  })),
  route("POST", "/api/v5/todos/:id/comments", ({ params, body }) => {
    const entry: Entry = {
      at: new Date().toISOString(),
      actorUid: SIMULATOR_USER_ID,
      field: "comment",
      to: String(body.body),
      commentId: `sim-comment-${++posted}`,
    }
    histories.set(params.id, [...historyOf(params.id), entry])
    return entry
  }),
  route("PATCH", "/api/v5/todos/:id/comments/:commentId", (request) => {
    const { id, commentId } = request.params
    const entry = ownComment(id, commentId)
    if (!entry) return failure(404, "That comment no longer exists.")
    const edited = {
      ...entry,
      to: String(request.body.body),
      editedAt: new Date().toISOString(),
    }
    histories.set(
      id,
      historyOf(id).map((other) => (other === entry ? edited : other))
    )
    return edited
  }),
  route("DELETE", "/api/v5/todos/:id/comments/:commentId", ({ params }) => {
    const entry = ownComment(params.id, params.commentId)
    if (!entry) return failure(404, "That comment no longer exists.")
    histories.set(
      params.id,
      historyOf(params.id).filter((other) => other !== entry)
    )
    return { ok: true }
  }),
  route("GET", "/api/v5/todos", ({ query }) => ({
    items: query.get("graph")?.startsWith("app_") ? [] : PERSONAL,
    extractionEnabled: false,
  })),
  // One card by key, as a /todos?issue= link looks it up.
  route("GET", "/api/v5/todos/:id", ({ params, query }) => {
    const item = query.get("graph")?.startsWith("app_")
      ? undefined
      : PERSONAL.find(({ id, key }) => params.id === id || params.id === key)
    return item
      ? withFamily(item)
      : failure(404, "That to-do doesn't exist anymore.")
  }),
]

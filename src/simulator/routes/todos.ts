/** The To-dos board (`/todos`, DITTO-2398): a few read-only cards per Space. */
import { failure, route, type SimulatorRoute } from "./router"

const todo = (number: number, title: string, status: string, priority = 3) => ({
  id: `sim-todo-${number}`,
  kgId: "",
  status,
  title,
  key: `LIFE-${number}`,
  projectKey: "LIFE",
  number,
  priority,
  position: number,
  createdAt: "2026-11-13T15:00:00.000Z",
  updatedAt: "2026-11-13T15:00:00.000Z",
})

const PERSONAL = [
  todo(1, "Book the Lisbon flights", "open", 2),
  todo(2, "Send Sam the venue shortlist", "open"),
  todo(3, "Review the launch checklist", "doing", 1),
  todo(4, "Renew the domain", "done"),
  todo(5, "Print the paper invites", "dropped"),
]

// Activity from the signed-in person, a member, an agent and Ditto itself.
const HISTORY = [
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
  },
]

export const todoRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/todos/:id/history", () => ({ events: HISTORY })),
  route("GET", "/api/v5/todos", ({ query }) => ({
    items: query.get("graph")?.startsWith("app_") ? [] : PERSONAL,
    extractionEnabled: false,
  })),
  // One card by key, as a /todos?issue= link looks it up.
  route("GET", "/api/v5/todos/:id", ({ params, query }) => {
    const item = query.get("graph")?.startsWith("app_")
      ? undefined
      : PERSONAL.find(({ id, key }) => params.id === id || params.id === key)
    return item ?? failure(404, "That to-do doesn't exist anymore.")
  }),
]

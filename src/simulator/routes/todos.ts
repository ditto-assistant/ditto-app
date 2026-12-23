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
]

export const todoRoutes: SimulatorRoute[] = [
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

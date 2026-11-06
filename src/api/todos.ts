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

export const TodoSchema = z.object({
  id: z.string(),
  kgId: z.string().optional().default(""),
  // Kept open: an unknown status from a newer backend degrades to "open"
  // in the view rather than failing the whole list.
  status: z.string(),
  origin: z.string().optional().default("user"),
  title: z.string(),
  notes: z.string().optional().default(""),
  sourceText: z.string().optional(),
  sourcePairId: z.string().optional(),
  sourceKind: z.string().optional(),
  dueAt: z.string().optional(),
  completedAt: z.string().optional(),
  position: z.number().optional().default(0),
  createdAt: z.string().optional().default(""),
  updatedAt: z.string().optional().default(""),
})
export type Todo = z.infer<typeof TodoSchema>

export const TodoListSchema = z.object({
  items: z.array(TodoSchema).optional().default([]),
  extractionEnabled: z.boolean().optional().default(false),
})
export type TodoList = z.infer<typeof TodoListSchema>

export function createTodo(input: { title: string; dueAt?: string }) {
  return fetchDittoAPIOrThrow("/api/v5/todos", TodoSchema, {
    method: "POST",
    body: input,
  })
}

export interface TodoPatch {
  status?: TodoStatus
  title?: string
  notes?: string
  /** null clears the due date. */
  dueAt?: string | null
}

export function updateTodo(id: string, patch: TodoPatch) {
  return fetchDittoAPIOrThrow(
    `/api/v5/todos/${encodeURIComponent(id)}`,
    TodoSchema,
    { method: "PATCH", body: patch }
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

import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  addTodoLink,
  commentTodo,
  createTodo,
  deleteTodo,
  deleteTodoComment,
  editTodoComment,
  removeTodoLink,
  TodoDetailSchema,
  TodoHistorySchema,
  TodoListSchema,
  todoPageSize,
  type TodoPatch,
  updateTodo,
} from "@/api/todos"
import { msg, useT } from "@/i18n"
import { notifyError, todoLinkRefusal } from "@/lib/errors"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { hasErrorStatus } from "@/types/errors"

// To-do caches are memory-only. Every page and direct issue lookup includes its Space.
const TODOS_KEY = ["todos", 2] as const

/** One board page. Direct issue links use the independent lookup below. */
export function useTodos(graph: string, offset: () => number, issue: string) {
  return useDittoQuery({
    queryKey: () => [...TODOS_KEY, graph, offset()],
    enabled: !issue,
    url: () =>
      `/api/v5/todos?graph=${encodeURIComponent(graph)}&limit=${todoPageSize}&offset=${offset()}`,
    schema: TodoListSchema,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  })
}

function useTodoMutation<V>(
  run: (vars: V) => Promise<unknown>,
  operation: string,
  /** Failures the caller shows itself, next to the field that caused them. */
  shownInline?: (error: Error) => boolean
) {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: run,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: [...TODOS_KEY] }),
    onError: (error: Error) => {
      if (shownInline?.(error)) return
      notifyError(error, t, { operation: t(operation), where: "todos" })
      // Deleted or moved elsewhere, so what is on the page is out of date.
      if (hasErrorStatus(error, 404))
        return queryClient.invalidateQueries({ queryKey: [...TODOS_KEY] })
    },
  }))
}

export function useCreateTodo() {
  return useTodoMutation(
    (vars: Parameters<typeof createTodo>[0]) => createTodo(vars),
    msg("Couldn't add the to-do")
  )
}

export function useUpdateTodo() {
  return useTodoMutation(
    (vars: { id: string; patch: TodoPatch; expectedUserID?: string }) =>
      updateTodo(vars.id, vars.patch, vars.expectedUserID),
    msg("Couldn't update the to-do")
  )
}

/** Checks which to-dos are left, after one turned out to be gone. */
export function useRecheckTodos() {
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({
      queryKey: [...TODOS_KEY],
      // Its own failed history asked for this; asking again would go on forever.
      predicate: ({ queryKey }) => queryKey[TODOS_KEY.length] !== "history",
    })
}

/**
 * `onDeleted` runs before the to-dos are refetched, so a page showing only the
 * deleted one can leave instead of looking it up again and finding nothing.
 */
export function useDeleteTodo(onDeleted?: (id: string) => void) {
  return useTodoMutation(async (vars: { id: string }) => {
    try {
      await deleteTodo(vars.id)
    } catch (error) {
      // Already deleted somewhere else, which is what was asked for.
      if (!hasErrorStatus(error, 404)) throw error
    }
    onDeleted?.(vars.id)
  }, msg("Couldn't delete the to-do"))
}

/** A refused link is the caller's to explain on the field (todoLinkRefusal). */
export function useAddTodoLink() {
  const t = useT()
  return useTodoMutation(
    (vars: { id: string; url: string }) => addTodoLink(vars.id, vars.url),
    msg("Couldn't add the link"),
    (error) => todoLinkRefusal(error, t) !== undefined
  )
}

export function useRemoveTodoLink() {
  return useTodoMutation(
    (vars: { id: string; linkId: string }) =>
      removeTodoLink(vars.id, vars.linkId),
    msg("Couldn't remove the link")
  )
}

export function useTodoHistory(id: string) {
  return useDittoQuery({
    queryKey: [...TODOS_KEY, "history", id],
    url: `/api/v5/todos/${encodeURIComponent(id)}/history`,
    schema: TodoHistorySchema,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 30000,
  })
}
export function useCommentTodo() {
  return useTodoMutation(
    (vars: { id: string; body: string; expectedUserID?: string }) =>
      commentTodo(vars.id, vars.body, vars.expectedUserID),
    msg("Couldn't post the comment")
  )
}

export function useEditTodoComment() {
  return useTodoMutation(
    (vars: {
      id: string
      commentId: string
      body: string
      expectedUserID?: string
    }) =>
      editTodoComment(vars.id, vars.commentId, vars.body, vars.expectedUserID),
    msg("Couldn't save the comment")
  )
}

export function useDeleteTodoComment() {
  return useTodoMutation(
    (vars: { id: string; commentId: string; expectedUserID?: string }) =>
      deleteTodoComment(vars.id, vars.commentId, vars.expectedUserID),
    msg("Couldn't delete the comment")
  )
}

export function useTodoIssue(graph: string, issue: string) {
  return useDittoQuery({
    queryKey: [...TODOS_KEY, "issue", graph, issue],
    schema: TodoDetailSchema,
    enabled: !!issue,
    url: `/api/v5/todos/${encodeURIComponent(issue)}?graph=${encodeURIComponent(graph)}`,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  })
}

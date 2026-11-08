import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  addTodoLink,
  createTodo,
  deleteTodo,
  removeTodoLink,
  type TodoPatch,
  TodoListSchema,
  updateTodo,
} from "@/api/todos"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { useDittoQuery } from "@/lib/useDittoQuery"

// The version is part of the key because the query cache is persisted for a
// day and rehydrated without the Zod schema (src/lib/queryClient.ts): data
// saved under an older shape must never be read as the current one. Bump it
// whenever TodoListSchema changes shape. (v2: keys, priority, links.)
const TODOS_KEY = ["todos", 2] as const

/** Every graph's to-dos for the signed-in user. */
export function useTodos() {
  return useDittoQuery({
    queryKey: [...TODOS_KEY],
    url: "/api/v5/todos?graph=*",
    schema: TodoListSchema,
    staleTime: 15 * 1000,
  })
}

function useTodoMutation<V>(
  run: (vars: V) => Promise<unknown>,
  operation: string
) {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: run,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: [...TODOS_KEY] }),
    onError: (error: Error) => {
      notifyError(error, t, { operation: t(operation), where: "todos" })
    },
  }))
}

export function useCreateTodo() {
  return useTodoMutation(
    (vars: { title: string; projectKey?: string; priority?: number }) =>
      createTodo(vars),
    msg("Couldn't add the to-do")
  )
}

export function useUpdateTodo() {
  return useTodoMutation(
    (vars: { id: string; patch: TodoPatch }) => updateTodo(vars.id, vars.patch),
    msg("Couldn't update the to-do")
  )
}

export function useDeleteTodo() {
  return useTodoMutation(
    (vars: { id: string }) => deleteTodo(vars.id),
    msg("Couldn't delete the to-do")
  )
}

export function useAddTodoLink() {
  return useTodoMutation(
    (vars: { id: string; url: string }) => addTodoLink(vars.id, vars.url),
    msg("Couldn't add the link")
  )
}

export function useRemoveTodoLink() {
  return useTodoMutation(
    (vars: { id: string; linkId: string }) =>
      removeTodoLink(vars.id, vars.linkId),
    msg("Couldn't remove the link")
  )
}

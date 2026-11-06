import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  createTodo,
  deleteTodo,
  type TodoPatch,
  TodoListSchema,
  updateTodo,
} from "@/api/todos"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { useDittoQuery } from "@/lib/useDittoQuery"

const TODOS_KEY = ["todos"] as const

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
    (vars: { title: string }) => createTodo(vars),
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

import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  snapshot,
} from "solid-js"
import type { Recipe } from "@/api/recipes"
import { useRecipe, useRecipesList } from "@/hooks/useRecipes"
import { hasErrorStatus } from "@/types/errors"
import type { CallableWorkflow } from "./subWorkflowInputs"

const pick = (r: Recipe): CallableWorkflow => ({
  id: r.id,
  name: r.name,
  inputSchema: r.inputSchema,
  status: r.status,
  archivedAt: r.archivedAt,
  runsInChat: r.runsInChat,
  createdAt: r.createdAt,
})

/**
 * A workflow a step calls: what it is, that there is none, that it couldn't be
 * read, or (undefined) not known yet.
 */
export type FoundWorkflow = CallableWorkflow | "missing" | "failed" | undefined

/** The workflow itself, when it is known. */
export const knownWorkflow = (
  found: FoundWorkflow
): CallableWorkflow | undefined =>
  typeof found === "object" ? found : undefined

// The backend's ids. Older steps can hold a typed name instead, which can't be
// looked up (the request fails as if the server were down).
const isWorkflowId = (id: string) => /^[0-9a-f-]{32,36}$/i.test(id)

export interface WorkflowDirectory {
  // The active space's workflows; undefined until they have loaded.
  list: () => CallableWorkflow[] | undefined
  failed: () => boolean
  retry: () => void
  find: (id: string | undefined) => FoundWorkflow
  // Renders nothing. Mount it where the workflows are needed: a workflow
  // without a Sub-workflow step asks for none of this.
  Source: Component
}

/**
 * The person's workflows, for steps that call one. `ids` are the workflows
 * already called: one that isn't in the list (another space's, archived or
 * deleted) is looked up on its own.
 *
 * Query data is read in effects and kept here, so a refetch never replaces the
 * open step editor (see the tool catalog in RecipeForm).
 */
export function createWorkflowDirectory(
  ids: () => string[]
): WorkflowDirectory {
  const [list, setList] = createSignal<CallableWorkflow[] | undefined>(
    undefined,
    { ownedWrite: true }
  )
  const [failed, setFailed] = createSignal(false, { ownedWrite: true })
  const [others, setOthers] = createSignal<Record<string, FoundWorkflow>>(
    {},
    { ownedWrite: true }
  )
  let refetch: (() => unknown) | undefined

  const listed = (id: string) => list()?.find((w) => w.id === id)

  const Lookup: Component<{ id: string }> = (props) => {
    const query = useRecipe(() => props.id)
    createEffect(
      (): FoundWorkflow => {
        if (
          hasErrorStatus(query.error, 404) ||
          hasErrorStatus(query.error, 400)
        )
          return "missing"
        if (query.isError) return "failed"
        return query.isSuccess ? pick(snapshot(query.data)) : undefined
      },
      (found) => {
        if (found) setOthers((all) => ({ ...all, [props.id]: found }))
      }
    )
    return null
  }

  const Source: Component = () => {
    const query = useRecipesList()
    refetch = () => query.refetch()
    createEffect(
      () =>
        query.isSuccess ? snapshot(query.data).recipes.map(pick) : undefined,
      (next) => {
        if (next) setList(next)
      }
    )
    createEffect(
      () => query.isError,
      (isError) => {
        setFailed(isError)
      }
    )
    const elsewhere = createMemo(() => {
      if (!list() && !failed()) return []
      return [...new Set(ids())].filter((id) => isWorkflowId(id) && !listed(id))
    })
    return <For each={elsewhere()}>{(id) => <Lookup id={id} />}</For>
  }

  return {
    list,
    failed: () => failed() && !list(),
    retry: () => void refetch?.(),
    find: (id) => {
      if (!id) return undefined
      const known = listed(id) ?? others()[id]
      if (known || isWorkflowId(id)) return known
      return list() ? "missing" : undefined
    },
    Source,
  }
}

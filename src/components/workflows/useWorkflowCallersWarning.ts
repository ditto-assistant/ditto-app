import { onCleanup } from "solid-js"
import { getRecipeCallers, type RecipeCaller } from "@/api/recipes"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"

/** How long Delete waits for the answer before it asks without it. */
const CHECK_TIMEOUT_MS = 4000
/** How many workflows the warning names; the rest are counted. */
const MAX_NAMED = 3

/** What breaks when a workflow these ones run as a step is deleted. */
export function callersWarning(
  t: ReturnType<typeof useT>,
  callers: readonly RecipeCaller[]
): string {
  if (callers.length === 0) return ""
  const quoted = callers
    .slice(0, MAX_NAMED)
    .map((c) => `"${c.name || t(msg("Untitled"))}"`)
  if (callers.length === 1)
    return t(msg("{{name}} runs it as a step and will fail without it."), {
      name: quoted[0],
    })
  const names = quoted.join(", ")
  const count = callers.length - quoted.length
  return count > 0
    ? t(
        msg(
          "These workflows run it as a step and will fail without it: {{names}} and {{count}} more."
        ),
        { names, count }
      )
    : t(
        msg(
          "These workflows run it as a step and will fail without it: {{names}}."
        ),
        { names }
      )
}

/**
 * Asks the server which workflows run one as a step, for the question before a
 * delete. Resolves to the warning ("" for none), or to null when there is
 * nothing to ask any more: a check is already on its way, or the page is gone.
 */
export function useWorkflowCallersWarning() {
  const t = useT()
  const { user } = useAuth()
  let checking = false
  let gone = false
  onCleanup(() => {
    gone = true
  })

  return async (recipeId: string): Promise<string | null> => {
    const uid = user()?.uid
    if (checking) return null
    if (!uid || !recipeId) return ""
    checking = true
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const res = await Promise.race([
        getRecipeCallers(uid, recipeId),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), CHECK_TIMEOUT_MS)
        }),
      ])
      if (gone) return null
      return res?.ok
        ? callersWarning(t, res.ok.callers)
        : t(msg("Ditto couldn't check whether other workflows run it."))
    } finally {
      clearTimeout(timer)
      checking = false
    }
  }
}

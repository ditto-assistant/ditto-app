import type { Accessor } from "solid-js"
import { useRecipesList } from "@/hooks/useRecipes"
import { workflowForMention } from "@/lib/contextMentions"
import { latestQueryData } from "@/lib/queryData"

/**
 * The name of the workflow a sent `@workflow:` mention stands for, undefined
 * while it is unknown or once the workflow is deleted. The archived ones are
 * asked for only when the current ones don't have it.
 */
export function useWorkflowMentionName(
  mentionId: Accessor<string>
): Accessor<string | undefined> {
  const current = useRecipesList({ poll: () => false })
  const find = (list: typeof current) =>
    workflowForMention(mentionId(), latestQueryData(list)?.recipes ?? [])
  const archived = useRecipesList({
    poll: () => false,
    includeArchived: () => true,
    enabled: () => !!latestQueryData(current) && !find(current),
  })
  return () => (find(current) ?? find(archived))?.name
}

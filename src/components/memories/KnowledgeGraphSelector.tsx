import { type Component, createEffect, createMemo, For, Show } from "solid-js"
import { Database } from "lucide-solid"
import {
  type AccessibleKnowledgeGraph,
  knowledgeGraphLabel,
} from "@/api/accessibleKnowledgeGraphs"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { selectedKgAlias, setSelectedKgAlias } from "@/hooks/useHomeScreen"
import { track } from "@/lib/analytics"

// Dropdown to switch which knowledge graph the Memories tab is browsing: the
// user's main KG (default) or any app KG an app has provisioned for them. Hidden
// entirely when the user has only their main KG, so the common case is unchanged.
const KnowledgeGraphSelector: Component = () => {
  const kgQuery = useAccessibleKnowledgeGraphs()

  // Guard the .data read (CLAUDE.md: an unguarded read while pending suspends the
  // whole surface). Empty until loaded, then the accessible KGs.
  const graphs = createMemo<AccessibleKnowledgeGraph[]>(() =>
    kgQuery.isLoading || kgQuery.isPending
      ? []
      : (kgQuery.data?.knowledgeGraphs ?? [])
  )

  // If the selected app KG is no longer accessible (e.g. its grant was revoked),
  // fall back to main so the view never points at a KG that's gone.
  createEffect(() => {
    const list = graphs()
    if (list.length > 0 && !list.some((kg) => kg.alias === selectedKgAlias())) {
      setSelectedKgAlias("main")
    }
  })

  const onChange = (e: Event) => {
    const alias = (e.currentTarget as HTMLSelectElement).value
    setSelectedKgAlias(alias)
    track("memories", { action: "kg_switch", kg: alias })
  }

  return (
    <Show when={graphs().length > 1}>
      <label class="ml-auto flex items-center gap-1.5 text-sm text-muted-foreground">
        <Database class="h-4 w-4" aria-hidden="true" />
        <span class="sr-only">Knowledge graph</span>
        <select
          value={selectedKgAlias()}
          onChange={onChange}
          class="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
          aria-label="Select knowledge graph to browse"
        >
          <For each={graphs()}>
            {(kg) => (
              <option value={kg.alias}>{knowledgeGraphLabel(kg)}</option>
            )}
          </For>
        </select>
      </label>
    </Show>
  )
}

export default KnowledgeGraphSelector

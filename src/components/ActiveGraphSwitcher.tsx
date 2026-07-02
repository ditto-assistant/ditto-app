import { ChevronsUpDown, Database } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { activeGraphAlias, setActiveGraphAlias } from "@/hooks/activeGraphParam"

// ActiveGraphSwitcher: the workspace's active knowledge graph. It writes the
// `?graph=` URL param (the single source of truth) via setActiveGraphAlias, which
// every surface reads — so switching rebinds the chat thread list, the prompt
// save-target, AND the Memories surface in one move (graphs are isolated
// workspaces). Driven by the SAME accessible-graphs list the Memories surface uses,
// so there's a single switcher and the aliases line up. Only shown when the user
// can write to a graph beyond their main KG.
export default function ActiveGraphSwitcher() {
  const accessible = useAccessibleKnowledgeGraphs()
  // Writable graphs only (you switch INTO graphs you can save to). Main always
  // leads; a viewer-only/read-only graph stays in the Memories list, not here.
  const graphs = createMemo(() => {
    const list = accessible.isLoading
      ? []
      : (accessible.data?.knowledgeGraphs ?? [])
    return list.filter((g) => g.isMain || g.canWrite)
  })
  const showSwitcher = createMemo(() => graphs().length > 1)

  // Keep the selection valid if the active graph is no longer in the list.
  const current = createMemo(() => {
    const alias = activeGraphAlias()
    return graphs().some((g) => g.alias === alias) ? alias : "main"
  })

  return (
    <Show when={showSwitcher()}>
      <label class="block">
        <span class="mb-1 flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground">
          <Database class="h-3.5 w-3.5" /> Workspace
        </span>
        <div class="relative">
          <select
            class="w-full appearance-none rounded-md border border-border/60 bg-background py-2 pl-2.5 pr-8 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
            value={current()}
            onChange={(e) => setActiveGraphAlias(e.currentTarget.value)}
            aria-label="Active knowledge graph"
          >
            <For each={graphs()}>
              {(g) => (
                // `selected` is set explicitly (not just via the <select> value
                // prop) because the options render asynchronously once the
                // accessible-graphs query resolves; the value prop alone can be
                // applied before the matching option exists and then not re-pick it.
                <option value={g.alias} selected={g.alias === current()}>
                  {g.isMain ? "Main memory" : g.name || g.alias}
                </option>
              )}
            </For>
          </select>
          <ChevronsUpDown class="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        </div>
      </label>
    </Show>
  )
}

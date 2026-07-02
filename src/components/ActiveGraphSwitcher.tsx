import { ChevronsUpDown, Database } from "lucide-solid"
import { createEffect, createMemo, For, Show } from "solid-js"
import { createSignal } from "solid-js"
import {
  activeGraphKgID,
  setActiveGraphKgID,
  useWritableGraphs,
} from "@/hooks/useActiveGraph"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { setSelectedKgAlias } from "@/hooks/useHomeScreen"

// ActiveGraphSwitcher: the workspace's active knowledge graph. Switching it
// rebinds the chat thread list (useThreads) AND the Memories surface to that
// graph — graphs behave like isolated workspaces. Only rendered when the user can
// write to a graph beyond their main KG (their own dedicated graphs, app-provided
// graphs, or company graphs), so solo users see no extra chrome.
export default function ActiveGraphSwitcher() {
  const writable = useWritableGraphs()
  const accessible = useAccessibleKnowledgeGraphs()
  const graphs = createMemo(() =>
    writable.isLoading ? [] : (writable.data?.graphs ?? [])
  )
  const showSwitcher = createMemo(() => graphs().length > 1)

  // Self-heal a stale/revoked active graph back to main ("") so we never keep
  // sending a kgID the user can't write to. Runs in the component body so it heals
  // even when the switcher UI is hidden.
  createEffect(() => {
    if (writable.isLoading) return
    const kg = activeGraphKgID()
    if (kg && !graphs().some((g) => g.kgID === kg)) {
      setActiveGraphKgID("")
    }
  })

  // Keep the Memories surface in lock-step with the active graph: Memories is keyed
  // on an alias ("main" or an appID), so map the active kg_id -> its alias and push
  // it into selectedKgAlias. Switching graphs in the sidebar therefore also swaps
  // the Memories tab. (One-way: the sidebar is the source of truth.) We sync ONLY
  // when the active graph actually CHANGES — a background `accessible` refetch must
  // not clobber a graph the user is independently browsing in the Memories tab.
  const [lastSynced, setLastSynced] = createSignal<string | null>(null)
  createEffect(() => {
    if (accessible.isLoading) return
    const kg = activeGraphKgID()
    if (kg === lastSynced()) return
    const list = accessible.data?.knowledgeGraphs ?? []
    if (!kg) {
      setSelectedKgAlias("main")
      setLastSynced(kg)
      return
    }
    const match = list.find((g) => g.kgID === kg)
    if (match) {
      setSelectedKgAlias(match.alias)
      setLastSynced(kg) // only mark synced once we could map it (data was ready)
    }
  })

  const current = createMemo(() => {
    const kg = activeGraphKgID()
    if (!kg) return ""
    return graphs().some((g) => g.kgID === kg) ? kg : ""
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
            onChange={(e) => setActiveGraphKgID(e.currentTarget.value)}
            aria-label="Active knowledge graph"
          >
            <For each={graphs()}>
              {(g) => (
                <option value={g.isMain ? "" : g.kgID}>
                  {g.isMain ? "Main memory" : g.name || g.companySlug || g.kgID}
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

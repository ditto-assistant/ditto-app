import { Database } from "lucide-solid"
import { createEffect, createMemo, For, Show } from "solid-js"
import {
  activeGraphKgID,
  setActiveGraphKgID,
  useWritableGraphs,
} from "@/hooks/useActiveGraph"

// ActiveGraphSwitcher lets the user pick which knowledge graph the app operates
// on — chats save into it and the thread list shows its threads. Only rendered
// when the user can write to a graph beyond their own main KG (i.e. they belong
// to a company), so solo users see no extra chrome.
export default function ActiveGraphSwitcher() {
  const writable = useWritableGraphs()
  const graphs = createMemo(() =>
    writable.isLoading ? [] : (writable.data?.graphs ?? [])
  )
  // Nothing to switch between until there's a company graph alongside main.
  const showSwitcher = createMemo(() => graphs().length > 1)

  // Self-heal: if the persisted active graph is no longer writable (access
  // revoked), reset the canonical signal to main ("") — otherwise the app keeps
  // sending a stale kgID on every prompt/thread query (backend would 403) and,
  // if the switcher is hidden, the user has no way to recover. Runs in the
  // component body (not inside <Show>) so it heals even when the control is hidden.
  createEffect(() => {
    if (writable.isLoading) return
    const kg = activeGraphKgID()
    if (kg && !graphs().some((g) => g.kgID === kg)) {
      setActiveGraphKgID("")
    }
  })

  // Keep the selection valid: if the active graph is no longer writable (access
  // revoked), fall back to main ("").
  const current = createMemo(() => {
    const kg = activeGraphKgID()
    if (!kg) return ""
    return graphs().some((g) => g.kgID === kg) ? kg : ""
  })

  return (
    <Show when={showSwitcher()}>
      <div class="flex items-center gap-1" title="Active knowledge graph">
        <Database class="h-4 w-4 text-muted-foreground" />
        <select
          class="max-w-[12rem] rounded-md border border-border/60 bg-background px-2 py-1 text-sm"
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
      </div>
    </Show>
  )
}

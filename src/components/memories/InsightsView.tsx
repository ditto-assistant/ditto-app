import { type Component, createSignal, For, Match, Switch } from "solid-js"
import { Sparkles, UserCheck } from "lucide-solid"
import MemoryInsightsView from "@/components/memories/MemoryInsightsView"
import PersonalitySidebarContent from "@/components/PersonalitySidebarContent"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

type InsightsSubTab = "memory" | "personality"

const STORAGE_KEY = "insights:lastSubTab"

const readSubTab = (): InsightsSubTab => {
  if (typeof window === "undefined") return "memory"
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === "memory" || stored === "personality") return stored
  } catch {
    // localStorage not available
  }
  return "memory"
}

// Module-level so the chosen sub-tab survives remounts (e.g. switching the
// Memories tab away and back) within a session, mirroring `memoriesTab`.
const [insightsSubTab, setInsightsSubTabSignal] =
  createSignal<InsightsSubTab>(readSubTab())

const setInsightsSubTab = (tab: InsightsSubTab) => {
  setInsightsSubTabSignal(tab)
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(STORAGE_KEY, tab)
  } catch {
    // localStorage not available
  }
}

const SUB_TABS: ReadonlyArray<{
  id: InsightsSubTab
  label: string
  icon: typeof Sparkles
}> = [
  { id: "memory", label: msg("Memory"), icon: Sparkles },
  { id: "personality", label: msg("Personality"), icon: UserCheck },
]

/**
 * Insights tab of the Memories surface. Hosts two sub-pages — a scoped, cited
 * memory digest ("Memory") and Ditto's personality understanding
 * ("Personality", consolidated here from Settings) — behind a segmented control.
 */
const InsightsView: Component = () => {
  const t = useT()
  const selectSubTab = (tab: InsightsSubTab) => {
    if (insightsSubTab() === tab) return
    setInsightsSubTab(tab)
    track("memories", { action: "insights_subtab", tab })
  }

  return (
    <div class="flex h-full min-h-0 flex-col">
      <div class="flex shrink-0 items-center justify-center border-b border-border px-3 py-2">
        <div
          role="tablist"
          aria-label={t(msg("Insights views"))}
          class="flex items-center gap-1 rounded-lg bg-muted/60 p-1"
        >
          <For each={SUB_TABS}>
            {(tab) => (
              <button
                type="button"
                role="tab"
                id={`insights-tab-${tab.id}`}
                aria-controls="insights-tabpanel"
                aria-selected={insightsSubTab() === tab.id ? "true" : "false"}
                onClick={() => selectSubTab(tab.id)}
                class={cn(
                  "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
                  insightsSubTab() === tab.id
                    ? "bg-background text-foreground shadow-sm ring-1 ring-border/70"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <tab.icon class="h-4 w-4" aria-hidden="true" />
                <span>{t(tab.label)}</span>
              </button>
            )}
          </For>
        </div>
      </div>

      <div
        class="min-h-0 flex-1"
        role="tabpanel"
        id="insights-tabpanel"
        aria-labelledby={`insights-tab-${insightsSubTab()}`}
      >
        <Switch>
          <Match when={insightsSubTab() === "memory"}>
            <SidebarErrorBoundary context="memories_insights">
              <MemoryInsightsView />
            </SidebarErrorBoundary>
          </Match>
          <Match when={insightsSubTab() === "personality"}>
            <SidebarErrorBoundary context="memories_personality">
              <div class="h-full min-h-0">
                <PersonalitySidebarContent />
              </div>
            </SidebarErrorBoundary>
          </Match>
        </Switch>
      </div>
    </div>
  )
}

export default InsightsView

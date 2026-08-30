import { Lock, Search, Wrench } from "lucide-solid"
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js"
import type { AgentTool, AgentToolsResponse } from "@/api/agentTools"
import { msg, T, useT, Var } from "@/i18n"

export type AgentToolMode = "all" | "custom"

type ToolGroup = { id: string; label: string; tools: AgentTool[] }

const groupLabel = (tool: AgentTool) => {
  if (tool.group === "ditto") return "Ditto tools"
  if (tool.group === "settings") return "App settings"
  if (tool.group === "google") return "Google Workspace"
  if (tool.group === "github") return "GitHub"
  return tool.connectionName || "MCP connections"
}

export function AgentToolPicker(props: {
  catalog?: AgentToolsResponse
  loading: boolean
  error: boolean
  mode: AgentToolMode
  selected: string[]
  onModeChange: (mode: AgentToolMode) => void
  onSelectedChange: (selected: string[]) => void
}) {
  const t = useT()
  const [query, setQuery] = createSignal("")
  const selectedSet = createMemo(() => new Set(props.selected))
  const available = createMemo(
    () => props.catalog?.tools.filter((tool) => tool.available) ?? []
  )
  const listedTools = createMemo<AgentTool[]>(() => {
    const catalog = props.catalog?.tools ?? []
    const known = new Set(catalog.map((tool) => tool.name))
    const unavailable = props.selected
      .filter((name) => !known.has(name))
      .map((name) => ({
        name,
        label: name.replaceAll("_", " "),
        description: "This tool is not currently connected.",
        group: "mcp" as const,
        connectionId: "unavailable",
        connectionName: "Unavailable",
        personalConnection: true,
        available: true,
        blockedReason: "",
      }))
    return [...catalog, ...unavailable]
  })

  const groups = createMemo<ToolGroup[]>(() => {
    const q = query().trim().toLowerCase()
    const grouped = new Map<string, ToolGroup>()
    for (const tool of listedTools()) {
      if (
        q &&
        !tool.label.toLowerCase().includes(q) &&
        !tool.name.toLowerCase().includes(q) &&
        !tool.connectionName.toLowerCase().includes(q)
      )
        continue
      const label = groupLabel(tool)
      const id = `${tool.group}:${tool.connectionId || label}`
      const group = grouped.get(id) ?? { id, label, tools: [] }
      group.tools.push(tool)
      grouped.set(id, group)
    }
    return [...grouped.values()]
  })

  const setMode = (mode: AgentToolMode) => {
    if (mode === "custom" && props.mode === "all") {
      props.onSelectedChange(available().map((tool) => tool.name))
    }
    props.onModeChange(mode)
  }

  // If the user switched to "custom" before the catalog resolved, the initial
  // seed above snapshotted an empty catalog. Re-seed once the catalog arrives
  // so the selection isn't silently stuck empty (which keeps Save disabled).
  createEffect(
    on(
      () => props.catalog,
      (catalog, prev) => {
        if (!catalog || prev) return
        if (props.mode === "custom" && props.selected.length === 0) {
          props.onSelectedChange(available().map((tool) => tool.name))
        }
      },
      { defer: true }
    )
  )

  const toggle = (name: string) => {
    const next = new Set(selectedSet())
    if (next.has(name)) next.delete(name)
    else next.add(name)
    props.onSelectedChange([...next])
  }

  const toggleGroup = (tools: AgentTool[]) => {
    const selectable = tools.filter((tool) => tool.available)
    const next = new Set(selectedSet())
    const allSelected = selectable.every((tool) => next.has(tool.name))
    for (const tool of selectable) {
      if (allSelected) next.delete(tool.name)
      else next.add(tool.name)
    }
    props.onSelectedChange([...next])
  }

  return (
    <section class="space-y-2" aria-labelledby="agent-tools-heading">
      <div class="flex items-center justify-between gap-3">
        <div>
          <h3 id="agent-tools-heading" class="text-sm font-medium">
            <T>Tools</T>
          </h3>
          <p class="text-xs text-muted-foreground">
            <T>Choose what this agent can use.</T>
          </p>
        </div>
        <Show when={props.mode === "custom"}>
          <span class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            <Var>{props.selected.length}</Var> <T>selected</T>
          </span>
        </Show>
      </div>

      <div
        class="grid grid-cols-2 gap-1 rounded-lg bg-muted/60 p-1"
        role="radiogroup"
        aria-label={t(msg("Tool access"))}
      >
        <button
          type="button"
          role="radio"
          aria-checked={props.mode === "all"}
          onClick={() => setMode("all")}
          class={`rounded-md px-3 py-2 text-left transition-colors ${
            props.mode === "all"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <span class="block text-xs font-semibold">
            <T>All available</T>
          </span>
          <span class="block text-[11px]">
            <T>Includes future connections</T>
          </span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={props.mode === "custom"}
          onClick={() => setMode("custom")}
          class={`rounded-md px-3 py-2 text-left transition-colors ${
            props.mode === "custom"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <span class="block text-xs font-semibold">
            <T>Choose tools</T>
          </span>
          <span class="block text-[11px]">
            <T>Keep a fixed allowlist</T>
          </span>
        </button>
      </div>

      <Show when={props.catalog?.workspaceKind === "company"}>
        <p class="flex items-start gap-1.5 rounded-md border border-border bg-muted/30 px-2.5 py-2 text-xs leading-4 text-muted-foreground">
          <Lock class="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            <T>
              Personal Google, GitHub, app, and MCP connections are unavailable
              here until a company admin allows them.
            </T>
          </span>
        </p>
      </Show>

      <Show when={props.mode === "custom"}>
        <div class="overflow-hidden rounded-lg border border-border">
          <div class="relative border-b border-border bg-muted/20">
            <Search class="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
              placeholder={t(msg("Search tools and connections…"))}
              class="h-9 w-full bg-transparent pl-9 pr-3 text-xs outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-inset focus:ring-ring"
            />
          </div>
          <div class="max-h-64 overflow-y-auto p-2">
            <Show
              when={!props.loading}
              fallback={
                <p class="p-3 text-xs text-muted-foreground">
                  <T>Loading tools…</T>
                </p>
              }
            >
              <Show
                when={!props.error}
                fallback={
                  <p class="p-3 text-xs text-destructive">
                    <T>Tools could not be loaded. Try again.</T>
                  </p>
                }
              >
                <Show
                  when={props.catalog}
                  fallback={
                    <p class="p-3 text-xs text-muted-foreground">
                      <T>Tools are not available in this space.</T>
                    </p>
                  }
                >
                  <For
                    each={groups()}
                    fallback={
                      <p class="p-3 text-xs text-muted-foreground">
                        <T>No matching tools</T>
                      </p>
                    }
                  >
                    {(group) => {
                      const selectable = () =>
                        group.tools.filter((tool) => tool.available)
                      const allSelected = () =>
                        selectable().length > 0 &&
                        selectable().every((tool) =>
                          selectedSet().has(tool.name)
                        )
                      const blockedReason = () =>
                        group.tools.find((tool) => tool.blockedReason)
                          ?.blockedReason
                      return (
                        <div class="mb-2 last:mb-0">
                          <button
                            type="button"
                            disabled={selectable().length === 0}
                            onClick={() => toggleGroup(group.tools)}
                            class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted/60 disabled:cursor-not-allowed"
                          >
                            <Show
                              when={selectable().length > 0}
                              fallback={
                                <Lock class="h-3.5 w-3.5 text-muted-foreground" />
                              }
                            >
                              <input
                                type="checkbox"
                                checked={allSelected()}
                                readOnly
                                tabIndex={-1}
                                class="h-3.5 w-3.5 accent-primary"
                              />
                            </Show>
                            <span class="flex-1 text-xs font-semibold">
                              {group.label}
                            </span>
                            <span class="text-[11px] text-muted-foreground">
                              {group.tools.length}
                            </span>
                          </button>
                          <Show when={blockedReason()}>
                            {(reason) => (
                              <p class="px-7 pb-1 text-[11px] leading-4 text-muted-foreground">
                                {reason()}
                              </p>
                            )}
                          </Show>
                          <div class="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
                            <For each={group.tools}>
                              {(tool) => {
                                // An unavailable tool can still be *deselected*
                                // if it's currently on the allowlist.
                                const interactive = () =>
                                  tool.available || selectedSet().has(tool.name)
                                return (
                                  <label
                                    class={`flex min-w-0 items-start gap-2 rounded-md px-2 py-1.5 ${interactive() ? "cursor-pointer hover:bg-muted/50" : "cursor-not-allowed"} ${tool.available ? "" : "opacity-55"}`}
                                    title={tool.description}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={selectedSet().has(tool.name)}
                                      disabled={!interactive()}
                                      onChange={() => toggle(tool.name)}
                                      class="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
                                    />
                                    <span class="min-w-0">
                                      <span class="block truncate text-xs text-foreground">
                                        {tool.label}
                                      </span>
                                      <span class="block truncate font-mono text-[10px] text-muted-foreground">
                                        {tool.name}
                                      </span>
                                    </span>
                                  </label>
                                )
                              }}
                            </For>
                          </div>
                        </div>
                      )
                    }}
                  </For>
                </Show>
              </Show>
            </Show>
          </div>
        </div>
        <Show when={props.selected.length === 0 && !props.loading}>
          <p class="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
            <Wrench class="h-3.5 w-3.5" />
            <T>Choose at least one tool, or use All available.</T>
          </p>
        </Show>
      </Show>
    </section>
  )
}

import { Check, Search } from "@/components/shell/AppIcons"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import type { MCPTool } from "@/api/mcpTools"
import { Input } from "@/components/ui/input"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"

// groupLabel humanizes a tool's group/kind into a section heading.
function groupLabel(tool: MCPTool): string {
  const raw = (tool.group || tool.kind || "Other").trim()
  if (!raw) return "Other"
  return raw.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
}

// ToolPicker — MCP tools to allow on a key, grouped by category and filterable
// with a client-side search. Reused by the create-key and edit-key flows.
// `selected` reports whether a tool is on; `onToggle` flips it.
const ToolPicker: Component<{
  tools: MCPTool[]
  selected: (name: string) => boolean
  onToggle: (name: string) => void
}> = (props) => {
  const t = useT()
  const [query, setQuery] = createSignal("")

  // Tools matching the search (by name/title/description), grouped by category.
  const groupedTools = createMemo(() => {
    const q = query().trim().toLowerCase()
    const match = (t: MCPTool) =>
      !q ||
      t.name.toLowerCase().includes(q) ||
      t.title.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q)
    const byGroup = new Map<string, MCPTool[]>()
    for (const t of props.tools) {
      if (!match(t)) continue
      const label = groupLabel(t)
      const arr = byGroup.get(label)
      if (arr) arr.push(t)
      else byGroup.set(label, [t])
    }
    for (const tools of byGroup.values()) {
      tools.sort((a, b) => a.name.localeCompare(b.name))
    }
    return byGroup
  })

  // Group labels are stable identities. Fresh catalog metadata must not
  // replace a whole group and the focused tool button within it.
  const groupRecords = new Map<
    string,
    { label: string; tools: () => MCPTool[] }
  >()
  const groups = createMemo(() =>
    [...groupedTools().keys()]
      .sort((a, b) => a.localeCompare(b))
      .map((label) => {
        let record = groupRecords.get(label)
        if (!record) {
          record = { label, tools: () => groupedTools().get(label) ?? [] }
          groupRecords.set(label, record)
        }
        return record
      })
  )

  const empty = createMemo(() => groups().length === 0)

  // Select / clear every tool currently shown in a group.
  const setGroup = (tools: MCPTool[], on: boolean) => {
    for (const t of tools) {
      if (props.selected(t.name) !== on) props.onToggle(t.name)
    }
  }

  return (
    <div class="space-y-2">
      <div class="relative">
        <Search class="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          placeholder={t(msg("Search tools…"))}
          class="h-7 pl-7 text-xs"
          aria-label={t(msg("Search tools"))}
        />
      </div>

      <Show
        when={!empty()}
        fallback={
          <p class="px-1 py-2 text-[11px] text-muted-foreground">
            <T>
              No tools match "<Var>{query()}</Var>".
            </T>
          </p>
        }
      >
        <div class="space-y-2.5">
          <For each={groups()}>
            {(group) => (
              <div class="space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <p class="text-[11px] font-medium text-muted-foreground">
                    {group.label}
                  </p>
                  <div class="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                    <button
                      type="button"
                      class="min-h-11 min-w-11 cursor-pointer underline hover:text-foreground hover:decoration-2"
                      onClick={() => setGroup(group.tools(), true)}
                    >
                      <T>All</T>
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      class="min-h-11 min-w-11 cursor-pointer underline hover:text-foreground hover:decoration-2"
                      onClick={() => setGroup(group.tools(), false)}
                    >
                      <T>None</T>
                    </button>
                  </div>
                </div>
                <div class="flex flex-wrap gap-1.5">
                  <For each={group.tools()}>
                    {(tool) => (
                      <button
                        type="button"
                        onClick={() => props.onToggle(tool.name)}
                        aria-pressed={
                          props.selected(tool.name) ? "true" : "false"
                        }
                        title={tool.description}
                        class={cn(
                          "flex items-center gap-1 rounded border px-2 py-1 font-mono text-[11px] transition-colors",
                          props.selected(tool.name)
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border text-muted-foreground hover:bg-muted/50"
                        )}
                      >
                        <Show
                          when={props.selected(tool.name)}
                          fallback={<span class="h-3 w-3" />}
                        >
                          <Check class="h-3 w-3 text-primary" />
                        </Show>
                        {tool.name}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

export default ToolPicker

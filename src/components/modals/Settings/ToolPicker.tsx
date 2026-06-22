import { Check } from "lucide-solid"
import { type Component, For, Show } from "solid-js"
import type { MCPTool } from "@/api/mcpTools"
import { cn } from "@/lib/utils"

// ToolPicker — a checkbox grid of MCP tools, reused by the create-key and
// edit-key flows. `selected` reports whether a tool is on; `onToggle` flips it.
const ToolPicker: Component<{
  tools: MCPTool[]
  selected: (name: string) => boolean
  onToggle: (name: string) => void
}> = (props) => (
  <div class="flex flex-wrap gap-1.5">
    <For each={props.tools}>
      {(tool) => (
        <button
          type="button"
          onClick={() => props.onToggle(tool.name)}
          aria-pressed={props.selected(tool.name)}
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
)

export default ToolPicker

import { createMemo, createSignal, For, Show } from "solid-js";
import type { MCPTool } from "@heyditto/api-client";
import { Checkbox, Input, TextLink } from "@heyditto/console-ui";

/**
 * Multi-select over the MCP tool catalog, grouped by server / app. An empty
 * selection means "all tools" for graph keys; the caller decides the semantics.
 */
export function ToolPicker(props: {
  tools: MCPTool[];
  selected: string[];
  onChange: (next: string[]) => void;
  emptyMeansAll?: boolean;
}) {
  const [filter, setFilter] = createSignal("");
  const groups = createMemo(() => {
    const term = filter().trim().toLowerCase();
    const map = new Map<string, MCPTool[]>();
    for (const tool of props.tools) {
      if (
        term &&
        !tool.name.toLowerCase().includes(term) &&
        !tool.title.toLowerCase().includes(term) &&
        !tool.description.toLowerCase().includes(term)
      ) {
        continue;
      }
      const group = tool.group || tool.kind || "Ditto";
      map.set(group, [...(map.get(group) ?? []), tool]);
    }
    return Array.from(map.entries());
  });
  const selectedSet = () => new Set(props.selected);
  const toggle = (name: string, on: boolean) => {
    const next = new Set(props.selected);
    if (on) next.add(name);
    else next.delete(name);
    props.onChange(Array.from(next));
  };
  // A tool the backend lists as disabled is not usable by this account. It is
  // shown (the absence would otherwise be unexplained) and cannot be ADDED, but
  // one that is already saved stays checked and stays removable.
  //
  // Rendering a saved-but-disabled tool as unchecked, as this first did, made the
  // screen lie: props.selected is what every caller submits, so the box read
  // unchecked while the PUT still carried the tool, and a disabled checkbox left
  // no way to remove it. Keeping the selection is also the kinder default — the
  // flag may be temporary, and dropping it silently would lose the operator's
  // configuration the first time they saved an unrelated field.
  const isSelected = (tool: { name: string; enabled?: boolean }) => selectedSet().has(tool.name);
  const canAdd = (tool: { enabled?: boolean }) => tool.enabled !== false;
  // "Select all" adds every available tool and keeps anything already saved, so
  // it never silently drops a disabled selection.
  const selectAll = () => {
    const next = new Set(props.selected);
    for (const tool of props.tools) if (canAdd(tool)) next.add(tool.name);
    props.onChange(Array.from(next));
  };
  return (
    <div class="stack">
      <div class="between">
        <Input
          placeholder="Filter tools…"
          value={filter()}
          onInput={(event) => setFilter(event.currentTarget.value)}
          style={{ "max-width": "320px" }}
        />
        <span class="cluster tiny muted">
          {props.selected.length === 0 && props.emptyMeansAll
            ? "All tools"
            : `${props.selected.length} selected`}
          <TextLink onClick={selectAll}>Select all</TextLink>
          <TextLink onClick={() => props.onChange([])}>Clear</TextLink>
        </span>
      </div>
      <div
        class="stack"
        style={{ "max-height": "320px", overflow: "auto", "padding-right": "4px" }}
      >
        <For each={groups().map(([group]) => group)}>
          {(group) => (
            <div class="stack-sm">
              <span class="field-label">{group}</span>
              <For
                each={groups()
                  .find(([name]) => name === group)?.[1]
                  .map((tool) => tool.name)}
              >
                {(name) => {
                  const tool = () => props.tools.find((tool) => tool.name === name)!;
                  return (
                    <Checkbox
                      checked={isSelected(tool())}
                      // Disabled only when it would ADD an unusable tool; a saved
                      // one must stay removable.
                      disabled={!canAdd(tool()) && !isSelected(tool())}
                      onChange={(on) => toggle(tool().name, on)}
                      label={tool().title || tool().name}
                      hint={
                        tool().enabled === false
                          ? isSelected(tool())
                            ? `Saved, but not available on your account — calls to it will fail. ${tool().description || tool().name}`
                            : `Not available on your account. ${tool().description || tool().name}`
                          : tool().description || tool().name
                      }
                    />
                  );
                }}
              </For>
            </div>
          )}
        </For>
        <Show when={groups().length === 0}>
          <p class="muted small">No tools match.</p>
        </Show>
      </div>
    </div>
  );
}

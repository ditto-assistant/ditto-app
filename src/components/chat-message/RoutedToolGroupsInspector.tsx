import { ChevronDown, Layers } from "@/components/shell/AppIcons"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"

import type { RoutedToolGroup } from "@/api/LLM"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

interface RoutedToolGroupsInspectorProps {
  groups?: RoutedToolGroup[]
}

/**
 * Compact active/expanded tool-group indicator for chat inspector surfaces.
 * Displays active/expanded groups as tidy pills and keeps collapsed groups
 * tucked behind a toggle so ordinary turns have zero clutter.
 */
export function RoutedToolGroupsInspector(
  props: RoutedToolGroupsInspectorProps
) {
  const t = useT()
  const [showCollapsed, setShowCollapsed] = createSignal(false)
  const collapsedId = `collapsed-tool-groups-${createUniqueId()}`

  const activeGroups = createMemo(() =>
    (props.groups ?? []).filter((g) => g.active > 0 || g.expanded)
  )
  const collapsedGroups = createMemo(() =>
    (props.groups ?? []).filter((g) => g.active === 0 && !g.expanded)
  )

  return (
    <Show when={(props.groups?.length ?? 0) > 0}>
      <section
        aria-label={t(msg("Active tool groups"))}
        class="space-y-1.5"
        data-testid="routed-tool-groups"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 font-medium text-muted-foreground">
            <Layers class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <T>Tool groups</T>
          </span>
          <Show when={collapsedGroups().length > 0}>
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground/80 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
              aria-expanded={showCollapsed() ? "true" : "false"}
              aria-controls={collapsedId}
              data-testid="routed-tool-groups-collapsed-trigger"
              onClick={() => setShowCollapsed((v) => !v)}
            >
              <span>
                {t(msg("{{count}} collapsed"), {
                  count: collapsedGroups().length,
                })}
              </span>
              <ChevronDown
                class={cn(
                  "h-3 w-3 transition-transform",
                  showCollapsed() && "rotate-180"
                )}
                aria-hidden="true"
              />
            </button>
          </Show>
        </div>

        <Show
          when={activeGroups().length > 0}
          fallback={
            <p class="text-[11px] text-muted-foreground/70">
              <T>No external tool groups expanded on this turn.</T>
            </p>
          }
        >
          <div
            class="flex flex-wrap gap-1.5"
            data-testid="routed-tool-groups-active"
          >
            <For each={activeGroups()}>
              {(group) => (
                <span
                  class={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums",
                    group.expanded
                      ? "border-primary/30 bg-primary/10 text-foreground"
                      : "border-border/70 bg-muted/40 text-muted-foreground"
                  )}
                  data-testid="routed-tool-group-pill"
                  data-expanded={group.expanded ? "true" : "false"}
                  title={
                    group.reason
                      ? `${group.server}: ${group.active}/${group.total} (${group.reason.replaceAll("_", " ")})`
                      : `${group.server}: ${group.active}/${group.total}`
                  }
                >
                  <span>{group.server}</span>
                  <span class="text-muted-foreground/80">
                    {group.active}/{group.total}
                  </span>
                </span>
              )}
            </For>
          </div>
        </Show>

        <Show when={showCollapsed() && collapsedGroups().length > 0}>
          <div
            id={collapsedId}
            class="flex flex-wrap gap-1 pt-0.5"
            data-testid="routed-tool-groups-collapsed"
          >
            <For each={collapsedGroups()}>
              {(group) => (
                <span class="inline-flex items-center gap-1 rounded-full border border-border/50 bg-background/60 px-2 py-0.5 text-[10px] text-muted-foreground/75 tabular-nums">
                  <span>{group.server}</span>
                  <span>({group.total})</span>
                </span>
              )}
            </For>
          </div>
        </Show>
      </section>
    </Show>
  )
}

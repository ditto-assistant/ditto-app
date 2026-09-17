import { createEffect, createMemo, For, onCleanup, Show } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  companyGraphDepth,
  companyGraphParentPath,
  groupGraphSwitcherGraphs,
} from "@/components/graphSwitcherGraphs"
import { V2Icon } from "@/components/v2/V2Brand"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import { track } from "@/lib/analytics"

// Prod leaves the main-memory group unlabelled because a command palette gives
// the row plenty of room to speak for itself. In the sidebar the two buckets
// sit right on top of each other, so the personal one is named too.
const PERSONAL_GROUP_LABEL = "Personal"

function workspaceDetail(graph: AccessibleKnowledgeGraph): string {
  if (graph.isMain) return "Your personal Space for agents, chats, and memories"
  const parentPath = companyGraphParentPath(graph)
  if (parentPath) return `Inside ${parentPath}`
  return graph.alias.startsWith("@") ? graph.alias : ""
}

function workspaceIcon(
  graph: AccessibleKnowledgeGraph | undefined
): "memory-dropdown" | "memory-dropdown-graph" | "memory-dropdown-nested" {
  if (!graph || graph.isMain) return "memory-dropdown"
  return companyGraphParentPath(graph)
    ? "memory-dropdown-nested"
    : "memory-dropdown-graph"
}

/**
 * The sidebar's graph selector. Same model and same switching path as the prod
 * GraphSwitcher (it writes ?graph= through the shared active-graph param), but
 * presented as a dropdown in the left pane rather than a command palette over
 * the whole app.
 */
interface V2WorkspaceStripProps {
  compact?: boolean
  /** Keep the full accessible name while rendering only the memory glyph. */
  iconOnly?: boolean
  presentation?: "dropdown" | "header-drawer"
  drawerOpen?: boolean
  onDrawerOpenChange?: (open: boolean) => void
}

export default function V2WorkspaceStrip(props: V2WorkspaceStripProps) {
  const directory = useWorkspaceDirectory()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let contextRef: HTMLElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let triggerRef: HTMLButtonElement | undefined

  const groups = createMemo(() => {
    const grouped = groupGraphSwitcherGraphs(directory.workspaces())
    return grouped.map((group) =>
      group.kind === "main" ? { ...group, label: PERSONAL_GROUP_LABEL } : group
    )
  })

  const activeLabel = createMemo(() => {
    const active = directory.activeWorkspace()
    if (active) return workspaceLabel(active)
    return directory.isPending() ? "Loading Space…" : "Main Memory"
  })

  const activeIsReadOnly = createMemo(() => {
    const active = directory.activeWorkspace()
    return !!active && !active.isMain && !active.canWrite && active.canRead
  })

  const isCurrent = (graph: AccessibleKnowledgeGraph) =>
    directory.activeWorkspace()?.alias === graph.alias

  const isHeaderDrawer = () => props.presentation === "header-drawer"
  const isDrawerOpen = () => isHeaderDrawer() && !!props.drawerOpen

  createEffect(() => {
    if (!isDrawerOpen()) return

    const currentItem = contextRef?.querySelector<HTMLButtonElement>(
      '.v2-header-memory-drawer [role="menuitemradio"][aria-checked="true"]'
    )
    currentItem?.focus({ preventScroll: true })

    const closeFromOutside = (event: PointerEvent): void => {
      if (!(event.target instanceof Node) || contextRef?.contains(event.target))
        return
      props.onDrawerOpenChange?.(false)
    }
    const closeFromKeyboard = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return
      event.preventDefault()
      props.onDrawerOpenChange?.(false)
      triggerRef?.focus({ preventScroll: true })
    }

    document.addEventListener("pointerdown", closeFromOutside)
    document.addEventListener("keydown", closeFromKeyboard)
    onCleanup(() => {
      document.removeEventListener("pointerdown", closeFromOutside)
      document.removeEventListener("keydown", closeFromKeyboard)
    })
  })

  const choose = (graph: AccessibleKnowledgeGraph): void => {
    if (isCurrent(graph)) return
    track("graph_switcher", { action: "switch", readonly: !graph.canWrite })
    directory.selectWorkspace(graph)
  }

  // The selector is always rendered once the directory settles, even with only
  // main memory: it is how the shell names the graph you are in, and hiding it
  // makes shared graphs undiscoverable the moment someone shares one.
  return (
    <Show
      when={!directory.isPending()}
      fallback={
        <div
          class={
            isHeaderDrawer()
              ? "v2-header-workspace-skeleton"
              : "v2-workspace-skeleton"
          }
          aria-hidden="true"
        />
      }
    >
      <section
        ref={contextRef}
        class="v2-workspace-context"
        classList={{
          "is-compact": !!props.compact,
          "is-icon-only": !!props.iconOnly,
          "is-header-drawer": isHeaderDrawer(),
        }}
        // Deliberately unnamed. A named <section> is a landmark, and this strip
        // renders twice (header drawer + menu drawer) — two identical "Memory"
        // landmarks pointing at the same control. The trigger below carries the
        // full name, so the grouping needs none.
      >
        <Show
          when={isHeaderDrawer()}
          fallback={
            <DropdownMenu>
              <DropdownMenuTrigger
                class="v2-workspace-trigger"
                aria-label={`Space: ${activeLabel()}. Activate to switch Spaces.`}
                title="Switch Space"
              >
                <span
                  class="v2-workspace-trigger-icon"
                  data-readonly={activeIsReadOnly()}
                >
                  <Show keyed when={workspaceIcon(directory.activeWorkspace())}>
                    {(icon) => <V2Icon name={icon} />}
                  </Show>
                </span>
                <span class="v2-workspace-trigger-label">{activeLabel()}</span>
                <V2Icon name="down" class="v2-workspace-trigger-caret" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                class="v2-workspace-menu v2-floating-menu v2-portal-scope"
              >
                <For each={groups()}>
                  {(group) => (
                    <div class="v2-workspace-menu-group">
                      <Show when={group.label}>
                        <div class="v2-workspace-menu-label">{group.label}</div>
                      </Show>
                      <For each={group.items}>
                        {(graph) => (
                          <DropdownMenuItem
                            class="v2-workspace-menu-item"
                            aria-current={isCurrent(graph) ? "true" : undefined}
                            // Nested company graphs indent, matching the prod
                            // switcher's hierarchy.
                            style={{
                              "padding-left": `${10 + Math.min(companyGraphDepth(graph), 6) * 14}px`,
                            }}
                            onSelect={() => choose(graph)}
                          >
                            <V2Icon name={workspaceIcon(graph)} />
                            <span class="v2-workspace-menu-text">
                              <span class="v2-workspace-menu-name">
                                {workspaceLabel(graph)}
                              </span>
                              <Show when={workspaceDetail(graph)}>
                                <small>{workspaceDetail(graph)}</small>
                              </Show>
                            </span>
                            <Show when={!graph.isMain && !graph.canWrite}>
                              <span class="v2-workspace-menu-badge">
                                Read-only
                              </span>
                            </Show>
                            <Show when={isCurrent(graph)}>
                              <V2Icon
                                name="check"
                                class="v2-workspace-menu-check"
                                label="Current Space"
                              />
                            </Show>
                          </DropdownMenuItem>
                        )}
                      </For>
                    </div>
                  )}
                </For>
              </DropdownMenuContent>
            </DropdownMenu>
          }
        >
          <button
            ref={triggerRef}
            type="button"
            class="v2-workspace-trigger"
            aria-label={`Space: ${activeLabel()}. Activate to switch Spaces.`}
            aria-expanded={isDrawerOpen()}
            aria-controls="v2-header-memory-drawer"
            title="Switch Space"
            onClick={() => props.onDrawerOpenChange?.(!isDrawerOpen())}
          >
            <span
              class="v2-workspace-trigger-icon"
              data-readonly={activeIsReadOnly()}
            >
              <Show keyed when={workspaceIcon(directory.activeWorkspace())}>
                {(icon) => <V2Icon name={icon} />}
              </Show>
            </span>
            <Show when={!props.iconOnly}>
              <span class="v2-workspace-trigger-label">{activeLabel()}</span>
              <V2Icon name="down" class="v2-workspace-trigger-caret" />
            </Show>
          </button>

          <div
            id="v2-header-memory-drawer"
            class="v2-header-memory-drawer"
            data-active={isDrawerOpen() ? "true" : "false"}
            role="menu"
            aria-label="Choose Space"
            aria-hidden={isDrawerOpen() ? undefined : "true"}
          >
            <div class="v2-header-memory-drawer-body">
              <For each={groups()}>
                {(group) => (
                  <div class="v2-workspace-menu-group">
                    <Show when={group.label}>
                      <div class="v2-workspace-menu-label">{group.label}</div>
                    </Show>
                    <For each={group.items}>
                      {(graph) => (
                        <button
                          type="button"
                          role="menuitemradio"
                          class="v2-workspace-menu-item"
                          aria-checked={isCurrent(graph)}
                          aria-current={isCurrent(graph) ? "true" : undefined}
                          tabIndex={isDrawerOpen() ? 0 : -1}
                          style={{
                            "padding-left": `${10 + Math.min(companyGraphDepth(graph), 6) * 14}px`,
                          }}
                          onClick={() => {
                            props.onDrawerOpenChange?.(false)
                            choose(graph)
                          }}
                        >
                          <V2Icon name={workspaceIcon(graph)} />
                          <span class="v2-workspace-menu-text">
                            <span class="v2-workspace-menu-name">
                              {workspaceLabel(graph)}
                            </span>
                            <Show when={workspaceDetail(graph)}>
                              <small>{workspaceDetail(graph)}</small>
                            </Show>
                          </span>
                          <Show when={!graph.isMain && !graph.canWrite}>
                            <span class="v2-workspace-menu-badge">
                              Read-only
                            </span>
                          </Show>
                          <Show when={isCurrent(graph)}>
                            <V2Icon
                              name="check"
                              class="v2-workspace-menu-check"
                              label="Current Space"
                            />
                          </Show>
                        </button>
                      )}
                    </For>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
      </section>
    </Show>
  )
}

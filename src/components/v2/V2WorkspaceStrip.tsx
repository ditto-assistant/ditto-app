import { createEffect, createMemo, For, Show } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  companyGraphDepth,
  companyGraphParentPath,
  type GraphSwitcherGroup,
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
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { track } from "@/lib/analytics"

// Main Memory and personal spaces share one section in both memory menus.
const PERSONAL_GROUP_LABEL = "Personal"

function workspaceDetail(graph: AccessibleKnowledgeGraph): string {
  if (graph.isMain) return "Your primary memory"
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

  const groups = createMemo<GraphSwitcherGroup[]>(() => {
    const grouped = groupGraphSwitcherGraphs(directory.workspaces())
    const personal = grouped.filter(
      (group) => group.kind === "main" || group.kind === "personal"
    )
    const remaining = grouped.filter(
      (group) => group.kind !== "main" && group.kind !== "personal"
    )
    if (!personal.length) return remaining
    return [
      {
        key: "personal",
        label: PERSONAL_GROUP_LABEL,
        kind: "personal",
        items: personal.flatMap((group) => group.items),
      },
      ...remaining,
    ]
  })

  const activeLabel = createMemo(() => {
    const active = directory.activeWorkspace()
    if (active) return workspaceLabel(active)
    if (directory.isPending()) return "Loading memory…"
    // Keep the current route identifiable if its directory request fails;
    // this label does not create a selectable graph or imply access.
    const alias = activeGraphAlias()
    return !alias || alias === "main" ? "Main Memory" : alias
  })

  const activeIsReadOnly = createMemo(() => {
    const active = directory.activeWorkspace()
    return !!active && !active.isMain && !active.canWrite && active.canRead
  })

  const isCurrent = (graph: AccessibleKnowledgeGraph) =>
    directory.activeWorkspace()?.alias === graph.alias

  const isHeaderDrawer = () => props.presentation === "header-drawer"
  const isDrawerOpen = () => isHeaderDrawer() && !!props.drawerOpen

  createEffect(isDrawerOpen, (open) => {
    if (!open) return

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

    const closeFromFocus = (event: FocusEvent): void => {
      if (
        event.target instanceof Node &&
        !contextRef?.closest(".v2-shell-header")?.contains(event.target) &&
        !contextRef?.contains(event.target)
      ) {
        props.onDrawerOpenChange?.(false)
      }
    }
    document.addEventListener("focusin", closeFromFocus)
    document.addEventListener("pointerdown", closeFromOutside)
    document.addEventListener("keydown", closeFromKeyboard)
    return () => {
      document.removeEventListener("focusin", closeFromFocus)
      document.removeEventListener("pointerdown", closeFromOutside)
      document.removeEventListener("keydown", closeFromKeyboard)
    }
  })

  const choose = (graph: AccessibleKnowledgeGraph): void => {
    if (isCurrent(graph)) return
    track("graph_switcher", { action: "switch", readonly: !graph.canWrite })
    directory.selectWorkspace(graph)
  }

  const DirectoryStatus = () => (
    <Show when={directory.workspaces().length === 0}>
      <div class="v2-workspace-menu-status">
        <p role="status">
          {directory.isPending()
            ? "Loading memories…"
            : directory.error()
              ? "Couldn’t load memories."
              : "No memories available."}
        </p>
        <Show when={!directory.isPending() && directory.error()}>
          <button
            type="button"
            role="menuitem"
            class="v2-workspace-menu-retry"
            disabled={directory.isFetching()}
            tabindex={isHeaderDrawer() && !isDrawerOpen() ? -1 : 0}
            onClick={() => {
              // The pending state removes Retry. Keep focus on the stable
              // trigger instead of letting it fall back to the document.
              triggerRef?.focus({ preventScroll: true })
              void directory.refetch()
            }}
          >
            {directory.isFetching() ? "Retrying…" : "Retry"}
          </button>
        </Show>
      </div>
    </Show>
  )

  // Keep the trigger and drawer mounted while requests settle. Slow or failed
  // requests get feedback inside the menu rather than a missing control or an
  // empty opening. Graph choices still come only from the access response.
  return (
    <section
      ref={contextRef}
      class={[
        "v2-workspace-context",
        {
          "is-compact": !!props.compact,
          "is-icon-only": !!props.iconOnly,
          "is-header-drawer": isHeaderDrawer(),
        },
      ]}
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
              ref={triggerRef}
              class="v2-workspace-trigger"
              aria-label={`Memory: ${activeLabel()}. Activate to switch memories.`}
              title="Switch memory"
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
              <DirectoryStatus />
              <For each={groups()} keyed={(item) => item.key}>
                {(group) => (
                  <div class="v2-workspace-menu-group">
                    <Show when={group().label}>
                      <div class="v2-workspace-menu-label">{group().label}</div>
                    </Show>
                    <For each={group().items} keyed={(item) => item.alias}>
                      {(graph) => (
                        <DropdownMenuItem
                          class="v2-workspace-menu-item"
                          aria-current={isCurrent(graph()) ? "true" : undefined}
                          // Nested company graphs indent, matching the prod
                          // switcher's hierarchy.
                          style={{
                            "padding-left": `${10 + Math.min(companyGraphDepth(graph()), 6) * 14}px`,
                          }}
                          onSelect={() => choose(graph())}
                        >
                          <V2Icon name={workspaceIcon(graph())} />
                          <span class="v2-workspace-menu-text">
                            <span class="v2-workspace-menu-name">
                              {workspaceLabel(graph())}
                            </span>
                            <Show when={workspaceDetail(graph())}>
                              <small>{workspaceDetail(graph())}</small>
                            </Show>
                          </span>
                          <Show when={!graph().isMain && !graph().canWrite}>
                            <span class="v2-workspace-menu-badge">
                              Read-only
                            </span>
                          </Show>
                          <Show when={isCurrent(graph())}>
                            <V2Icon
                              name="check"
                              class="v2-workspace-menu-check"
                              label="Current memory"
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
          aria-label={`Memory: ${activeLabel()}. Activate to switch memories.`}
          aria-expanded={isDrawerOpen() ? "true" : "false"}
          aria-controls="v2-header-memory-drawer"
          title="Switch memory"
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
          role="region"
          aria-label="Memory"
          onKeyDown={(event) => {
            const keys = [
              "ArrowDown",
              "ArrowUp",
              "ArrowLeft",
              "ArrowRight",
              "Home",
              "End",
            ]
            if (!keys.includes(event.key)) return
            const items = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                '[role="menuitemradio"]'
              )
            )
            if (!items.length) return
            event.preventDefault()
            const index = items.indexOf(
              document.activeElement as HTMLButtonElement
            )
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? items.length - 1
                  : (index +
                      (["ArrowDown", "ArrowRight"].includes(event.key)
                        ? 1
                        : -1) +
                      items.length) %
                    items.length
            items[next]?.focus({ preventScroll: true })
          }}
          inert={!isDrawerOpen()}
          aria-hidden={isDrawerOpen() ? undefined : "true"}
        >
          <header class="v2-studio-drawer-heading">
            <h2>Memory</h2>
            <button
              type="button"
              aria-label="Close memory"
              class="v2-studio-drawer-close"
              onClick={() => {
                props.onDrawerOpenChange?.(false)
                triggerRef?.focus({ preventScroll: true })
              }}
            >
              <V2Icon name="close" />
            </button>
          </header>
          <div
            class="v2-header-memory-drawer-body"
            role="menu"
            aria-label="Choose memory"
          >
            <DirectoryStatus />
            <For each={groups()} keyed={(item) => item.key}>
              {(group) => (
                <div class="v2-workspace-menu-group">
                  <Show when={group().label}>
                    <div class="v2-workspace-menu-label">{group().label}</div>
                  </Show>
                  <For each={group().items} keyed={(item) => item.alias}>
                    {(graph) => (
                      <button
                        type="button"
                        role="menuitemradio"
                        class="v2-workspace-menu-item"
                        aria-checked={isCurrent(graph()) ? "true" : "false"}
                        aria-current={isCurrent(graph()) ? "true" : undefined}
                        tabindex={isDrawerOpen() ? 0 : -1}
                        style={{
                          "padding-left": `${10 + Math.min(companyGraphDepth(graph()), 6) * 14}px`,
                        }}
                        onClick={() => {
                          props.onDrawerOpenChange?.(false)
                          triggerRef?.focus({ preventScroll: true })
                          choose(graph())
                        }}
                      >
                        <V2Icon name={workspaceIcon(graph())} />
                        <span class="v2-workspace-menu-text">
                          <span class="v2-workspace-menu-name">
                            {workspaceLabel(graph())}
                          </span>
                          <Show when={workspaceDetail(graph())}>
                            <small>{workspaceDetail(graph())}</small>
                          </Show>
                        </span>
                        <Show when={!graph().isMain && !graph().canWrite}>
                          <span class="v2-workspace-menu-badge">Read-only</span>
                        </Show>
                        <Show when={isCurrent(graph())}>
                          <V2Icon
                            name="check"
                            class="v2-workspace-menu-check"
                            label="Current memory"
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
  )
}

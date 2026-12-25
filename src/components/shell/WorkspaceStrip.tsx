import { createMemo, createSignal, For, lazy, Loading, Show } from "solid-js"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { FLAG_SPACE_TEMPLATES } from "@/api/features"
import {
  companyGraphDepth,
  companyGraphParentPath,
  type GraphSwitcherGroup,
  groupGraphSwitcherGraphs,
} from "@/components/graphSwitcherGraphs"
import { BrandIcon } from "@/components/shell/Brand"
import {
  type InlineMenu,
  inlineMenuContent,
} from "@/components/shell/inlineMenu"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useFeature } from "@/hooks/useFeatures"
import { requestSettings } from "@/hooks/useHomeScreen"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import { msg, T, useT } from "@/i18n"
import { todoSpaceSupported } from "@/lib/todoRoute"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"
import { buildSpaceLink } from "@/lib/spaceLink"
import { toast } from "@/lib/toast"

const CreateSpaceDialog = lazy(() => import("./CreateSpaceDialog"), {
  export: "CreateSpaceDialog",
})

// Main Memory and personal spaces share one section in both memory menus.
const PERSONAL_GROUP_LABEL = "Personal"

function workspaceDetail(graph: AccessibleKnowledgeGraph): string {
  if (graph.isMain) return "Your own agents, chats, and memories"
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
interface WorkspaceStripProps {
  compact?: boolean
  /** Keep the full accessible name while rendering only the memory glyph. */
  iconOnly?: boolean
  /** Where the menu opens (the folded rail opens it to the right). */
  placement?: "bottom-start" | "right-start"
  /** Opens the menu inside the sidebar instead of floating it. */
  inline?: InlineMenu
  /** Called after navigating away (e.g. creating a Space or opening templates). */
  onNavigate?: () => void
}

/**
 * The space switcher at the top of the sidebar. A space holds its agents, so
 * it sits above them rather than in the top bar (the top bar is for the open
 * conversation). The placeholder keeps the row's height while access loads.
 */
export function SidebarSpaceSwitcher(props: {
  iconOnly?: boolean
  placement?: "bottom-start" | "right-start"
  inline?: InlineMenu
  onNavigate?: () => void
}) {
  return (
    <Loading
      fallback={
        <div class="studio-space-switcher-placeholder" aria-hidden="true" />
      }
    >
      <WorkspaceStrip
        compact
        iconOnly={props.iconOnly}
        placement={props.placement}
        inline={props.inline}
        onNavigate={props.onNavigate}
      />
    </Loading>
  )
}

export default function WorkspaceStrip(props: WorkspaceStripProps) {
  const t = useT()
  const directory = useWorkspaceDirectory()
  const surfaces = useSurfaceCoordinator()
  const activeGraph = useActiveGraphState()
  const canSeeTodos = useFeature("todo_boards")
  const canSeeTemplates = useFeature(FLAG_SPACE_TEMPLATES)
  const [createOpen, setCreateOpen] = createSignal(false)
  // Controlled so the phone sheet's close button can dismiss the menu.
  const [floatingOpen, setFloatingOpen] = createSignal(false)
  const menuOpen = () => props.inline?.open() ?? floatingOpen()
  const setMenuOpen = (open: boolean) => {
    if (props.inline) props.inline.setOpen(open)
    else setFloatingOpen(open)
  }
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
    const alias = activeGraphAlias()
    // Personal Space is always the caller's own main graph; paint its label
    // immediately on cold boot instead of flashing "Loading memory…".
    if (!alias || alias === "main") return t(msg("Personal Space"))
    if (directory.isPending()) return "Loading memory…"
    // Keep the current route identifiable if its directory request fails;
    // this label does not create a selectable graph or imply access.
    if (directory.error()) return alias
    // Resolved another way (a moved Space's redirect): name it.
    const graph = activeGraph()
    if (graph.status === "resolved") return graph.label
    if (graph.status === "loading") return "Loading memory…"
    // Not in the directory: a stale or shared link to a Space the viewer
    // can't open. Naming the raw alias made it look like a real Space
    // (DITTO-4177).
    return t(msg("Unavailable Space"))
  })

  const activeIsReadOnly = createMemo(() => {
    const active = directory.activeWorkspace()
    return !!active && !active.isMain && !active.canWrite && active.canRead
  })

  const isCurrent = (graph: AccessibleKnowledgeGraph) =>
    directory.activeWorkspace()?.alias === graph.alias

  const choose = (graph: AccessibleKnowledgeGraph): void => {
    if (isCurrent(graph)) return
    track("graph_switcher", { action: "switch", readonly: !graph.canWrite })
    directory.selectWorkspace(graph)
  }

  // FB-114: the Space you are in, as a link to send its members. Personal
  // Space is each viewer's own and a subscribed graph (@handle) is not a
  // membership, so neither offers one.
  const activeSpaceLink = createMemo(() => {
    const active = directory.activeWorkspace()
    if (!active || active.isMain || active.alias.startsWith("@")) return null
    return buildSpaceLink(active.alias)
  })

  const copySpaceLink = async (): Promise<void> => {
    const link = activeSpaceLink()
    if (!link) return
    track("graph_switcher", { action: "copy_link" })
    if (await copyTextToClipboard(link)) {
      toast.success(
        t(msg("Link copied. Only members of this Space can open it."))
      )
    } else {
      toast.error(t(msg("Failed to copy link")))
    }
  }

  const openCreateDialog = (): void => {
    setCreateOpen(true)
  }

  const openTemplates = (): void => {
    track("graph_switcher", { action: "from_template" })
    requestSettings("groups")
    props.onNavigate?.()
  }

  // Keep the trigger and menu mounted while requests settle. Slow or failed
  // requests get feedback inside the menu rather than a missing control or an
  // empty opening. Graph choices still come only from the access response.
  return (
    <section
      class={[
        "workspace-context",
        { "is-compact": !!props.compact, "is-icon-only": !!props.iconOnly },
      ]}
      // Deliberately unnamed: a named <section> is a landmark, and the
      // trigger below already carries the full name.
    >
      {/* Non-modal so the New Space dialog owns #root isolation cleanly when
          opened from this menu (matching ThreadRowMenu and StudioAccount). */}
      <DropdownMenu
        modal={false}
        open={menuOpen()}
        onOpenChange={setMenuOpen}
        placement={props.placement ?? "bottom-start"}
      >
        <DropdownMenuTrigger
          ref={triggerRef}
          class="workspace-trigger"
          aria-label={`Memory: ${activeLabel()}. Activate to switch memories.`}
          title="Switch memory"
        >
          <span
            class="workspace-trigger-icon"
            data-readonly={activeIsReadOnly()}
          >
            <Show keyed when={workspaceIcon(directory.activeWorkspace())}>
              {(icon) => <BrandIcon name={icon} />}
            </Show>
          </span>
          <Show when={!props.iconOnly}>
            <span class="workspace-trigger-label">{activeLabel()}</span>
            <BrandIcon name="down" class="workspace-trigger-caret" />
          </Show>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          {...inlineMenuContent(props.inline)}
          class={
            props.inline
              ? "workspace-menu studio-inline-menu"
              : "workspace-menu floating-menu portal-scope"
          }
          onCloseAutoFocus={(event: Event) => {
            // Suppress the menu's close-focus return while handing focus to the
            // New Space dialog so the trigger does not steal focus back.
            if (createOpen()) event.preventDefault()
          }}
        >
          {/* Phones show the menu as a full-screen sheet (app.css); this
              header gives it a title and a close target. Hidden elsewhere. */}
          <div class="workspace-menu-header">
            <span class="workspace-menu-title">
              <T>Spaces</T>
            </span>
            <button
              type="button"
              role="menuitem"
              class="workspace-menu-close"
              aria-label={t(msg("Close"))}
              onClick={() => {
                setMenuOpen(false)
                triggerRef?.focus({ preventScroll: true })
              }}
            >
              <BrandIcon name="close" />
            </button>
          </div>
          <div class="workspace-menu-list">
            <Show when={directory.workspaces().length === 0}>
              <div class="workspace-menu-status">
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
                    class="workspace-menu-retry"
                    disabled={directory.isFetching()}
                    onClick={() => {
                      // The pending state removes Retry. Keep focus on the
                      // stable trigger instead of letting it fall to the page.
                      triggerRef?.focus({ preventScroll: true })
                      void directory.refetch()
                    }}
                  >
                    {directory.isFetching() ? "Retrying…" : "Retry"}
                  </button>
                </Show>
              </div>
            </Show>
            {/* The spaces are one set of mutually exclusive choices: radio
                items, checked on the space you are in. */}
            <DropdownMenuRadioGroup
              value={directory.activeWorkspace()?.alias ?? ""}
            >
              <For each={groups()} keyed={(item) => item.key}>
                {(group) => (
                  <div class="workspace-menu-group">
                    <Show when={group().label}>
                      <div class="workspace-menu-label">{group().label}</div>
                    </Show>
                    <For each={group().items} keyed={(item) => item.alias}>
                      {(graph) => (
                        <DropdownMenuRadioItem
                          value={graph().alias}
                          indicator="none"
                          closeOnSelect
                          class="workspace-menu-item"
                          // Nested company graphs indent, matching the prod
                          // switcher's hierarchy.
                          style={{
                            "padding-left": `${10 + Math.min(companyGraphDepth(graph()), 6) * 14}px`,
                          }}
                          onSelect={() => choose(graph())}
                        >
                          <BrandIcon name={workspaceIcon(graph())} />
                          <span class="workspace-menu-text">
                            <span class="workspace-menu-name">
                              {workspaceLabel(graph())}
                            </span>
                            <Show when={workspaceDetail(graph())}>
                              <small>{workspaceDetail(graph())}</small>
                            </Show>
                          </span>
                          <Show when={!graph().isMain && !graph().canWrite}>
                            <span class="workspace-menu-badge">Read-only</span>
                          </Show>
                          <Show when={isCurrent(graph())}>
                            <BrandIcon
                              name="check"
                              class="workspace-menu-check"
                              label="Current memory"
                            />
                          </Show>
                        </DropdownMenuRadioItem>
                      )}
                    </For>
                  </div>
                )}
              </For>
            </DropdownMenuRadioGroup>
          </div>
          <Show
            when={
              canSeeTodos() && todoSpaceSupported(directory.activeWorkspace())
            }
          >
            <div class="workspace-menu-actions">
              <DropdownMenuItem
                class="workspace-menu-action"
                onSelect={() => {
                  const space = directory.activeWorkspace()
                  if (!space || !todoSpaceSupported(space)) return
                  surfaces.openTodoBoard()
                  props.onNavigate?.()
                }}
              >
                <BrandIcon name="check" />
                <T>Open to-dos</T>
              </DropdownMenuItem>
            </div>
          </Show>
          <Show when={activeSpaceLink()}>
            <div class="workspace-menu-actions">
              <DropdownMenuItem
                class="workspace-menu-action"
                data-testid="copy-space-link"
                onSelect={() => void copySpaceLink()}
              >
                <BrandIcon name="link" />
                <T>Copy link to this Space</T>
              </DropdownMenuItem>
            </div>
          </Show>
          <div class="workspace-menu-actions">
            <DropdownMenuItem
              class="workspace-menu-action"
              onSelect={openCreateDialog}
            >
              <BrandIcon name="plus" />
              <T>New Space</T>
            </DropdownMenuItem>
            <Show when={canSeeTemplates()}>
              <DropdownMenuItem
                class="workspace-menu-action"
                onSelect={openTemplates}
              >
                <BrandIcon name="copy" />
                <T>From a template</T>
              </DropdownMenuItem>
            </Show>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <Show when={createOpen()}>
        <OptionalLazyBoundary name="CreateSpaceDialog">
          <Loading fallback={null}>
            <CreateSpaceDialog
              open={createOpen()}
              onOpenChange={setCreateOpen}
              onCreated={() => props.onNavigate?.()}
              returnFocusTo={() => triggerRef}
              workspaces={directory.workspaces}
            />
          </Loading>
        </OptionalLazyBoundary>
      </Show>
    </section>
  )
}

import {
  createEffect,
  createMemo,
  createSignal,
  lazy,
  Loading,
  Show,
} from "solid-js"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { companyGraphParentPath } from "@/components/graphSwitcherGraphs"
import { BrandIcon } from "@/components/shell/Brand"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import { msg, useT } from "@/i18n"
import { rememberSpace } from "@/lib/recentSpaces"

const loadSwitcher = () => import("@/components/spaces/SpaceSwitcherDialog")
const SpaceSwitcherDialog = lazy(loadSwitcher)

function workspaceIcon(
  graph: AccessibleKnowledgeGraph | undefined
): "memory-dropdown" | "memory-dropdown-graph" | "memory-dropdown-nested" {
  if (!graph || graph.isMain) return "memory-dropdown"
  return companyGraphParentPath(graph)
    ? "memory-dropdown-nested"
    : "memory-dropdown-graph"
}

interface WorkspaceStripProps {
  compact?: boolean
  /** Keep the full accessible name while rendering only the memory glyph. */
  iconOnly?: boolean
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
        onNavigate={props.onNavigate}
      />
    </Loading>
  )
}

/** Names the Space you are in, and opens the Space switcher. */
export default function WorkspaceStrip(props: WorkspaceStripProps) {
  const t = useT()
  const directory = useWorkspaceDirectory()
  const activeGraph = useActiveGraphState()
  const { user } = useAuth()
  const [open, setOpen] = createSignal(false)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let triggerRef: HTMLButtonElement | undefined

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

  // However the person got here (a link, a notification), it is a Space the
  // switcher can offer to go back to.
  createEffect(
    () => ({
      uid: user()?.uid,
      alias: directory.activeWorkspace()?.alias,
    }),
    ({ uid, alias }) => {
      if (alias) rememberSpace(uid, alias)
    }
  )

  return (
    <section
      class={[
        "workspace-context",
        { "is-compact": !!props.compact, "is-icon-only": !!props.iconOnly },
      ]}
      // Deliberately unnamed: a named <section> is a landmark, and the
      // trigger below already carries the full name.
    >
      <button
        ref={triggerRef}
        type="button"
        class="workspace-trigger"
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        aria-label={`Memory: ${activeLabel()}. Activate to switch memories.`}
        title={t(msg("Switch Space"))}
        onPointerEnter={() => void loadSwitcher().catch(() => undefined)}
        onClick={() => setOpen(true)}
      >
        <span class="workspace-trigger-icon" data-readonly={activeIsReadOnly()}>
          <Show keyed when={workspaceIcon(directory.activeWorkspace())}>
            {(icon) => <BrandIcon name={icon} />}
          </Show>
        </span>
        <Show when={!props.iconOnly}>
          <span class="workspace-trigger-label">{activeLabel()}</span>
          <BrandIcon name="down" class="workspace-trigger-caret" />
        </Show>
      </button>
      <Show when={open()}>
        <OptionalLazyBoundary name="SpaceSwitcherDialog">
          <Loading fallback={null}>
            <SpaceSwitcherDialog
              anchor="sidebar"
              opener={() => triggerRef}
              onClose={() => setOpen(false)}
              onNavigate={() => props.onNavigate?.()}
            />
          </Loading>
        </OptionalLazyBoundary>
      </Show>
    </section>
  )
}

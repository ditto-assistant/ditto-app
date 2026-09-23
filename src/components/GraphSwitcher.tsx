import {
  deferSurfaceLeave,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import {
  Building2,
  Check,
  ChevronsUpDown,
  CornerDownLeft,
  CornerDownRight,
  Database,
  Eye,
  Lock,
  Network,
  Plus,
  Search,
  X,
} from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { Portal } from "solid-js/web"
import { toast } from "sonner-solid"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  activeGraphAlias,
  graphAliasMatches,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useFeature } from "@/hooks/useFeatures"
import {
  FLAG_COMPANIES,
  FLAG_COMPANY_CREATION_WHITELIST,
  FLAG_DEDICATED_GRAPHS,
} from "@/api/features"
import { useCreateDedicatedGraph } from "@/hooks/useAppStore"
import { useCompanies } from "@/hooks/useCompanies"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useUser } from "@/hooks/useUser"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { registerableKeyboardShortcut } from "@/lib/keyboardShortcuts"
import { planTierDisplayName } from "@/lib/planTierNames"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"
import {
  companyGraphDepth,
  companyGraphParentPath,
  type GraphSwitcherGroup,
  groupGraphSwitcherGraphs,
} from "@/components/graphSwitcherGraphs"

const COMPANY_TIER = 3

// A graph row in the picker, or one of the trailing create actions. The flat list
// is what arrow keys navigate, so create actions are part of it.
type PaletteItem =
  | { kind: "graph"; graph: AccessibleKnowledgeGraph }
  | { kind: "new-graph" }
  | { kind: "new-company"; locked: boolean }

/**
 * iOS Safari can dispatch a compatibility click to content below a backdrop
 * when the backdrop disappears during a touch. Consume pointer-down before
 * closing so dismissal never activates the underlying page.
 */
export function dismissGraphSwitcherFromBackdrop(
  event: Pick<PointerEvent, "preventDefault" | "stopPropagation">,
  close: () => void
): void {
  event.preventDefault()
  event.stopPropagation()
  close()
}

function graphLabel(
  g: AccessibleKnowledgeGraph,
  t: ReturnType<typeof useT>
): string {
  if (g.isMain) return t(msg("Main Memory"))
  return g.name || g.alias
}

function graphSubtitle(
  g: AccessibleKnowledgeGraph,
  t: ReturnType<typeof useT>
): string {
  if (g.isMain)
    return t(msg("Your personal Space for agents, chats, and memories"))
  const parentPath = companyGraphParentPath(g)
  if (parentPath) return t(msg("Inside {{path}}"), { path: parentPath })
  // Subscribed graphs surface as "@handle"; otherwise the alias is informative.
  return g.alias.startsWith("@") ? g.alias : ""
}

function graphRowPadding(g: AccessibleKnowledgeGraph): string {
  const visibleDepth = Math.min(companyGraphDepth(g), 6)
  return `${0.625 + visibleDepth * 1.125}rem`
}

// GraphSwitcher: the sidebar "Spaces" control. A trigger button shows the active
// graph; clicking it (or ⌘K) opens a command-palette quick-switcher that searches
// + groups every graph you can reach (your graphs, shared/company graphs, and
// read-only subscriptions) and can create a new graph or company. Writes the
// ?graph= URL param (single source of truth) via setActiveGraphAlias.
export default function GraphSwitcher(props: {
  collapsed?: boolean
  onBeforeOpen?: () => void
}) {
  const t = useT()
  const { user: authUser } = useAuth()
  const accessible = useAccessibleKnowledgeGraphs()
  const companies = useCompanies()
  const user = useUser()
  const canSeeNewGraph = useFeature(FLAG_DEDICATED_GRAPHS)
  const canSeeNewCompany = useFeature(FLAG_COMPANIES)
  const hasCompanyCreationWhitelist = useFeature(
    FLAG_COMPANY_CREATION_WHITELIST
  )
  const createGraph = useCreateDedicatedGraph()

  const [open, setOpen] = createSignal(false)
  const [query, setQuery] = createSignal("")
  const [activeIndex, setActiveIndex] = createSignal(0)
  // "list" = browse/switch; "new-graph" = inline name entry for a new graph.
  const [mode, setMode] = createSignal<"list" | "new-graph">("list")
  const [newName, setNewName] = createSignal("")
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let inputRef: HTMLInputElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let nameRef: HTMLInputElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let triggerRef: HTMLButtonElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let panelRef: HTMLDivElement | undefined
  // The element focused before the palette opened, so we can restore focus on
  // close (a11y requirement for modal dialogs).
  let previouslyFocused: HTMLElement | null = null

  const [retained, setRetained] = createStore<{
    graphs: AccessibleKnowledgeGraph[]
  }>({ graphs: [] })
  let retainedUserID: string | undefined
  createEffect(() => {
    const nextUserID = authUser()?.uid
    if (retainedUserID !== nextUserID || !nextUserID) {
      retainedUserID = nextUserID
      setRetained("graphs", [])
    }
  })
  createEffect(() => {
    if (
      hasErrorStatus(accessible.error, 401) ||
      hasErrorStatus(accessible.error, 403)
    ) {
      setRetained("graphs", [])
      return
    }
    if (accessible.data !== undefined) {
      // A background ACL refetch may momentarily be pending. Keep the same
      // graph objects mounted until the next authoritative snapshot arrives,
      // then reconcile by alias so existing rows retain focus and scroll.
      setRetained(
        "graphs",
        reconcile([...accessible.data.knowledgeGraphs], { key: "alias" })
      )
    }
  })

  const list = createMemo<readonly AccessibleKnowledgeGraph[]>(() => {
    return retained.graphs
  })

  // Company creation requires the top paid tier, with an explicit per-user whitelist
  // for temporary free access. It remains limited to one real company.
  const hasCompanyTier = () =>
    !user.isLoading &&
    !user.isPending &&
    effectivePlanTier(user.data) >= COMPANY_TIER
  const hasCompany = () =>
    !companies.isLoading &&
    !companies.isPending &&
    (companies.data?.companies ?? []).some((c) => c.kind === "company")
  const canCreateCompany = () =>
    (hasCompanyTier() || hasCompanyCreationWhitelist()) && !hasCompany()

  const matches = (g: AccessibleKnowledgeGraph) => {
    const q = query().trim().toLowerCase()
    if (!q) return true
    return (
      graphLabel(g, t).toLowerCase().includes(q) ||
      g.alias.toLowerCase().includes(q)
    )
  }

  // Product ownership drives the hierarchy. A transferred graph keeps its
  // origin uid in storage, but belongs under its company in the switcher.
  const [retainedGroups, setRetainedGroups] = createStore<GraphSwitcherGroup[]>(
    []
  )
  createEffect(() => {
    const next = groupGraphSwitcherGraphs(list().filter(matches))
    // The outer For is keyed by group object identity and each group wraps its
    // rows. Keep each existing items array when reconciling groups: an outer
    // reconcile keyed by `key` would otherwise recursively reconcile those
    // alias-only items by index before the alias-keyed update below.
    const groupsWithRetainedItems = next.map((group) => ({
      ...group,
      items:
        retainedGroups.find((retained) => retained.key === group.key)?.items ??
        [],
    }))
    setRetainedGroups(reconcile(groupsWithRetainedItems, { key: "key" }))
    next.forEach((group, index) =>
      setRetainedGroups(
        index,
        "items",
        reconcile(group.items, { key: "alias" })
      )
    )
  })
  const groups = () => retainedGroups

  // Flat, keyboard-navigable list: every visible graph, then the create actions.
  const flat = createMemo<PaletteItem[]>(() => {
    const graphItems: PaletteItem[] = groups().flatMap((grp) =>
      grp.items.map((graph) => ({ kind: "graph" as const, graph }))
    )
    const q = query().trim().toLowerCase()
    const createItems: PaletteItem[] = []
    // Hide the create actions while actively filtering to existing graphs, and
    // behind their rollout flags (the backend also 403s the create).
    if (!q) {
      if (canSeeNewGraph()) createItems.push({ kind: "new-graph" })
      if (canSeeNewCompany())
        createItems.push({ kind: "new-company", locked: !canCreateCompany() })
    }
    return [...graphItems, ...createItems]
  })

  // Keep activeIndex in range as the filtered list changes.
  createEffect(() => {
    const n = flat().length
    if (activeIndex() >= n) setActiveIndex(Math.max(0, n - 1))
  })

  const flatIndexOfGraph = (alias: string) =>
    flat().findIndex((it) => it.kind === "graph" && it.graph.alias === alias)

  const activeGraph = createMemo(() => {
    const alias = activeGraphAlias()
    return (
      list().find((g) => g.alias === alias) ??
      list().find((g) => graphAliasMatches(g.alias, alias))
    )
  })
  const activeIsReadOnly = createMemo(() => {
    const g = activeGraph()
    return !!g && !g.isMain && !g.canWrite && g.canRead
  })
  const triggerLabel = createMemo(() => {
    const g = activeGraph()
    if (g) return graphLabel(g, t)
    const alias = activeGraphAlias()
    if (!alias || alias === "main") return t(msg("Main Memory"))
    return accessible.isLoading || accessible.isPending
      ? t(msg("Loading Space…"))
      : t(msg("Unavailable Space"))
  })

  const openPalette = () => {
    const focused = document.activeElement as HTMLElement | null
    previouslyFocused =
      focused && focused !== document.body ? focused : (triggerRef ?? null)
    props.onBeforeOpen?.()
    setQuery("")
    setMode("list")
    setActiveIndex(0)
    setOpen(true)
    queueMicrotask(() => inputRef?.focus())
  }
  const close = () => {
    setOpen(false)
    setQuery("")
    setMode("list")
    setNewName("")
    // Restore focus to whatever opened the palette (trigger button or composer).
    const preferredTarget = previouslyFocused ?? triggerRef
    const target =
      preferredTarget?.isConnected && !preferredTarget.closest("[inert]")
        ? preferredTarget
        : document.querySelector<HTMLElement>(
            "[data-modal-return-focus-default='true']"
          )
    queueMicrotask(() => target?.focus())
    previouslyFocused = null
  }

  const chooseGraph = (g: AccessibleKnowledgeGraph) => {
    if (deferSurfaceLeave(() => chooseGraph(g))) return
    setActiveGraphAlias(g.isMain ? "main" : g.alias)
    track("graph_switcher", { action: "switch", readonly: !g.canWrite })
    toast.success(t(msg("Switched to {{name}}"), { name: graphLabel(g, t) }))
    close()
  }

  const startNewGraph = () => {
    setMode("new-graph")
    setNewName(query().trim())
    queueMicrotask(() => nameRef?.focus())
  }

  const submitNewGraph = async () => {
    const name = newName().trim()
    if (!name || createGraph.isPending) return
    try {
      const res = await createGraph.mutateAsync(name)
      track("graph_switcher", { action: "create_graph" })
      // A dedicated graph's alias is its appID (same string the accessible list
      // reports), so we can switch into it immediately.
      runAfterSurfaceLeave(() => {
        if (res?.appID) setActiveGraphAlias(res.appID)
        close()
      })
    } catch {
      // useCreateDedicatedGraph already toasts on error.
    }
  }

  const goNewCompany = (locked: boolean) => {
    // Company creation has its own gated form (tier 3 + KG options) in Settings →
    // Companies; route there rather than duplicating it. Locked rows land on the
    // same place so the user sees the upgrade/limit messaging in context.
    track("graph_switcher", { action: "new_company", locked })
    requestSettings()
    setSettingsSurfaceTab("companies")
    close()
  }

  const activateItem = (it: PaletteItem) => {
    if (it.kind === "graph") chooseGraph(it.graph)
    else if (it.kind === "new-graph") startNewGraph()
    else goNewCompany(it.locked)
  }

  const onListKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActiveIndex((i) => Math.min(flat().length - 1, i + 1))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIndex((i) => Math.max(0, i - 1))
    } else if (e.key === "Enter") {
      e.preventDefault()
      const it = flat()[activeIndex()]
      if (it) activateItem(it)
    } else if (e.key === "Escape") {
      e.preventDefault()
      close()
    } else if (e.key === "Tab") {
      // Trap focus inside the dialog so Tab/Shift+Tab can't escape to the page.
      const panel = panelRef
      if (!panel) return
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const activeEl = document.activeElement as HTMLElement | null
      if (e.shiftKey) {
        if (activeEl === first || !panel.contains(activeEl)) {
          e.preventDefault()
          last.focus()
        }
      } else if (activeEl === last || !panel.contains(activeEl)) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  createHotkey(
    () => registerableKeyboardShortcut("switch-workspace"),
    (event) => {
      event.preventDefault()
      if (open()) {
        close()
      } else {
        openPalette()
      }
    },
    { ignoreInputs: false }
  )

  return (
    // Keep the trigger mounted through an ACL refresh. Its label already
    // distinguishes loading from an unavailable graph, and unmounting this
    // shell would reset both the open palette and the sidebar's fixed height.
    <>
      {/* No visible "Spaces" heading — the network icon + active graph name in
          the trigger make it self-evident. The aria-label below carries the
          "Spaces" semantics for screen readers, including the active graph. */}
      <Show
        when={props.collapsed}
        fallback={
          <div class="block">
            <button
              ref={triggerRef}
              type="button"
              onClick={openPalette}
              aria-label={t(
                msg("Space: {{name}}. Activate to switch or create a Space."),
                { name: triggerLabel() }
              )}
              title={t(msg("Switch or create a Space"))}
              aria-haspopup="dialog"
              class="flex w-full items-center gap-2 rounded-md border border-border/60 bg-background px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted/60 focus:outline-none focus:ring-2 focus:ring-primary/35"
            >
              <span
                class={cn(
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px]",
                  activeIsReadOnly()
                    ? "bg-amber-500/15 text-amber-500"
                    : "bg-primary/15 text-primary"
                )}
              >
                <Show
                  when={activeIsReadOnly()}
                  fallback={<Network class="h-3 w-3" />}
                >
                  <Eye class="h-3 w-3" />
                </Show>
              </span>
              <span class="min-w-0 flex-1 truncate">{triggerLabel()}</span>
              <ChevronsUpDown class="h-4 w-4 shrink-0 text-muted-foreground" />
            </button>
          </div>
        }
      >
        {/* Compact icon-only trigger for the collapsed rail. Styled to match the
            other rail icon buttons (SidebarIconButton). Opens the same palette. */}
        <button
          ref={triggerRef}
          type="button"
          onClick={openPalette}
          aria-label={t(
            msg("Space: {{name}}. Activate to switch or create a Space."),
            { name: triggerLabel() }
          )}
          title={t(msg("Switch or create a Space"))}
          aria-haspopup="dialog"
          class="relative mx-auto flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
        >
          <Show
            when={activeIsReadOnly()}
            fallback={<Network class="h-[18px] w-[18px] text-primary/85" />}
          >
            <Eye class="h-[18px] w-[18px] text-amber-500" />
          </Show>
        </button>
      </Show>

      <Show when={open()}>
        <Portal>
          <div class="fixed inset-0 z-[300] flex items-start justify-center">
            {/* Scrim */}
            <div
              aria-hidden="true"
              data-testid="graph-switcher-backdrop"
              class="absolute inset-0 touch-none bg-foreground/20 backdrop-blur-[1px]"
              onPointerDown={(event) =>
                dismissGraphSwitcherFromBackdrop(event, close)
              }
            />
            {/* Panel */}
            <div
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label={t(msg("Switch Space"))}
              class="relative mt-[12vh] flex max-h-[min(76vh,760px)] w-[min(92vw,560px)] flex-col overflow-hidden rounded-xl border border-border bg-popover shadow-2xl"
              onKeyDown={onListKeyDown}
            >
              <Show
                when={mode() === "list"}
                fallback={
                  // Inline "name your new graph" step
                  <div class="p-4">
                    <h2 class="mb-1 text-sm font-semibold text-foreground">
                      <T>New Space</T>
                    </h2>
                    <p class="mb-3 text-xs text-muted-foreground">
                      <T>
                        A Space brings your agents, chats, files, and memories
                        together. You control who can access it.
                      </T>
                    </p>
                    <input
                      ref={nameRef}
                      value={newName()}
                      onInput={(e) => setNewName(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        // Stop these keys from bubbling to the dialog's
                        // onListKeyDown, which would double-trigger (Enter also
                        // activating a list row; Escape also closing the whole
                        // dialog instead of just leaving new-graph mode).
                        if (e.key === "Enter") {
                          e.preventDefault()
                          e.stopPropagation()
                          void submitNewGraph()
                        } else if (e.key === "Escape") {
                          e.preventDefault()
                          e.stopPropagation()
                          setMode("list")
                          queueMicrotask(() => inputRef?.focus())
                        }
                      }}
                      placeholder={t(msg("Space name (e.g. engineering)"))}
                      aria-label={t(msg("New Space name"))}
                      class="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                    />
                    <div class="mt-3 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        class="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted"
                        onClick={() => {
                          setMode("list")
                          queueMicrotask(() => inputRef?.focus())
                        }}
                      >
                        <T>Cancel</T>
                      </button>
                      <button
                        type="button"
                        disabled={!newName().trim() || createGraph.isPending}
                        class="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
                        onClick={() => void submitNewGraph()}
                      >
                        {createGraph.isPending ? (
                          <T>Creating…</T>
                        ) : (
                          <T>Create Space</T>
                        )}
                      </button>
                    </div>
                  </div>
                }
              >
                {/* Search */}
                <div class="flex items-center gap-2 border-b border-border/60 px-3.5 py-3">
                  <Search class="h-4 w-4 shrink-0 text-muted-foreground" />
                  <input
                    ref={inputRef}
                    value={query()}
                    onInput={(e) => {
                      setQuery(e.currentTarget.value)
                      setActiveIndex(0)
                    }}
                    placeholder={t(msg("Search Spaces…"))}
                    class="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={t(msg("Close Space switcher"))}
                    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                    onClick={close}
                  >
                    <X class="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Results */}
                <div class="min-h-0 flex-1 overflow-y-auto py-1.5">
                  <Show
                    when={groups().length > 0}
                    fallback={
                      <div class="px-4 py-8 text-center text-sm text-muted-foreground">
                        <T>
                          No Spaces match “<Var>{query()}</Var>”
                        </T>
                      </div>
                    }
                  >
                    <For each={groups()}>
                      {(grp) => (
                        <div class="px-1.5">
                          <Show when={grp.label}>
                            <div class="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
                              {grp.label}
                            </div>
                          </Show>
                          <For each={grp.items}>
                            {(g) => {
                              const idx = () => flatIndexOfGraph(g.alias)
                              const isActiveRow = () => activeIndex() === idx()
                              const isCurrent = () =>
                                (g.isMain ? "main" : g.alias) ===
                                activeGraphAlias()
                              return (
                                <button
                                  type="button"
                                  onClick={() => chooseGraph(g)}
                                  onMouseEnter={() => setActiveIndex(idx())}
                                  style={{ "padding-left": graphRowPadding(g) }}
                                  class={cn(
                                    "flex w-full items-center gap-2.5 rounded-md py-2 pr-2.5 text-left",
                                    isActiveRow() ? "bg-muted" : ""
                                  )}
                                >
                                  <Show when={companyGraphDepth(g) > 0}>
                                    <CornerDownRight
                                      class="h-3.5 w-3.5 shrink-0 text-muted-foreground/60"
                                      aria-hidden="true"
                                    />
                                  </Show>
                                  <span
                                    class={cn(
                                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px]",
                                      g.isMain
                                        ? "bg-primary/15 text-primary"
                                        : !g.canWrite
                                          ? "bg-amber-500/15 text-amber-500"
                                          : g.owned
                                            ? "bg-primary/15 text-primary"
                                            : "bg-primary/15 text-primary"
                                    )}
                                  >
                                    <Show
                                      when={g.isMain}
                                      fallback={
                                        <Show
                                          when={!g.canWrite}
                                          fallback={
                                            <Network class="h-3.5 w-3.5" />
                                          }
                                        >
                                          <Eye class="h-3.5 w-3.5" />
                                        </Show>
                                      }
                                    >
                                      <Database class="h-3.5 w-3.5" />
                                    </Show>
                                  </span>
                                  <span class="min-w-0 flex-1">
                                    <span class="block truncate text-sm text-foreground">
                                      {graphLabel(g, t)}
                                    </span>
                                    <Show when={graphSubtitle(g, t)}>
                                      <span class="block truncate text-xs text-muted-foreground">
                                        {graphSubtitle(g, t)}
                                      </span>
                                    </Show>
                                  </span>
                                  <Show when={!g.canWrite && !g.isMain}>
                                    <span class="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                      <T>Read-only</T>
                                    </span>
                                  </Show>
                                  <Show when={isCurrent()}>
                                    <Check class="h-4 w-4 shrink-0 text-primary" />
                                  </Show>
                                </button>
                              )
                            }}
                          </For>
                        </div>
                      )}
                    </For>
                  </Show>
                </div>

                {/* Create actions — pinned above the footer so creating is always
                    reachable; hidden while filtering to existing graphs. */}
                <Show when={!query().trim()}>
                  <div class="border-t border-border/60 px-1.5 py-1.5">
                    <For each={flat().filter((it) => it.kind !== "graph")}>
                      {(it) => {
                        const idx = () => flat().indexOf(it)
                        const isActiveRow = () => activeIndex() === idx()
                        const locked = it.kind === "new-company" && it.locked
                        return (
                          <button
                            type="button"
                            onClick={() => activateItem(it)}
                            onMouseEnter={() => setActiveIndex(idx())}
                            class={cn(
                              "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left",
                              isActiveRow() ? "bg-muted" : ""
                            )}
                          >
                            <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-muted text-muted-foreground">
                              <Show
                                when={it.kind === "new-graph"}
                                fallback={<Building2 class="h-3.5 w-3.5" />}
                              >
                                <Plus class="h-3.5 w-3.5" />
                              </Show>
                            </span>
                            <span class="min-w-0 flex-1">
                              <span class="block truncate text-sm text-foreground">
                                {it.kind === "new-graph" ? (
                                  <T>New Space</T>
                                ) : (
                                  <T>New company</T>
                                )}
                              </span>
                              <span class="block truncate text-xs text-muted-foreground">
                                {it.kind === "new-graph" ? (
                                  <T>
                                    A private Space for your agents, chats, and
                                    memories
                                  </T>
                                ) : locked ? (
                                  <T>
                                    Upgrade to{" "}
                                    <Var>
                                      {planTierDisplayName(COMPANY_TIER)}
                                    </Var>
                                  </T>
                                ) : (
                                  <T>
                                    A collection of shared Spaces for your team
                                  </T>
                                )}
                              </span>
                            </span>
                            <Show when={locked}>
                              <span class="flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-500">
                                <Lock class="h-3 w-3" />{" "}
                                {planTierDisplayName(COMPANY_TIER)}
                              </span>
                            </Show>
                          </button>
                        )
                      }}
                    </For>
                  </div>
                </Show>

                {/* Footer hints */}
                <div class="flex items-center justify-between border-t border-border/60 px-3.5 py-2 text-[11px] text-muted-foreground">
                  <span class="flex items-center gap-3">
                    <span class="flex items-center gap-1">
                      <kbd class="rounded bg-muted px-1">↑</kbd>
                      <kbd class="rounded bg-muted px-1">↓</kbd> <T>navigate</T>
                    </span>
                    <span class="flex items-center gap-1">
                      <CornerDownLeft class="h-3 w-3" /> <T>open</T>
                    </span>
                    <span class="flex items-center gap-1">
                      <kbd class="rounded bg-muted px-1">esc</kbd> <T>close</T>
                    </span>
                  </span>
                  <span>
                    {list().filter(matches).length}{" "}
                    {list().filter(matches).length === 1 ? (
                      <T>Space</T>
                    ) : (
                      <T>Spaces</T>
                    )}
                  </span>
                </div>
              </Show>
            </div>
          </div>
        </Portal>
      </Show>
    </>
  )
}

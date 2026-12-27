import {
  deferSurfaceLeave,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import {
  Building2,
  Check,
  ChevronsUpDown,
  Copy,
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
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { deepData, queryData } from "@/lib/queryData"
import { createHotkey } from "@/lib/hotkeys"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { toast } from "@/lib/toast"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  activeGraphAlias,
  graphAliasMatches,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useFeature } from "@/hooks/useFeatures"
import {
  FLAG_COMPANY_CREATION_WHITELIST,
  FLAG_SPACE_TEMPLATES,
} from "@/api/features"
import { useCreateSpace } from "@/hooks/useAppStore"
import { useCompanies } from "@/hooks/useCompanies"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { serviceURL } from "@/lib/previewEnvironment"
import { useUser } from "@/hooks/useUser"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { registerableKeyboardShortcut } from "@/lib/keyboardShortcuts"
import { planTierDisplayName } from "@/lib/planTierNames"
import {
  getModalReturnFocusDefault,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"
import {
  companyGraphDepth,
  companyGraphParentPath,
  groupGraphSwitcherGraphs,
} from "@/components/graphSwitcherGraphs"

const COMPANY_TIER = 3

// A graph row in the picker, or one of the trailing create actions. The flat list
// is what arrow keys navigate, so create actions are part of it.
type PaletteItem =
  | { kind: "graph"; graph: AccessibleKnowledgeGraph }
  | { kind: "new-graph" }
  | { kind: "from-template" }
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
  if (g.isMain) return t(msg("Personal Space"))
  return g.name || g.alias
}

function graphSubtitle(
  g: AccessibleKnowledgeGraph,
  t: ReturnType<typeof useT>
): string {
  if (g.isMain) return t(msg("Your own agents, chats, and memories"))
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
  /**
   * Show only the palette, already open. The Switch workspace shortcut uses
   * this; its owner removes the component when this is called.
   */
  onPaletteClose?: () => void
}) {
  const t = useT()
  const { user: authUser } = useAuth()
  const accessible = useAccessibleKnowledgeGraphs()
  const companies = useCompanies()
  const user = useUser()
  const canSeeTemplates = useFeature(FLAG_SPACE_TEMPLATES)
  const hasCompanyCreationWhitelist = useFeature(
    FLAG_COMPANY_CREATION_WHITELIST
  )
  const createSpace = useCreateSpace()

  // Read once: a palette opened by the shortcut starts open and has no trigger.
  const paletteOnly = untrack(() => !!props.onPaletteClose)
  const [open, setOpen] = createSignal(paletteOnly)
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
  let previouslyFocused: HTMLElement | null =
    paletteOnly &&
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== document.body
      ? document.activeElement
      : null

  const [retained, setRetained] = createStore<{
    graphs: AccessibleKnowledgeGraph[]
  }>({ graphs: [] })
  let retainedUserID: string | undefined
  createEffect(
    () => ({
      uid: authUser()?.uid,
      error: accessible.error,
      data: deepData(queryData(accessible)),
    }),
    ({ uid, error, data }) => {
      const identityChanged =
        retainedUserID !== undefined && retainedUserID !== uid
      retainedUserID = uid
      if (identityChanged || !uid) {
        setRetained((draft) => {
          draft.graphs = []
        })
        return
      }
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setRetained((draft) => {
          draft.graphs = []
        })
        return
      }
      if (data !== undefined) {
        // Reconcile authoritative snapshots by alias without replacing focused rows.
        setRetained((draft) => {
          reconcile([...data.knowledgeGraphs], "alias")(draft.graphs)
        })
      }
    }
  )

  const list = createMemo<readonly AccessibleKnowledgeGraph[]>(() => {
    return retained.graphs
  })

  // Company creation requires the top paid tier, with an explicit per-user whitelist
  // for temporary free access. It remains limited to one real company.
  const hasCompanyTier = () =>
    !user.isLoading &&
    !user.isPending &&
    effectivePlanTier(queryData(user)) >= COMPANY_TIER
  const hasCompany = () =>
    !companies.isLoading &&
    !companies.isPending &&
    (queryData(companies)?.companies ?? []).some((c) => c.kind === "company")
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

  // Stable group and row keys below preserve focused DOM through fresh snapshots.
  const groups = createMemo(() =>
    groupGraphSwitcherGraphs(list().filter(matches))
  )

  // Flat, keyboard-navigable list: every visible graph, then the create actions.
  const flat = createMemo<PaletteItem[]>(() => {
    const graphItems: PaletteItem[] = groups().flatMap((grp) =>
      grp.items.map((graph) => ({ kind: "graph" as const, graph }))
    )
    const q = query().trim().toLowerCase()
    const createItems: PaletteItem[] = []
    // Hide the create actions while actively filtering to existing graphs.
    // Templates stay behind their rollout flag (the backend also 403s it).
    if (!q) {
      createItems.push({ kind: "new-graph" })
      if (canSeeTemplates()) createItems.push({ kind: "from-template" })
      createItems.push({ kind: "new-company", locked: !canCreateCompany() })
    }
    return [...graphItems, ...createItems]
  })

  // Keep activeIndex in range as the filtered list changes.
  createEffect(
    () => [flat().length, activeIndex()] as const,
    ([n, index]) => {
      if (index >= n) setActiveIndex(Math.max(0, n - 1))
    }
  )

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
    if (!alias || alias === "main") return t(msg("Personal Space"))
    return accessible.isLoading || accessible.isPending
      ? t(msg("Loading Space…"))
      : t(msg("Unavailable Space"))
  })

  const openPalette = () => {
    const focused = document.activeElement as HTMLElement | null
    previouslyFocused =
      focused &&
      focused !== document.body &&
      focused !== document.documentElement
        ? focused
        : (triggerRef ?? null)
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
    // A transient parent (a menu that closed itself on open) leaves it inert or
    // aria-hidden, which the restore helper never focuses, so fall back to the
    // page's declared default focus target.
    const preferredTarget = previouslyFocused ?? triggerRef
    queueMicrotask(() =>
      restoreFocusAfterModalClose(
        preferredTarget?.isConnected &&
          !preferredTarget.closest("[inert], [aria-hidden='true']")
          ? preferredTarget
          : getModalReturnFocusDefault()
      )
    )
    previouslyFocused = null
    props.onPaletteClose?.()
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
    if (!name || createSpace.isPending) return
    try {
      const res = await createSpace.mutate(name)
      track("graph_switcher", { action: "create_graph" })
      // A dedicated graph's canonical alias is returned in `alias` (or `appID`
      // on older payloads), matching GET /api/v5/knowledge-graphs.
      const nextAlias = res?.alias || res?.appID
      runAfterSurfaceLeave(() => {
        if (nextAlias) setActiveGraphAlias(nextAlias)
        close()
      })
    } catch {
      // useCreateSpace already toasts on error.
    }
  }

  // The template gallery lives in Settings → Spaces & sharing → Templates.
  const goFromTemplate = () => {
    track("graph_switcher", { action: "from_template" })
    requestSettings("groups")
    close()
  }

  const goNewCompany = (locked: boolean) => {
    // Companies are created and managed in the Admin console. A locked row needs
    // a plan upgrade first, so it opens Plans & usage instead.
    track("graph_switcher", { action: "new_company", locked })
    if (locked) {
      requestSettings()
      setSettingsSurfaceTab("usage")
    } else {
      window.open(serviceURL("admin"), "_blank", "noopener,noreferrer")
    }
    close()
  }

  const activateItem = (it: PaletteItem) => {
    if (it.kind === "graph") chooseGraph(it.graph)
    else if (it.kind === "new-graph") startNewGraph()
    else if (it.kind === "from-template") goFromTemplate()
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

  // Shell opens the palette from anywhere; pressing the shortcut again here
  // closes it, however it was opened.
  createHotkey(
    () => registerableKeyboardShortcut("switch-workspace"),
    (event: KeyboardEvent) => {
      event.preventDefault()
      if (!event.repeat) close()
    },
    () => ({ ignoreInputs: false, enabled: open() })
  )

  return (
    // Keep the trigger mounted through an ACL refresh. Its label already
    // distinguishes loading from an unavailable graph, and unmounting this
    // shell would reset both the open palette and the sidebar's fixed height.
    <>
      {/* No visible "Spaces" heading — the network icon + active graph name in
          the trigger make it self-evident. The aria-label below carries the
          "Spaces" semantics for screen readers, including the active graph. */}
      <Show when={!paletteOnly}>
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
      </Show>

      <Show when={open()}>
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close()
          }}
        >
          <DialogContent
            data-space-palette
            hideCloseButton
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              inputRef?.focus({ preventScroll: true })
            }}
            onCloseAutoFocus={(event) => event.preventDefault()}
            ref={panelRef}
            aria-label={t(msg("Switch Space"))}
            class="top-drawer-dialog flex w-full max-w-[560px] flex-col overflow-hidden"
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
                  <div
                    data-slot="dialog-footer"
                    class="mt-3 flex items-center gap-2"
                  >
                    <button
                      type="button"
                      class="notification-action"
                      onClick={() => {
                        setMode("list")
                        queueMicrotask(() => inputRef?.focus())
                      }}
                    >
                      <T>Cancel</T>
                    </button>
                    <button
                      type="button"
                      disabled={!newName().trim() || createSpace.isPending}
                      class="notification-action is-primary disabled:opacity-50"
                      onClick={() => void submitNewGraph()}
                    >
                      {createSpace.isPending ? (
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
                  <For each={groups()} keyed={(group) => group.key}>
                    {(grp) => (
                      <div class="px-1.5">
                        <Show when={grp().label}>
                          <div class="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
                            {grp().label}
                          </div>
                        </Show>
                        <For each={grp().items} keyed={(graph) => graph.alias}>
                          {(g) => {
                            const idx = () => flatIndexOfGraph(g().alias)
                            const isActiveRow = () => activeIndex() === idx()
                            const isCurrent = () =>
                              (g().isMain ? "main" : g().alias) ===
                              activeGraphAlias()
                            return (
                              <button
                                type="button"
                                onClick={() => chooseGraph(g())}
                                onMouseEnter={() => setActiveIndex(idx())}
                                style={{ "padding-left": graphRowPadding(g()) }}
                                class={cn(
                                  "flex w-full items-center gap-2.5 rounded-md py-2 pr-2.5 text-left",
                                  isActiveRow() ? "bg-muted" : ""
                                )}
                              >
                                <Show when={companyGraphDepth(g()) > 0}>
                                  <CornerDownRight
                                    class="h-3.5 w-3.5 shrink-0 text-muted-foreground/60"
                                    aria-hidden="true"
                                  />
                                </Show>
                                <span
                                  class={cn(
                                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px]",
                                    g().isMain
                                      ? "bg-primary/15 text-primary"
                                      : !g().canWrite
                                        ? "bg-amber-500/15 text-amber-500"
                                        : g().owned
                                          ? "bg-primary/15 text-primary"
                                          : "bg-primary/15 text-primary"
                                  )}
                                >
                                  <Show
                                    when={g().isMain}
                                    fallback={
                                      <Show
                                        when={!g().canWrite}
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
                                    {graphLabel(g(), t)}
                                  </span>
                                  <Show when={graphSubtitle(g(), t)}>
                                    <span class="block truncate text-xs text-muted-foreground">
                                      {graphSubtitle(g(), t)}
                                    </span>
                                  </Show>
                                </span>
                                <Show when={!g().canWrite && !g().isMain}>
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
                              fallback={
                                <Show
                                  when={it.kind === "from-template"}
                                  fallback={<Building2 class="h-3.5 w-3.5" />}
                                >
                                  <Copy class="h-3.5 w-3.5" />
                                </Show>
                              }
                            >
                              <Plus class="h-3.5 w-3.5" />
                            </Show>
                          </span>
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-sm text-foreground">
                              {it.kind === "new-graph" ? (
                                <T>New Space</T>
                              ) : it.kind === "from-template" ? (
                                <T>From a template</T>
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
                              ) : it.kind === "from-template" ? (
                                <T>
                                  Start with agents, docs and workflows already
                                  set up
                                </T>
                              ) : locked ? (
                                <T>
                                  Upgrade to{" "}
                                  <Var>{planTierDisplayName(COMPANY_TIER)}</Var>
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
          </DialogContent>
        </Dialog>
      </Show>
    </>
  )
}

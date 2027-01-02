import { ChevronDown, ChevronRight } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import {
  type AutomationTool,
  automationToolSection,
  NO_TOOLS,
} from "@/api/automations"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { matchesSearchWords } from "@/lib/searchWords"

// Catalogs above this size start third-party connected-app sections collapsed
// and page each open section so thousands of tools never dump a multi-megabyte
// accessibility tree into the DOM at once (DITTO-3122).
const COLLAPSE_CATALOG_THRESHOLD = 60
const TOOLS_PAGE_SIZE = 40
const DEFAULT_EXPANDED_GROUPS = new Set(["built-in", "settings"])

const TOOL_GROUP_ORDER = [
  "built-in",
  "settings",
  "google",
  "github",
  "app",
  "composio",
  "mcp",
  "other",
]
const TOOL_GROUP_LABELS: Record<string, string> = {
  "built-in": msg("Memory & web"),
  settings: msg("App settings"),
  google: msg("Google Workspace"),
  github: msg("GitHub"),
  app: msg("Connected apps"),
  composio: msg("Connected apps"),
  mcp: msg("Connected MCP servers"),
  other: msg("Other"),
}

const humanizeGroup = (group: string) =>
  group
    .replaceAll(/[-_]+/g, " ")
    .replace(/^./, (letter) => letter.toUpperCase())

const parseCsv = (v: string) =>
  v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)

/**
 * ToolAccessMatrix replaces the two separate tool checklists with one dense,
 * searchable matrix: every available tool is a row with two independent toggles
 * — "Allow" (include it in the run's catalog) and "Auto-run" (let a gated tool
 * execute unattended). It lays tools out in responsive columns to use horizontal
 * space, and (like the rest of the form) keeps the rendered list decoupled from
 * the selection so toggling a box never regenerates the list or jumps scroll.
 */
export const ToolAccessMatrix: Component<{
  catalog: AutomationTool[]
  loading?: boolean
  error?: boolean
  allowed: string
  autoApprove: string
  onAllowedChange: (v: string) => void
  onAutoApproveChange: (v: string) => void
  // When false, only the Auto-run toggle is shown (used when all tools are
  // already allowed and the user is just pre-authorizing unattended tools).
  showAllow?: boolean
  // When true, an empty allowlist is presented as "every tool checked" (the
  // default is all-on) rather than "nothing restricted / all unchecked".
  // Unchecking a tool from that state materializes the full list minus it;
  // re-checking the last one collapses back to empty (unrestricted). Automations
  // leave this off and keep the classic empty = unrestricted-but-shown-unchecked.
  allByDefault?: boolean
  // Optional toolkit/app names (e.g. ["slack"]) to surface first and keep
  // expanded by default when a large tool catalog starts collapsed.
  priorityToolkits?: readonly string[]
}> = (props) => {
  const t = useT()
  const showAllow = () => props.showAllow !== false
  const allByDefault = () => props.allByDefault === true
  const [query, setQuery] = createSignal("")
  const [groupToggles, setGroupToggles] = createSignal<Record<string, boolean>>(
    {}
  )
  const [groupLimits, setGroupLimits] = createSignal<Record<string, number>>({})

  const priorityKeys = createMemo(
    () =>
      new Set(
        (props.priorityToolkits ?? [])
          .map((value) => value.trim().toLowerCase())
          .filter(Boolean)
      )
  )

  // Auto-run only matters for tools that would otherwise park for approval
  // (destructive/outbound/config). Read + additive tools already run unattended,
  // so we don't offer a meaningless toggle for them. Unknown = assume it needs it.
  const needsApproval = (t: AutomationTool) => t.requiresApproval !== false

  const noTools = createMemo(() => parseCsv(props.allowed).includes(NO_TOOLS))
  // Names saved beside NO_TOOLS are not allowed: the run gets none of them.
  const allowedSet = createMemo(
    () => new Set(noTools() ? [] : parseCsv(props.allowed))
  )
  const autoSet = createMemo(() => new Set(parseCsv(props.autoApprove)))
  // Restricted = the user has explicitly limited the allowed set; otherwise all
  // tools are allowed (the default).
  const restricted = createMemo(() => noTools() || allowedSet().size > 0)
  const isAllowed = (name: string) => !restricted() || allowedSet().has(name)
  // A tool the run doesn't get can't run unattended either, even when its name
  // is still saved from when it was allowed.
  const autoRuns = (name: string) => autoSet().has(name) && isAllowed(name)
  const autoRunCount = createMemo(() => [...autoSet()].filter(autoRuns).length)

  // Selected-but-uncatalogued names, kept stable so the list doesn't regenerate
  // while toggling catalog tools.
  const extraTools = createMemo<AutomationTool[]>((prev = []) => {
    const known = new Set(props.catalog.map((t) => t.name))
    const names = [
      ...new Set([...parseCsv(props.allowed), ...parseCsv(props.autoApprove)]),
    ].filter((n) => n !== NO_TOOLS && !known.has(n))
    if (
      prev.length === names.length &&
      prev.every((t, i) => t.name === names[i])
    )
      return prev
    // Unknown (uncatalogued) tools: assume they need approval so their auto-run
    // toggle stays available rather than silently hidden.
    return names.map((n) => ({
      name: n,
      label: n,
      group: "other",
      requiresApproval: true,
    }))
  })

  const allTools = createMemo<AutomationTool[]>(() => [
    ...props.catalog,
    ...extraTools(),
  ])

  // Group → tools, filtered by query. Depends only on catalog/extras/query.
  const groups = createMemo(() => {
    const q = query()
    const priorities = priorityKeys()
    const byGroup = new Map<
      string,
      {
        section: ReturnType<typeof automationToolSection>
        tools: AutomationTool[]
      }
    >()
    for (const tool of allTools()) {
      // Auto-run-only mode (all tools already allowed): list just the tools that
      // can actually be pre-authorized; the rest run without asking anyway.
      if (!showAllow() && !needsApproval(tool)) continue
      // Branded MCP connectors already carry their own app section. Split
      // Composio/app tools by toolkit too so a user with dozens of connected
      // apps gets per-app sections instead of one flat multi-thousand list.
      let section = automationToolSection(tool)
      const searchText = [
        tool.label,
        tool.name,
        tool.toolkit,
        section.appName,
      ].join(" ")
      if (!matchesSearchWords(searchText, q)) continue
      const toolkit = tool.toolkit?.trim()
      if (
        toolkit &&
        !section.appName &&
        (tool.group === "composio" || tool.group === "app")
      ) {
        section = {
          key: `toolkit:${toolkit.toLowerCase()}`,
          appName: toolkit,
          rankAs: tool.group,
        }
      }
      const arr = byGroup.get(section.key)?.tools ?? []
      arr.push(tool)
      byGroup.set(section.key, { section, tools: arr })
    }
    const ordered: {
      group: string
      label: string
      isPriority: boolean
      isCore: boolean
      tools: AutomationTool[]
    }[] = []
    const rank = (group: string) => {
      const index = TOOL_GROUP_ORDER.indexOf(group)
      return index < 0 ? TOOL_GROUP_ORDER.length : index
    }
    const isPriorityGroup = (
      groupKey: string,
      section: ReturnType<typeof automationToolSection>
    ) => {
      if (priorities.size === 0) return false
      const normalizedLabel = (section.appName ?? "").trim().toLowerCase()
      const bareKey = groupKey.replace(/^(?:toolkit|connector):/, "")
      return priorities.has(bareKey) || priorities.has(normalizedLabel)
    }
    for (const [g, { section, tools }] of [...byGroup.entries()].sort(
      ([a, x], [b, y]) => {
        const aPriority = isPriorityGroup(a, x.section) ? 0 : 1
        const bPriority = isPriorityGroup(b, y.section) ? 0 : 1
        return (
          aPriority - bPriority ||
          rank(x.section.rankAs) - rank(y.section.rankAs) ||
          a.localeCompare(b)
        )
      }
    )) {
      if (tools.length)
        ordered.push({
          group: g,
          label: section.appName ?? TOOL_GROUP_LABELS[g] ?? humanizeGroup(g),
          isPriority: isPriorityGroup(g, section),
          isCore: DEFAULT_EXPANDED_GROUPS.has(g),
          tools,
        })
    }
    return ordered
  })

  const collapsible = createMemo(
    () => allTools().length > COLLAPSE_CATALOG_THRESHOLD
  )
  const isGroupExpanded = (grp: {
    group: string
    isPriority: boolean
    isCore: boolean
  }) => {
    if (!collapsible() || query().trim().length > 0) return true
    const override = groupToggles()[grp.group]
    if (override !== undefined) return override
    return grp.isPriority || grp.isCore
  }
  const toggleGroup = (groupKey: string, currentlyExpanded: boolean) => {
    setGroupToggles((prev) => ({ ...prev, [groupKey]: !currentlyExpanded }))
  }
  // Pagination applies to every large catalog, including broad filter queries,
  // while small catalogs (<= COLLAPSE_CATALOG_THRESHOLD) render every tool.
  const visibleLimitFor = (groupKey: string) =>
    collapsible() ? (groupLimits()[groupKey] ?? TOOLS_PAGE_SIZE) : Infinity
  const showMoreInGroup = (groupKey: string) => {
    setGroupLimits((prev) => ({
      ...prev,
      [groupKey]: (prev[groupKey] ?? TOOLS_PAGE_SIZE) + TOOLS_PAGE_SIZE,
    }))
  }

  const orderIndex = createMemo(() => {
    const m = new Map<string, number>()
    allTools().forEach((t, i) => m.set(t.name, i))
    return m
  })
  const emit = (set: Set<string>, onChange: (v: string) => void) => {
    const order = orderIndex()
    onChange(
      [...set]
        .sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9))
        .join(", ")
    )
  }
  const toggleAllowed = (name: string) => {
    // In all-by-default mode an empty allowlist means "every tool", so start from
    // the full catalog when unrestricted; toggling then removes/adds against it.
    const base =
      allByDefault() && !restricted()
        ? new Set(allTools().map((t) => t.name))
        : new Set(allowedSet())
    if (base.has(name)) base.delete(name)
    else base.add(name)
    // Re-selecting every tool collapses back to the empty = unrestricted default,
    // so the stored list stays clean instead of pinning the whole catalog. Not
    // from "no tools": picking the only tool listed there means that one tool.
    if (allByDefault() && !noTools() && base.size >= allTools().length) {
      props.onAllowedChange("")
      return
    }
    // An empty list would hand the run every tool, the opposite of unticking
    // the last one.
    if (base.size === 0) {
      props.onAllowedChange(NO_TOOLS)
      return
    }
    emit(base, props.onAllowedChange)
  }
  const toggleAuto = (name: string) => {
    const s = new Set(autoSet())
    if (s.has(name)) s.delete(name)
    else s.add(name)
    emit(s, props.onAutoApproveChange)
  }
  // Clicking anywhere in a tool cell toggles its primary control — "Allow" when
  // the allow column is shown, otherwise the "Auto-run" toggle.
  const togglePrimary = (name: string) =>
    showAllow() ? toggleAllowed(name) : toggleAuto(name)
  const stop = (e: Event) => e.stopPropagation()

  return (
    <div class="flex flex-col gap-2 rounded-md border border-input p-2.5">
      <Show when={showAllow()}>
        {/* The counts keep a line of their own: beside the help text, a new
            count wrapped it and moved the list under the pointer. */}
        <div class="flex flex-col gap-1 text-xs text-muted-foreground">
          <div class="flex items-center gap-x-3">
            <Show
              when={restricted()}
              fallback={
                <span class="font-medium text-foreground">
                  <T>All tools allowed</T>
                </span>
              }
            >
              <Show
                when={allowedSet().size > 0}
                fallback={
                  <span class="font-medium text-foreground">
                    <T>No tools allowed</T>
                  </span>
                }
              >
                <span>
                  <span class="font-medium text-foreground">
                    {allowedSet().size}
                  </span>{" "}
                  <T>allowed</T>
                </span>
              </Show>
            </Show>
            <Show when={autoRunCount() > 0}>
              <span class="text-amber-500">
                <T>
                  <Var>{autoRunCount()}</Var> auto-run
                </T>
              </span>
            </Show>
          </div>
          <p>
            <T>Click a tool to include it;</T>{" "}
            <span class="font-medium">
              <T>Auto-run</T>
            </span>{" "}
            <T>lets an approval-gated tool run without asking.</T>
          </p>
        </div>
      </Show>

      <Input
        placeholder={t(msg("Filter tools…"))}
        aria-label={t(msg("Filter tools"))}
        value={query()}
        onInput={(e) => setQuery(e.currentTarget.value)}
      />
      <Show when={props.error}>
        <p class="text-xs text-destructive" role="alert">
          <T>Couldn't load tools.</T>
        </p>
      </Show>
      <Show when={props.loading && !props.error}>
        <p class="text-xs text-muted-foreground" role="status">
          <T>Loading your tools…</T>
        </p>
      </Show>

      <Show when={!props.loading || groups().length > 0}>
        <div class="flex max-h-80 flex-col gap-3 overflow-y-auto">
          <For each={groups()}>
            {(grp) => {
              const expanded = () => isGroupExpanded(grp)
              const visibleTools = () =>
                grp.tools.length > visibleLimitFor(grp.group)
                  ? grp.tools.slice(0, visibleLimitFor(grp.group))
                  : grp.tools
              const remaining = () => grp.tools.length - visibleTools().length
              return (
                <div class="flex flex-col gap-1">
                  <Show
                    when={collapsible() && query().trim().length === 0}
                    fallback={
                      <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {t(grp.label)}
                      </p>
                    }
                  >
                    <button
                      type="button"
                      aria-expanded={expanded() ? "true" : "false"}
                      onClick={() => toggleGroup(grp.group, expanded())}
                      class="flex w-full items-center justify-between gap-2 rounded px-1 py-1 text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span class="flex min-w-0 items-center gap-1.5">
                        <Show
                          when={expanded()}
                          fallback={
                            <ChevronRight
                              class="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                          }
                        >
                          <ChevronDown
                            class="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        </Show>
                        <span class="truncate">{t(grp.label)}</span>
                      </span>
                      <span class="shrink-0 font-normal normal-case tabular-nums">
                        <Plural
                          n={grp.tools.length}
                          one="1 tool"
                          other="{n} tools"
                        />
                      </span>
                    </button>
                  </Show>
                  <Show when={expanded()}>
                    <div class="grid grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2">
                      <For each={visibleTools()}>
                        {(tool) => {
                          const effAllowed = () => isAllowed(tool.name)
                          return (
                            <div
                              class="flex cursor-pointer items-center justify-between gap-2 rounded px-1 py-1 hover:bg-muted/40"
                              onClick={() => togglePrimary(tool.name)}
                            >
                              <div class="flex min-w-0 flex-1 items-center gap-2">
                                <Show when={showAllow()}>
                                  <input
                                    type="checkbox"
                                    class="h-3.5 w-3.5 shrink-0 rounded border-input accent-primary"
                                    checked={
                                      allByDefault()
                                        ? effAllowed()
                                        : allowedSet().has(tool.name)
                                    }
                                    aria-label={t(msg("Allow {{tool}}"), {
                                      tool: tool.label,
                                    })}
                                    onClick={stop}
                                    onChange={() => toggleAllowed(tool.name)}
                                    title={t(msg("Allow {{tool}}"), {
                                      tool: tool.label,
                                    })}
                                  />
                                </Show>
                                <span
                                  class="min-w-0 flex-1 truncate text-sm"
                                  title={`${tool.label} — ${tool.name}`}
                                >
                                  {tool.label}
                                </span>
                              </div>
                              <Show when={needsApproval(tool)}>
                                <label
                                  class={[
                                    "flex shrink-0 items-center gap-1 text-[11px]",
                                    effAllowed()
                                      ? "cursor-pointer"
                                      : "cursor-not-allowed opacity-40",
                                  ]}
                                  onClick={stop}
                                  title={
                                    effAllowed()
                                      ? t(
                                          msg(
                                            "Run this tool automatically without asking"
                                          )
                                        )
                                      : t(
                                          msg(
                                            "Allow this tool first to auto-run it"
                                          )
                                        )
                                  }
                                >
                                  <input
                                    type="checkbox"
                                    class="h-3.5 w-3.5 rounded border-input accent-amber-500"
                                    checked={autoRuns(tool.name)}
                                    disabled={!effAllowed()}
                                    aria-label={t(msg("Auto-run {{tool}}"), {
                                      tool: tool.label,
                                    })}
                                    onChange={() => toggleAuto(tool.name)}
                                  />
                                  <T>Auto-run</T>
                                </label>
                              </Show>
                            </div>
                          )
                        }}
                      </For>
                    </div>
                    <Show when={remaining() > 0}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="h-8 self-start px-2 text-xs text-muted-foreground"
                        onClick={() => showMoreInGroup(grp.group)}
                      >
                        <T>
                          Show{" "}
                          <Var>{Math.min(remaining(), TOOLS_PAGE_SIZE)}</Var>{" "}
                          more (<Var>{remaining()}</Var> remaining)
                        </T>
                      </Button>
                    </Show>
                  </Show>
                </div>
              )
            }}
          </For>
          <Show when={!props.loading && !props.error && groups().length === 0}>
            <p class="text-xs text-muted-foreground">
              <T>No tools match your filter.</T>
            </p>
          </Show>
        </div>
      </Show>
    </div>
  )
}

export default ToolAccessMatrix

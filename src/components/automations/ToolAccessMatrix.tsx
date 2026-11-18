import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { type AutomationTool, automationToolSection } from "@/api/automations"
import { Input } from "@/components/ui/input"
import { msg, T, useT, Var } from "@/i18n"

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
}> = (props) => {
  const t = useT()
  const showAllow = () => props.showAllow !== false
  const allByDefault = () => props.allByDefault === true
  const [query, setQuery] = createSignal("")

  // Auto-run only matters for tools that would otherwise park for approval
  // (destructive/outbound/config). Read + additive tools already run unattended,
  // so we don't offer a meaningless toggle for them. Unknown = assume it needs it.
  const needsApproval = (t: AutomationTool) => t.requiresApproval !== false

  const allowedSet = createMemo(() => new Set(parseCsv(props.allowed)))
  const autoSet = createMemo(() => new Set(parseCsv(props.autoApprove)))
  // Restricted = the user has explicitly limited the allowed set; otherwise all
  // tools are allowed (the default).
  const restricted = createMemo(() => allowedSet().size > 0)

  // Selected-but-uncatalogued names, kept stable so the list doesn't regenerate
  // while toggling catalog tools.
  const extraTools = createMemo<AutomationTool[]>((prev = []) => {
    const known = new Set(props.catalog.map((t) => t.name))
    const names = [
      ...new Set([...parseCsv(props.allowed), ...parseCsv(props.autoApprove)]),
    ].filter((n) => !known.has(n))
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
    const q = query().trim().toLowerCase()
    const byGroup = new Map<
      string,
      {
        section: ReturnType<typeof automationToolSection>
        tools: AutomationTool[]
      }
    >()
    for (const t of allTools()) {
      // Auto-run-only mode (all tools already allowed): list just the tools that
      // can actually be pre-authorized; the rest run without asking anyway.
      if (!showAllow() && !needsApproval(t)) continue
      if (
        q &&
        !t.label.toLowerCase().includes(q) &&
        !t.name.toLowerCase().includes(q)
      )
        continue
      // A branded connector's tools are their own app section.
      const section = automationToolSection(t)
      const arr = byGroup.get(section.key)?.tools ?? []
      arr.push(t)
      byGroup.set(section.key, { section, tools: arr })
    }
    const ordered: { group: string; label: string; tools: AutomationTool[] }[] =
      []
    const rank = (group: string) => {
      const index = TOOL_GROUP_ORDER.indexOf(group)
      return index < 0 ? TOOL_GROUP_ORDER.length : index
    }
    for (const [g, { section, tools }] of [...byGroup.entries()].sort(
      ([a, x], [b, y]) =>
        rank(x.section.rankAs) - rank(y.section.rankAs) || a.localeCompare(b)
    )) {
      if (tools.length)
        ordered.push({
          group: g,
          label: section.appName ?? TOOL_GROUP_LABELS[g] ?? humanizeGroup(g),
          tools,
        })
    }
    return ordered
  })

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
    // so the stored list stays clean instead of pinning the whole catalog.
    if (allByDefault() && base.size >= allTools().length) {
      props.onAllowedChange("")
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
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <Show
            when={allByDefault() && !restricted()}
            fallback={
              <span>
                <span class="font-medium text-foreground">
                  {allowedSet().size}
                </span>{" "}
                <T>allowed</T>
              </span>
            }
          >
            <span class="font-medium text-foreground">
              <T>All tools allowed</T>
            </span>
          </Show>
          <Show when={autoSet().size > 0}>
            <span class="text-amber-500">
              <T>
                <Var>{autoSet().size}</Var> auto-run
              </T>
            </span>
          </Show>
          <span>
            <T>Click a tool to include it;</T>{" "}
            <span class="font-medium">
              <T>Auto-run</T>
            </span>{" "}
            <T>lets an approval-gated tool run without asking.</T>
          </span>
        </div>
      </Show>

      <Input
        placeholder={t(msg("Filter tools…"))}
        aria-label={t(msg("Filter tools"))}
        value={query()}
        onInput={(e) => setQuery(e.currentTarget.value)}
      />
      <Show when={props.error}>
        <p class="text-xs text-destructive">
          <T>Couldn't load tools.</T>
        </p>
      </Show>
      <Show when={props.loading && !props.error}>
        <p class="text-xs text-muted-foreground">
          <T>Loading your tools…</T>
        </p>
      </Show>

      <div class="flex max-h-80 flex-col gap-3 overflow-y-auto">
        <For each={groups()}>
          {(grp) => (
            <div class="flex flex-col gap-1">
              <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                {t(grp.label)}
              </p>
              <div class="grid grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2">
                <For each={grp.tools}>
                  {(tool) => {
                    const effAllowed = () =>
                      !restricted() || allowedSet().has(tool.name)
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
                              "flex shrink-0 cursor-pointer items-center gap-1 text-[11px]",
                              { "opacity-40": !effAllowed() },
                            ]}
                            onClick={stop}
                            title={
                              effAllowed()
                                ? t(
                                    msg(
                                      "Run this tool automatically without asking"
                                    )
                                  )
                                : t(msg("Allow this tool first to auto-run it"))
                            }
                          >
                            <input
                              type="checkbox"
                              class="h-3.5 w-3.5 rounded border-input accent-amber-500"
                              checked={autoSet().has(tool.name)}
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
            </div>
          )}
        </For>
        <Show when={groups().length === 0}>
          <p class="text-xs text-muted-foreground">
            <T>No tools match your filter.</T>
          </p>
        </Show>
      </div>
    </div>
  )
}

export default ToolAccessMatrix

import {
  Check,
  ChevronDown,
  Clock3,
  Lock,
  Search,
  ShieldCheck,
  Wrench,
} from "lucide-solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { AgentTool, AgentToolsResponse } from "@/api/agentTools"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import {
  type BrandedConnector,
  brandedConnectorLogoURL,
} from "@/lib/brandedConnectors"
import { Switch } from "@/components/ui/switch"
import { msg, T, useT, Var } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import { matchesSearchWords } from "@/lib/searchWords"

function preventRepeatedDisclosure(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat) event.preventDefault()
}

export type AgentToolMode = "all" | "custom"

type ToolGroup = {
  id: string
  label: string
  source: AgentTool["group"]
  /** The branded connector the group's connection belongs to, if any. */
  connector?: BrandedConnector
  tools: AgentTool[]
}

/** A group or connection's mark: the partner's logo, else a generic tool. */
function SourceIcon(props: { connector?: BrandedConnector }) {
  return (
    <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <Show when={props.connector} fallback={<Wrench class="h-3.5 w-3.5" />}>
        {(connector) => (
          <ConnectorLogo
            logoKey={connector().id}
            logoUrl={brandedConnectorLogoURL(connector())}
            size={18}
            decorative
          />
        )}
      </Show>
    </span>
  )
}

type ToolCategory = { id: string; label: string; tools: AgentTool[] }
type ConnectedAppGroup = {
  id: string
  label: string
  tools: AgentTool[]
  allTools?: AgentTool[]
}

type ToolAccess = NonNullable<AgentTool["access"]>

const TOOL_ACCESS_LEVELS = ["read_only", "write", "destructive"] as const

const toolAccess = (tool: AgentTool): ToolAccess => tool.access ?? "write"

const accessLabel = (access: ToolAccess) => {
  if (access === "read_only") return "Read-only"
  if (access === "destructive") return "Destructive"
  return "Write"
}

function AccessLabel(props: { access: ToolAccess }) {
  if (props.access === "read_only") return <T>Read-only</T>
  if (props.access === "destructive") return <T>Destructive</T>
  return <T>Write</T>
}

const accessBadgeClass = (access: ToolAccess) => {
  if (access === "read_only") {
    return "border-[var(--status-positive)]/30 bg-[var(--status-positive)]/10 text-[var(--status-positive)]"
  }
  if (access === "destructive") {
    return "border-destructive/30 bg-destructive/10 text-destructive"
  }
  return "border-[var(--status-warning)]/30 bg-[var(--status-warning)]/10 text-[var(--status-warning)]"
}

const accessDotClass = (access: ToolAccess) => {
  if (access === "read_only") return "bg-[var(--status-positive)]"
  if (access === "destructive") return "bg-destructive"
  return "bg-[var(--status-warning)]"
}

const groupToolsByAccess = (tools: AgentTool[]) =>
  TOOL_ACCESS_LEVELS.map((access) => ({
    access,
    tools: tools.filter((tool) => toolAccess(tool) === access),
  })).filter((group) => group.tools.length > 0)

const DITTO_CATEGORIES = [
  { id: "browser", label: "Browser" },
  { id: "memory", label: "Memory" },
  { id: "spaces", label: "Spaces" },
  { id: "research", label: "Research" },
  { id: "images", label: "Images" },
  { id: "documents", label: "Documents" },
  { id: "workflows", label: "Workflows" },
  { id: "app_assistance", label: "App assistance" },
] as const

const dittoCategoryId = (toolName: string) => {
  if (toolName.startsWith("browser_")) return "browser"
  if (toolName.includes("memor") || toolName.includes("subject")) {
    return "memory"
  }
  if (toolName.includes("space")) {
    return "spaces"
  }
  if (
    toolName === "read_links" ||
    toolName === "search_web" ||
    toolName === "search_x" ||
    toolName === "search_instagram" ||
    toolName === "search_facebook" ||
    toolName === "search_tiktok"
  ) {
    return "research"
  }
  if (toolName.includes("image")) return "images"
  if (toolName === "artifacts" || toolName === "generate_docx") {
    return "documents"
  }
  if (
    toolName.includes("workflow") ||
    toolName.includes("agent_job") ||
    toolName === "list_schedules"
  ) {
    return "workflows"
  }
  return "app_assistance"
}

const groupLabel = (tool: AgentTool) => {
  // Built-in apps (Slack, Autopilot…) share this group; each names itself.
  if (tool.group === "ditto") return tool.connectionName || "Ditto tools"
  if (tool.group === "settings") return "App settings"
  if (tool.group === "google") return "Google Workspace"
  if (tool.group === "github") return "GitHub"
  if (tool.group === "composio" || tool.group === "app") return "Connected apps"
  if (tool.group === "mcp")
    return tool.connector?.name || tool.connectionName || "MCP connections"
  return tool.connectionName || tool.group || "Other tools"
}

const isConnectedAppSource = (source: AgentTool["group"]) =>
  source === "composio" || source === "app"

// Native partner tool names are reserved by the backend. Saved allowlists
// contain names only, so only these exact identifiers can be redacted here.
const partnerToolNames = new Set([
  "get_partner_guide",
  "get_partner_pipeline",
  "get_partner_flow",
  "get_partner_template",
  "get_partner_brand_assets",
  "register_partner_lead",
  "get_partner_deal",
  "list_partner_deals",
  "update_partner_deal",
  "add_partner_deal_update",
  "get_partner_deal_activity",
  "get_partner_crm_dashboard",
  "create_partner_deal_blocker",
  "update_partner_deal_blocker",
  "resolve_partner_deal_blocker",
  "set_partner_deal_commercials",
  "record_partner_deal_payment",
  "set_partner_crm_manager",
])

export function AgentToolPicker(props: {
  showHeading?: boolean
  catalog?: AgentToolsResponse
  loading: boolean
  error: boolean
  mode: AgentToolMode
  selected: string[] | undefined
  onModeChange: (mode: AgentToolMode) => void
  onSelectedChange: (selected: string[]) => void
  requestingConnectionId?: string
  onRequestConnection?: (connectionId: string) => void
}) {
  const t = useT()
  const [expandedGroup, setExpandedGroup] = createSignal<string | null>(null)
  const [expandedCategory, setExpandedCategory] = createSignal<string | null>(
    null
  )
  const [expandedApp, setExpandedApp] = createSignal<string | null>(null)
  const [query, setQuery] = createSignal("")
  /** Apps opened or closed by hand during the current search. */
  const [flippedApps, setFlippedApps] = createSignal<ReadonlySet<string>>(
    new Set<string>()
  )
  const selectedSet = createMemo(() => new Set(props.selected))
  const available = createMemo(
    () => props.catalog?.tools.filter((tool) => tool.available) ?? []
  )
  // Keep the source groups mounted when a toggle changes only the selection.
  const missingNames = createMemo(
    () => {
      const known = new Set(props.catalog?.tools.map((tool) => tool.name))
      return (props.selected ?? []).filter((name) => !known.has(name))
    },
    {
      equals: (a, b) =>
        a.length === b.length && a.every((name, i) => name === b[i]),
    }
  )
  const listedTools = createMemo<AgentTool[]>(() => {
    const catalog = props.catalog?.tools ?? []
    const unavailableNames = missingNames()
    const redactedCount = unavailableNames.filter((name) =>
      partnerToolNames.has(name)
    ).length
    let redactedIndex = 0
    const unavailable = unavailableNames.map((name) => ({
      name,
      // Saved selections may outlive partner admission or belong to a
      // shared agent. Keep them removable without disclosing partner tools.
      label: partnerToolNames.has(name)
        ? `${t(msg("Unavailable"))}${redactedCount > 1 ? ` (${++redactedIndex})` : ""}`
        : name.replaceAll("_", " "),
      description: "This tool is not currently connected.",
      group: "mcp",
      connectionId: "unavailable",
      connectionName: "Unavailable",
      personalConnection: true,
      // Keep saved-but-uncatalogued tools removable from the allowlist.
      available: true,
      blockedReason: "",
    }))
    return [...catalog, ...unavailable]
  })

  const groups = createMemo<ToolGroup[]>(() => {
    const grouped = new Map<string, ToolGroup>()
    for (const tool of listedTools()) {
      const label = groupLabel(tool)
      const connectedApp = isConnectedAppSource(tool.group)
      const id = connectedApp
        ? "composio:connected-apps"
        : `${tool.group}:${tool.connectionId || label}`
      const group = grouped.get(id) ?? {
        id,
        label,
        source: tool.group,
        connector: connectedApp ? undefined : tool.connector,
        tools: [],
      }
      group.tools.push(tool)
      grouped.set(id, group)
    }
    return [...grouped.values()]
  })

  const categoriesFor = (group: ToolGroup): ToolCategory[] => {
    if (group.source !== "ditto") return []
    return DITTO_CATEGORIES.map((category) => ({
      ...category,
      tools: group.tools.filter(
        (tool) => dittoCategoryId(tool.name) === category.id
      ),
    })).filter((category) => category.tools.length > 0)
  }

  const connectedAppsFor = (group: ToolGroup): ConnectedAppGroup[] => {
    if (!isConnectedAppSource(group.source)) return []
    const apps = new Map<string, ConnectedAppGroup>()
    for (const tool of group.tools) {
      const id = tool.connectionId || tool.connectionName || "connected-app"
      const app = apps.get(id) ?? {
        id,
        label: tool.connectionName || "Connected app",
        tools: [],
      }
      app.tools.push(tool)
      apps.set(id, app)
    }
    return [...apps.values()].sort((left, right) =>
      left.label.localeCompare(right.label)
    )
  }

  const setMode = (mode: AgentToolMode) => {
    // All tools leaves the editor's limited selection intact for switching back.
    if (
      mode === "custom" &&
      props.mode === "all" &&
      props.selected === undefined &&
      available().length > 0
    ) {
      props.onSelectedChange(available().map((tool) => tool.name))
    }
    if (mode === "all") {
      setExpandedGroup(null)
      setExpandedCategory(null)
      setExpandedApp(null)
      search("")
    }
    props.onModeChange(mode)
  }

  let allTools: HTMLButtonElement | undefined
  let limitedTools: HTMLButtonElement | undefined
  const onModeKeyDown = (event: KeyboardEvent) => {
    if (isComposingKey(event)) return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    let next: AgentToolMode
    switch (event.key) {
      case "Home":
        next = "all"
        break
      case "End":
        next = "custom"
        break
      case "ArrowLeft":
      case "ArrowRight":
      case "ArrowUp":
      case "ArrowDown":
        // With two choices, both directions wrap to the other radio.
        next = event.target === allTools ? "custom" : "all"
        break
      default:
        return
    }
    event.preventDefault()
    if (next !== props.mode) setMode(next)
    const target = next === "all" ? allTools : limitedTools
    target?.focus()
  }

  // A user can choose Limited access before the catalog resolves. Seed it once
  // the tools arrive so the initial state still means "everything is on".
  let catalogEffectInitialized = false
  createEffect(
    () => props.catalog,
    (catalog, prev) => {
      if (!catalogEffectInitialized) {
        catalogEffectInitialized = true
        return
      }
      if (!catalog || prev) return
      if (
        props.mode === "custom" &&
        props.selected === undefined &&
        available().length > 0
      ) {
        props.onSelectedChange(available().map((tool) => tool.name))
      }
    }
  )

  const toggle = (name: string) => {
    const next = new Set(selectedSet())
    if (next.has(name)) next.delete(name)
    else next.add(name)
    props.onSelectedChange([...next])
  }

  const setGroupEnabled = (tools: AgentTool[], enabled: boolean) => {
    const next = new Set(selectedSet())
    for (const tool of tools) {
      if (enabled && tool.available) next.add(tool.name)
      if (!enabled && (tool.available || next.has(tool.name))) {
        next.delete(tool.name)
      }
    }
    props.onSelectedChange([...next])
  }

  const setConnectedAppAccessEnabled = (
    group: ToolGroup,
    access: ToolAccess,
    enabled: boolean
  ) => {
    const accessTools = group.tools.filter(
      (tool) => toolAccess(tool) === access
    )
    if (!enabled) {
      setGroupEnabled(accessTools, false)
      return
    }

    const next = new Set(selectedSet())
    for (const app of connectedAppsFor(group)) {
      const appEnabled = app.tools.some((tool) => next.has(tool.name))
      if (!appEnabled) continue

      for (const tool of app.tools) {
        if (tool.available && toolAccess(tool) === access) {
          next.add(tool.name)
        }
      }
    }
    props.onSelectedChange([...next])
  }

  const openGroup = (id: string) => {
    setExpandedGroup((current) => (current === id ? null : id))
    setExpandedCategory(null)
    setExpandedApp(null)
    search("")
  }

  const openCategory = (id: string) => {
    setExpandedCategory((current) => (current === id ? null : id))
  }

  const openApp = (id: string) => {
    if (searching()) {
      setFlippedApps((current) => {
        const next = new Set(current)
        if (!next.delete(id)) next.add(id)
        return next
      })
      return
    }
    setExpandedApp((current) => (current === id ? null : id))
  }

  const search = (text: string) => {
    setQuery(text)
    setFlippedApps(new Set<string>())
  }

  const searching = () => query().trim() !== ""

  /** What a search reads in a tool. An app's own name counts for its actions. */
  const toolText = (tool: AgentTool, appLabel = "") =>
    [appLabel, tool.label, tool.name, tool.description].join(" ")

  const filteredTools = (group: ToolGroup) =>
    searching()
      ? group.tools.filter((tool) =>
          matchesSearchWords(toolText(tool), query())
        )
      : group.tools

  const filteredConnectedApps = (group: ToolGroup) => {
    if (!searching()) return connectedAppsFor(group)
    return connectedAppsFor(group)
      .map((app) => ({
        ...app,
        allTools: app.tools,
        tools: app.tools.filter((tool) =>
          matchesSearchWords(toolText(tool, app.label), query())
        ),
      }))
      .filter((app) => app.tools.length > 0)
  }

  /** The tools Select all and Clear act on: while searching, only matches. */
  const listedFor = (group: ToolGroup) =>
    isConnectedAppSource(group.source)
      ? filteredConnectedApps(group).flatMap((app) => app.tools)
      : filteredTools(group)

  // A search opens the apps whose actions it found. An app found by its name
  // alone stays closed: every one of its actions would be listed.
  const appOpen = (app: ConnectedAppGroup) =>
    searching()
      ? !matchesSearchWords(app.label, query()) !== flippedApps().has(app.id)
      : expandedApp() === app.id

  return (
    <section
      class="space-y-4"
      aria-labelledby={
        props.showHeading === false ? undefined : "agent-tools-heading"
      }
      aria-label={props.showHeading === false ? t(msg("Tools")) : undefined}
    >
      <Show when={props.showHeading !== false}>
        <div>
          <h3 id="agent-tools-heading" class="text-base font-semibold">
            <T>Tools</T>
          </h3>
          <p class="mt-1 text-sm text-muted-foreground">
            <T>Control what this agent can access.</T>
          </p>
        </div>
      </Show>

      <div
        class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))] gap-1 rounded-2xl border border-border bg-muted/30 p-1"
        role="radiogroup"
        aria-label={t(msg("Tool access"))}
        onKeyDown={onModeKeyDown}
      >
        <button
          type="button"
          role="radio"
          ref={allTools}
          tabindex={props.mode === "all" ? 0 : -1}
          aria-checked={props.mode === "all" ? "true" : "false"}
          onClick={() => setMode("all")}
          class={`flex min-h-16 items-center justify-between gap-2 rounded-xl px-3 py-3 text-left transition-colors ${
            props.mode === "all"
              ? "bg-accent text-accent-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <span class="min-w-0 [overflow-wrap:anywhere]">
            <span class="block text-sm font-semibold">
              <T>All tools</T>
            </span>
            <span class="mt-1 block text-xs leading-5">
              <T>Current and future connections</T>
            </span>
          </span>
          <Show when={props.mode === "all"}>
            <Check class="h-4 w-4 shrink-0 text-primary" />
          </Show>
        </button>
        <button
          type="button"
          role="radio"
          ref={limitedTools}
          tabindex={props.mode === "custom" ? 0 : -1}
          aria-checked={props.mode === "custom" ? "true" : "false"}
          onClick={() => setMode("custom")}
          class={`flex min-h-16 items-center justify-between gap-2 rounded-xl px-3 py-3 text-left transition-colors ${
            props.mode === "custom"
              ? "bg-accent text-accent-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <span class="min-w-0 [overflow-wrap:anywhere]">
            <span class="block text-sm font-semibold">
              <T>Limited access</T>
            </span>
            <span class="mt-1 block text-xs leading-5">
              <T>Choose by source</T>
            </span>
          </span>
          <Show when={props.mode === "custom"}>
            <Check class="h-4 w-4 shrink-0 text-primary" />
          </Show>
        </button>
      </div>

      <Show when={props.catalog?.workspaceKind === "company"}>
        <p class="flex items-start gap-1.5 rounded-md bg-muted/40 px-2.5 py-2 text-xs leading-4 text-muted-foreground">
          <Show
            when={props.catalog?.companyRole === "owner"}
            fallback={<Lock class="mt-0.5 h-3.5 w-3.5 shrink-0" />}
          >
            <ShieldCheck class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          </Show>
          <span>
            <Show
              when={props.catalog?.companyRole === "owner"}
              fallback={
                <Show
                  when={props.catalog?.companyRole}
                  fallback={
                    <T>
                      Personal connections stay off until a company admin allows
                      them.
                    </T>
                  }
                >
                  <T>
                    Your approved MCP connections are available here. Request
                    access below for another connection.
                  </T>
                </Show>
              }
            >
              <T>
                As the company owner, your MCP connections are available by
                default. Limited access still controls this agent.
              </T>
            </Show>
          </span>
        </p>
      </Show>

      <Show
        when={
          props.catalog?.workspaceKind === "company" &&
          Boolean(props.catalog.companyRole) &&
          props.catalog.companyRole !== "owner" &&
          props.catalog.connections.some(
            (connection) => connection.accessStatus !== "available"
          )
        }
      >
        <div class="overflow-hidden rounded-lg border border-border">
          <For
            each={props.catalog?.connections.filter(
              (connection) => connection.accessStatus !== "available"
            )}
          >
            {(connection) => (
              <div class="flex min-h-14 items-center gap-3 border-b border-border px-3 py-2.5 last:border-b-0">
                <SourceIcon connector={connection.connector} />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-xs font-medium text-foreground">
                    {connection.connector?.name ?? connection.name}
                  </span>
                  <span class="block truncate text-[11px] text-muted-foreground">
                    <Show
                      when={connection.accessStatus === "pending"}
                      fallback={
                        connection.accessStatus === "denied" ? (
                          <T>Access was not approved</T>
                        ) : (
                          <T>Company approval required</T>
                        )
                      }
                    >
                      <T>Waiting for an owner or admin</T>
                    </Show>
                  </span>
                </span>
                <Show
                  when={connection.accessStatus !== "pending"}
                  fallback={
                    <span class="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                      <Clock3 class="h-3.5 w-3.5" />
                      <T>Pending</T>
                    </span>
                  }
                >
                  <button
                    type="button"
                    aria-label={`${connection.accessStatus === "denied" ? "Request access again" : "Request access"} for ${connection.connector?.name ?? connection.name}`}
                    disabled={Boolean(props.requestingConnectionId)}
                    onClick={() => props.onRequestConnection?.(connection.id)}
                    class="shrink-0 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Show
                      when={props.requestingConnectionId !== connection.id}
                      fallback={<T>Requesting…</T>}
                    >
                      <Show
                        when={connection.accessStatus === "denied"}
                        fallback={<T>Request access</T>}
                      >
                        <T>Request again</T>
                      </Show>
                    </Show>
                  </button>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show when={props.mode === "custom"}>
        <div class="space-y-2">
          <div class="flex items-end justify-between gap-3 px-0.5">
            <div>
              <p class="text-xs font-medium">
                <T>Tool sources</T>
              </p>
              <p class="text-[11px] text-muted-foreground">
                <T>Switch off a source, or open it for finer control.</T>
              </p>
            </div>
            <Show when={props.catalog}>
              <span class="shrink-0 text-[11px] text-muted-foreground">
                <Var>{props.selected?.length ?? 0}</Var> <T>of</T>{" "}
                <Var>{listedTools().length}</Var> <T>tools</T>
              </span>
            </Show>
          </div>

          <div class="overflow-hidden rounded-lg border border-border">
            <Show
              when={!props.loading}
              fallback={
                <p class="px-3 py-4 text-xs text-muted-foreground">
                  <T>Loading tools…</T>
                </p>
              }
            >
              <Show
                when={!props.error}
                fallback={
                  <p class="px-3 py-4 text-xs text-destructive">
                    <T>Tools could not be loaded. Try again.</T>
                  </p>
                }
              >
                <Show
                  when={props.catalog}
                  fallback={
                    <p class="px-3 py-4 text-xs text-muted-foreground">
                      <T>Tools are not available in this space.</T>
                    </p>
                  }
                >
                  <For each={groups()}>
                    {(group) => {
                      const selectedCount = () =>
                        group.tools.filter((tool) =>
                          selectedSet().has(tool.name)
                        ).length
                      const selectableCount = () =>
                        group.tools.filter((tool) => tool.available).length
                      const isEnabled = () => selectedCount() > 0
                      const isBlocked = () => selectableCount() === 0
                      const blockedReason = () =>
                        group.tools.find((tool) => tool.blockedReason)
                          ?.blockedReason
                      const listedSelectable = () =>
                        listedFor(group).filter((tool) => tool.available)
                      const allSelected = () =>
                        listedSelectable().length > 0 &&
                        listedSelectable().every((tool) =>
                          selectedSet().has(tool.name)
                        )
                      const categories = () => categoriesFor(group)

                      return (
                        <div class="border-b border-border last:border-b-0">
                          <div class="flex min-h-14 items-center gap-2 px-3">
                            <button
                              type="button"
                              onKeyDown={preventRepeatedDisclosure}
                              aria-expanded={
                                expandedGroup() === group.id ? "true" : "false"
                              }
                              onClick={() => openGroup(group.id)}
                              class="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 text-left"
                            >
                              <SourceIcon connector={group.connector} />
                              <span class="min-w-0 flex-1">
                                <span class="block truncate text-xs font-medium text-foreground">
                                  {group.label}
                                </span>
                                <span class="block truncate text-[11px] text-muted-foreground">
                                  <Show
                                    when={!blockedReason()}
                                    fallback={blockedReason()}
                                  >
                                    <Show
                                      when={selectedCount() > 0}
                                      fallback={<T>Off</T>}
                                    >
                                      <Var>{selectedCount()}</Var> <T>of</T>{" "}
                                      <Var>{group.tools.length}</Var>{" "}
                                      <T>enabled</T>
                                    </Show>
                                  </Show>
                                </span>
                              </span>
                              <ChevronDown
                                class={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${
                                  expandedGroup() === group.id
                                    ? "rotate-180"
                                    : ""
                                }`}
                              />
                            </button>
                            <Switch
                              checked={isEnabled()}
                              disabled={isBlocked()}
                              onChange={(enabled) =>
                                setGroupEnabled(group.tools, enabled)
                              }
                              aria-label={group.label}
                            />
                          </div>

                          <Show when={expandedGroup() === group.id}>
                            <div class="space-y-2.5 border-t border-border bg-muted/20 px-3 py-3">
                              <div class="flex items-center justify-between gap-2">
                                <span class="text-[11px] text-muted-foreground">
                                  <Show
                                    when={group.source === "ditto"}
                                    fallback={<T>Individual tools</T>}
                                  >
                                    <T>Capabilities</T>
                                  </Show>
                                </span>
                                <button
                                  type="button"
                                  disabled={listedSelectable().length === 0}
                                  onClick={() =>
                                    setGroupEnabled(
                                      listedFor(group),
                                      !allSelected()
                                    )
                                  }
                                  class="text-[11px] font-medium text-primary underline hover:decoration-2 disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
                                >
                                  <Show
                                    when={!searching()}
                                    fallback={t(
                                      allSelected()
                                        ? msg("Clear matching ({{count}})")
                                        : msg("Select matching ({{count}})"),
                                      { count: listedSelectable().length }
                                    )}
                                  >
                                    <Show
                                      when={allSelected()}
                                      fallback={<T>Select all</T>}
                                    >
                                      <T>Clear</T>
                                    </Show>
                                  </Show>
                                </button>
                              </div>

                              <Show when={group.tools.length > 6}>
                                <div class="relative">
                                  <Search class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                                  <input
                                    value={query()}
                                    onInput={(event) =>
                                      search(event.currentTarget.value)
                                    }
                                    onKeyDown={(event) => {
                                      // Filtering must not submit the agent editor.
                                      if (
                                        event.key === "Enter" &&
                                        !event.isComposing
                                      )
                                        event.preventDefault()
                                    }}
                                    placeholder={t(
                                      isConnectedAppSource(group.source)
                                        ? msg("Find an app or action…")
                                        : msg("Find a tool…")
                                    )}
                                    aria-label={t(
                                      isConnectedAppSource(group.source)
                                        ? msg("Find an app or action")
                                        : msg("Find a tool")
                                    )}
                                    class="h-8 w-full rounded-md border border-border bg-background pl-8 pr-3 text-xs outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-ring"
                                  />
                                </div>
                              </Show>

                              {/* These act on every action, not on matches. */}
                              <Show
                                when={
                                  isConnectedAppSource(group.source) &&
                                  !searching()
                                }
                              >
                                <AccessLevelControls
                                  tools={group.tools}
                                  selected={selectedSet()}
                                  onSetEnabled={(access, enabled) =>
                                    setConnectedAppAccessEnabled(
                                      group,
                                      access,
                                      enabled
                                    )
                                  }
                                />
                              </Show>

                              <Show
                                when={group.source === "ditto" && !searching()}
                                fallback={
                                  <Show
                                    when={isConnectedAppSource(group.source)}
                                    fallback={
                                      <ToolChips
                                        tools={filteredTools(group)}
                                        selected={selectedSet()}
                                        onToggle={toggle}
                                      />
                                    }
                                  >
                                    <ConnectedAppRows
                                      apps={filteredConnectedApps(group)}
                                      selected={selectedSet()}
                                      isOpen={appOpen}
                                      onExpand={openApp}
                                      onToggle={toggle}
                                      onSetEnabled={setGroupEnabled}
                                    />
                                  </Show>
                                }
                              >
                                <div class="overflow-hidden rounded-md border border-border bg-background">
                                  <For each={categories()}>
                                    {(category) => {
                                      const selectedCategoryCount = () =>
                                        category.tools.filter((tool) =>
                                          selectedSet().has(tool.name)
                                        ).length
                                      const categoryEnabled = () =>
                                        selectedCategoryCount() > 0

                                      return (
                                        <div class="border-b border-border last:border-b-0">
                                          <div class="flex min-h-11 items-center gap-2 px-2.5">
                                            <button
                                              type="button"
                                              onKeyDown={
                                                preventRepeatedDisclosure
                                              }
                                              aria-expanded={
                                                expandedCategory() ===
                                                category.id
                                                  ? "true"
                                                  : "false"
                                              }
                                              onClick={() =>
                                                openCategory(category.id)
                                              }
                                              class="flex min-w-0 flex-1 items-center gap-2 py-2 text-left"
                                            >
                                              <span class="min-w-0 flex-1">
                                                <span class="block text-xs font-medium text-foreground">
                                                  {category.label}
                                                </span>
                                                <span class="block text-[11px] text-muted-foreground">
                                                  <Show
                                                    when={
                                                      selectedCategoryCount() >
                                                      0
                                                    }
                                                    fallback={<T>Off</T>}
                                                  >
                                                    <Var>
                                                      {selectedCategoryCount()}
                                                    </Var>{" "}
                                                    <T>of</T>{" "}
                                                    <Var>
                                                      {category.tools.length}
                                                    </Var>{" "}
                                                    <T>enabled</T>
                                                  </Show>
                                                </span>
                                              </span>
                                              <ChevronDown
                                                class={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${
                                                  expandedCategory() ===
                                                  category.id
                                                    ? "rotate-180"
                                                    : ""
                                                }`}
                                              />
                                            </button>
                                            <Switch
                                              checked={categoryEnabled()}
                                              onChange={(enabled) =>
                                                setGroupEnabled(
                                                  category.tools,
                                                  enabled
                                                )
                                              }
                                              aria-label={`${category.label} category`}
                                            />
                                          </div>

                                          <Show
                                            when={
                                              expandedCategory() === category.id
                                            }
                                          >
                                            <div class="border-t border-border bg-muted/20 px-2.5 py-2.5">
                                              <ToolChips
                                                tools={category.tools}
                                                selected={selectedSet()}
                                                onToggle={toggle}
                                              />
                                            </div>
                                          </Show>
                                        </div>
                                      )
                                    }}
                                  </For>
                                </div>
                              </Show>
                            </div>
                          </Show>
                        </div>
                      )
                    }}
                  </For>
                </Show>
              </Show>
            </Show>
          </div>
        </div>

        <Show when={!props.selected?.length && !props.loading}>
          <p class="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
            <Wrench class="h-3.5 w-3.5" />
            <T>Turn on at least one source, or use All tools.</T>
          </p>
        </Show>
      </Show>
    </section>
  )
}

function ToolChips(props: {
  tools: AgentTool[]
  selected: Set<string>
  onToggle: (name: string) => void
}) {
  return (
    <div class="flex flex-wrap gap-1.5">
      <For
        each={props.tools}
        fallback={
          <p class="py-1 text-xs text-muted-foreground">
            <T>No matching tools</T>
          </p>
        }
      >
        {(tool) => {
          const selected = () => props.selected.has(tool.name)
          const interactive = () => tool.available || selected()
          return (
            <button
              type="button"
              aria-pressed={selected() ? "true" : "false"}
              aria-label={`${selected() ? "Disable" : "Enable"} ${tool.label}`}
              disabled={!interactive()}
              onClick={() => props.onToggle(tool.name)}
              title={tool.description}
              class={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs transition-colors ${
                selected()
                  ? "border-primary/40 bg-primary/10 text-foreground"
                  : "border-border bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              } disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <Show when={selected()}>
                <Check class="h-3 w-3 shrink-0 text-primary" />
              </Show>
              <span class="truncate">{tool.label}</span>
            </button>
          )
        }}
      </For>
    </div>
  )
}

function ConnectedAppRows(props: {
  apps: ConnectedAppGroup[]
  selected: Set<string>
  isOpen: (app: ConnectedAppGroup) => boolean
  onExpand: (id: string) => void
  onToggle: (name: string) => void
  onSetEnabled: (tools: AgentTool[], enabled: boolean) => void
}) {
  return (
    <div class="overflow-hidden rounded-md border border-border bg-background">
      <For
        each={props.apps}
        fallback={
          <p class="px-3 py-3 text-xs text-muted-foreground">
            <T>No matching apps or actions</T>
          </p>
        }
      >
        {(app) => {
          const allTools = () => app.allTools ?? app.tools
          const selectedCount = () =>
            allTools().filter((tool) => props.selected.has(tool.name)).length
          const selectable = () => allTools().filter((tool) => tool.available)
          const enabled = () => selectedCount() > 0

          return (
            <div class="border-b border-border last:border-b-0">
              <div class="flex min-h-12 items-center gap-2 px-2.5">
                <button
                  type="button"
                  onKeyDown={preventRepeatedDisclosure}
                  aria-expanded={props.isOpen(app) ? "true" : "false"}
                  onClick={() => props.onExpand(app.id)}
                  class="flex min-w-0 flex-1 items-center gap-2 py-2 text-left"
                >
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-xs font-medium text-foreground">
                      {app.label}
                    </span>
                    <span class="block text-[11px] text-muted-foreground">
                      <Show when={selectedCount() > 0} fallback={<T>Off</T>}>
                        <Var>{selectedCount()}</Var> <T>of</T>{" "}
                        <Var>{allTools().length}</Var> <T>actions enabled</T>
                      </Show>
                    </span>
                  </span>
                  <ChevronDown
                    class={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${
                      props.isOpen(app) ? "rotate-180" : ""
                    }`}
                  />
                </button>
                <Switch
                  checked={enabled()}
                  disabled={selectable().length === 0}
                  onChange={(next) => props.onSetEnabled(allTools(), next)}
                  aria-label={`${app.label} actions`}
                />
              </div>

              <Show when={props.isOpen(app)}>
                <div class="border-t border-border bg-muted/20">
                  <For each={groupToolsByAccess(app.tools)}>
                    {(accessGroup) => {
                      const allAccessTools = () =>
                        allTools().filter(
                          (tool) => toolAccess(tool) === accessGroup.access
                        )
                      const selectable = () =>
                        allAccessTools().filter((tool) => tool.available)
                      const selectedCount = () =>
                        allAccessTools().filter((tool) =>
                          props.selected.has(tool.name)
                        ).length
                      const enabled = () => selectedCount() > 0

                      return (
                        <section
                          aria-label={`${accessLabel(accessGroup.access)} actions`}
                          class="border-b border-border last:border-b-0"
                        >
                          <div class="flex min-h-10 items-center gap-2 border-b border-border/70 bg-background/60 px-3 py-1.5">
                            <span
                              class={`h-2 w-2 shrink-0 rounded-full ${accessDotClass(accessGroup.access)}`}
                            />
                            <span
                              class={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${accessBadgeClass(accessGroup.access)}`}
                            >
                              <AccessLabel access={accessGroup.access} />
                            </span>
                            <span class="min-w-0 flex-1 text-[10px] text-muted-foreground">
                              {selectedCount()} <T>of</T>{" "}
                              {allAccessTools().length} <T>enabled</T>
                            </span>
                            <Switch
                              checked={enabled()}
                              disabled={selectable().length === 0}
                              onChange={(next) =>
                                props.onSetEnabled(allAccessTools(), next)
                              }
                              aria-label={`${app.label} ${accessLabel(accessGroup.access)} actions`}
                            />
                          </div>
                          <For each={accessGroup.tools}>
                            {(tool) => {
                              const selected = () =>
                                props.selected.has(tool.name)
                              const interactive = () =>
                                tool.available || selected()
                              return (
                                <button
                                  type="button"
                                  aria-pressed={selected() ? "true" : "false"}
                                  aria-label={`${selected() ? "Disable" : "Enable"} ${tool.label}`}
                                  disabled={!interactive()}
                                  onClick={() => props.onToggle(tool.name)}
                                  class="flex min-h-10 w-full items-center gap-2 border-b border-border/70 px-3 py-2 text-left last:border-b-0 hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  <span
                                    class={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                      selected()
                                        ? "border-primary bg-primary text-primary-foreground"
                                        : "border-muted-foreground bg-background"
                                    }`}
                                  >
                                    <Show when={selected()}>
                                      <Check class="h-3 w-3" />
                                    </Show>
                                  </span>
                                  <span class="min-w-0 flex-1">
                                    <span class="block truncate text-xs text-foreground">
                                      {tool.label}
                                    </span>
                                    <Show when={tool.description}>
                                      <span class="block truncate text-[11px] text-muted-foreground">
                                        {tool.description}
                                      </span>
                                    </Show>
                                  </span>
                                </button>
                              )
                            }}
                          </For>
                        </section>
                      )
                    }}
                  </For>
                </div>
              </Show>
            </div>
          )
        }}
      </For>
    </div>
  )
}

function AccessLevelControls(props: {
  tools: AgentTool[]
  selected: Set<string>
  onSetEnabled: (access: ToolAccess, enabled: boolean) => void
}) {
  return (
    <div class="space-y-1.5">
      <div class="flex items-end justify-between gap-2">
        <div>
          <p class="text-[11px] font-medium text-foreground">
            <T>Access levels</T>
          </p>
          <p class="text-[10px] text-muted-foreground">
            <T>Control every connected app action by risk.</T>
          </p>
        </div>
      </div>
      <div
        class="overflow-hidden rounded-md border border-border bg-background"
        role="group"
        aria-label="Connected app access levels"
      >
        <For each={groupToolsByAccess(props.tools)}>
          {(accessGroup) => {
            const selectable = () =>
              accessGroup.tools.filter((tool) => tool.available)
            const selectedCount = () =>
              accessGroup.tools.filter((tool) => props.selected.has(tool.name))
                .length
            const enabled = () => selectedCount() > 0

            return (
              <div class="flex min-h-11 items-center gap-2 border-b border-border px-2.5 py-2 last:border-b-0">
                <span
                  class={`h-2.5 w-2.5 shrink-0 rounded-full ${accessDotClass(accessGroup.access)}`}
                />
                <span class="min-w-0 flex-1">
                  <span
                    class={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${accessBadgeClass(accessGroup.access)}`}
                  >
                    <AccessLabel access={accessGroup.access} />
                  </span>
                  <span class="ml-2 text-[10px] text-muted-foreground">
                    {selectedCount()} <T>of</T> {accessGroup.tools.length}{" "}
                    <T>enabled</T>
                  </span>
                </span>
                <Switch
                  checked={enabled()}
                  disabled={selectable().length === 0}
                  onChange={(next) =>
                    props.onSetEnabled(accessGroup.access, next)
                  }
                  aria-label={`${accessLabel(accessGroup.access)} connected app tools`}
                />
              </div>
            )
          }}
        </For>
      </div>
    </div>
  )
}

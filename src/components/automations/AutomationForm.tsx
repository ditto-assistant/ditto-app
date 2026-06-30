import { ArrowLeft } from "lucide-solid"
import { Component, createMemo, createSignal, For, JSX, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type {
  Automation,
  AutomationTool,
  AutomationWriteSpec,
} from "@/api/automations"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  useAutomationTools,
  useCreateAutomation,
  useUpdateAutomation,
} from "@/hooks/useAutomations"
import {
  ModelPicker,
  priceLabel,
} from "@/components/model-preferences/ModelPicker"
import { useModelsSync } from "@/hooks/useModelsSync"
import { requestCodeModeDocs } from "@/hooks/useHomeScreen"
import { CodeModeValidator } from "./CodeModeValidator"
import { CronBuilder } from "./CronBuilder"

// millicents <-> dollars (100_000 millicents = $1).
const mcToDollars = (mc: number) => (mc ? mc / 100_000 : 0)
const dollarsToMc = (d: number) => Math.round((d || 0) * 100_000)

// ISO <-> <input type="datetime-local"> (local wall-clock).
const toLocalInput = (iso?: string | null): string => {
  if (!iso) return ""
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const fromLocalInput = (s: string): string | undefined =>
  s ? new Date(s).toISOString() : undefined
const csv = (s: string) =>
  s
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)

interface FormState {
  name: string
  description: string
  triggerType: "cron" | "once"
  cronExpr: string
  timezone: string
  runAt: string
  executionMode: "agentic" | "script"
  goal: string
  script: string
  model: string
  allowedTools: string
  autoApproveTools: string
  timeoutSeconds: number
  maxToolCalls: number
  maxTurns: number
  maxCostDollars: number
  budgetDollars: number
  maxRuns: number
  disableOnFailureCount: number
  startAt: string
  expiresAt: string
  concurrencyPolicy: "skip" | "allow"
}

const browserTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

// Blank defaults for create mode — a daily 9am agentic automation in the user's
// timezone, with the system default limits.
function blankState(): FormState {
  return {
    name: "",
    description: "",
    triggerType: "cron",
    cronExpr: "0 9 * * *",
    timezone: browserTimezone(),
    runAt: "",
    executionMode: "agentic",
    goal: "",
    script: "",
    model: "",
    allowedTools: "",
    autoApproveTools: "",
    timeoutSeconds: 180,
    maxToolCalls: 64,
    maxTurns: 8,
    maxCostDollars: 0,
    budgetDollars: 0,
    maxRuns: 0,
    disableOnFailureCount: 0,
    startAt: "",
    expiresAt: "",
    concurrencyPolicy: "skip",
  }
}

function initialState(a?: Automation): FormState {
  if (!a) return blankState()
  return {
    name: a.name,
    description: a.description,
    triggerType: a.triggerType,
    cronExpr: a.cronExpr,
    timezone: a.timezone,
    runAt: toLocalInput(a.runAt),
    executionMode: a.executionMode,
    goal: a.goal,
    script: a.script,
    model: a.model,
    allowedTools: a.allowedTools.join(", "),
    autoApproveTools: a.autoApproveTools.join(", "),
    timeoutSeconds: a.timeoutSeconds,
    maxToolCalls: a.maxToolCalls,
    maxTurns: a.maxTurns,
    maxCostDollars: mcToDollars(a.maxCostMillicents),
    budgetDollars: mcToDollars(a.budgetMillicents),
    maxRuns: a.maxRuns,
    disableOnFailureCount: a.disableOnFailureCount,
    startAt: toLocalInput(a.startAt),
    expiresAt: toLocalInput(a.expiresAt),
    concurrencyPolicy: a.concurrencyPolicy,
  }
}

// Quick-start templates shown in create mode.
interface Template {
  label: string
  apply: Partial<FormState>
}
const TEMPLATES: Template[] = [
  {
    label: "Daily memory digest",
    apply: {
      name: "Daily memory digest",
      description: "Summarize yesterday's memories every morning",
      cronExpr: "0 8 * * *",
      goal: "Search my memories from the past day, write a concise digest of the key themes and takeaways, and save it as a markdown artifact under digests/ named with today's date.",
    },
  },
  {
    label: "Weekly review",
    apply: {
      name: "Weekly review",
      description: "A summary of the past week every Monday",
      cronExpr: "0 9 * * 1",
      goal: "Search my memories from the past week and produce a reflective weekly review: what I worked on, recurring themes, and open threads. Save it as a memory.",
    },
  },
]

function toSpec(f: FormState): AutomationWriteSpec {
  return {
    name: f.name.trim(),
    description: f.description.trim(),
    triggerType: f.triggerType,
    cronExpr: f.triggerType === "cron" ? f.cronExpr.trim() : "",
    timezone: f.timezone.trim() || "UTC",
    runAt: f.triggerType === "once" ? fromLocalInput(f.runAt) : undefined,
    executionMode: f.executionMode,
    goal: f.executionMode === "agentic" ? f.goal : "",
    script: f.executionMode === "script" ? f.script : "",
    model: f.model.trim(),
    allowedTools: csv(f.allowedTools),
    autoApproveTools: csv(f.autoApproveTools),
    timeoutSeconds: Number(f.timeoutSeconds) || 0,
    maxToolCalls: Number(f.maxToolCalls) || 0,
    maxTurns: Number(f.maxTurns) || 0,
    maxCostMillicents: dollarsToMc(Number(f.maxCostDollars)),
    budgetMillicents: dollarsToMc(Number(f.budgetDollars)),
    maxRuns: Number(f.maxRuns) || 0,
    disableOnFailureCount: Number(f.disableOnFailureCount) || 0,
    startAt: fromLocalInput(f.startAt) ?? null,
    expiresAt: fromLocalInput(f.expiresAt) ?? null,
    concurrencyPolicy: f.concurrencyPolicy,
  }
}

const selectClass =
  "h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const optionClass = "bg-background text-foreground"

// FALLBACK_TOOLS is the built-in catalog (mirrors automationexec/tools.go) shown
// while the live /automation-tools catalog loads. The live catalog adds the
// user's settings (set_*), Google Workspace, and connected MCP server tools.
const FALLBACK_TOOLS: AutomationTool[] = [
  { name: "search_memories", label: "Search memories", group: "built-in" },
  { name: "search_subjects", label: "Search subjects", group: "built-in" },
  { name: "fetch_memories", label: "Fetch memories", group: "built-in" },
  { name: "save_memory", label: "Save memory", group: "built-in" },
  { name: "save_artifact", label: "Save artifact", group: "built-in" },
  { name: "search_web", label: "Search the web", group: "built-in" },
  { name: "read_links", label: "Read web pages", group: "built-in" },
  {
    name: "execute_agent_job",
    label: "Run a Ditto Code agent task",
    group: "built-in",
  },
]

// Display order + friendly headers for the tool groups returned by the backend.
const TOOL_GROUP_ORDER = ["built-in", "settings", "google", "mcp", "other"]
const TOOL_GROUP_LABELS: Record<string, string> = {
  "built-in": "Memory & web",
  settings: "App settings",
  google: "Google Workspace",
  mcp: "Connected MCP servers",
  other: "Other",
}

// IANA timezone list for the timezone dropdown. Falls back to a short common
// set on engines without Intl.supportedValuesOf.
function timezoneOptions(): string[] {
  try {
    const fn = (
      Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
    ).supportedValuesOf
    if (fn) return fn("timeZone")
  } catch {
    // fall through
  }
  return [
    "UTC",
    "America/New_York",
    "America/Chicago",
    "America/Denver",
    "America/Los_Angeles",
    "Europe/London",
    "Europe/Paris",
    "Asia/Tokyo",
    "Australia/Sydney",
  ]
}

const TIMEZONES = timezoneOptions()

const parseCsv = (v: string) =>
  v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)

// ToolMultiSelect renders EVERY tool the user's automations can use — built-ins
// plus their connected settings / Google / MCP tools, fetched from
// /automation-tools — as grouped checkboxes (no free-text, since users won't
// know exact tool name strings). The selection is stored as a comma-separated
// string. A search box filters long catalogs. `catalog` is hoisted to the parent
// form so both ToolMultiSelects share one fetch.
const ToolMultiSelect: Component<{
  value: string
  onChange: (v: string) => void
  catalog: AutomationTool[]
  loading?: boolean
}> = (props) => {
  const [query, setQuery] = createSignal("")

  // selected drives only the per-row `checked` state — deliberately kept SEPARATE
  // from the list structure below so toggling a checkbox never regenerates the
  // rows (which would dispose/recreate the <For> DOM and reset the list's scroll
  // to the top). It is a memo so its identity is stable until the value changes.
  const selected = createMemo(() => new Set(parseCsv(props.value)))

  // Selected names not present in the catalog (e.g. a tool from an integration
  // the user has since disconnected) so selections are never silently dropped on
  // edit. Memoized with a name-set equality so its identity stays stable while
  // catalog tools are toggled — that stability is what keeps `groups` (and the
  // rendered rows) from regenerating on every checkbox click.
  const extraTools = createMemo<AutomationTool[]>((prev) => {
    const base = props.catalog.length ? props.catalog : FALLBACK_TOOLS
    const known = new Set(base.map((t) => t.name))
    const names = parseCsv(props.value).filter((n) => !known.has(n))
    if (
      prev.length === names.length &&
      prev.every((t, i) => t.name === names[i])
    )
      return prev
    return names.map((n) => ({ name: n, label: n, group: "other" }))
  }, [] as AutomationTool[])

  // The full ordered catalog (built-ins/connected tools + stable extras). Depends
  // only on the catalog + extras, NOT on the live selection.
  const allTools = createMemo<AutomationTool[]>(() => {
    const base = props.catalog.length ? props.catalog : FALLBACK_TOOLS
    return [...base, ...extraTools()]
  })

  // Group → tools, filtered by the search query, in TOOL_GROUP_ORDER. Recomputes
  // only when the catalog, extras, or query change — never on a selection toggle.
  const groups = createMemo(() => {
    const q = query().trim().toLowerCase()
    const byGroup = new Map<string, AutomationTool[]>()
    for (const t of allTools()) {
      if (
        q &&
        !t.label.toLowerCase().includes(q) &&
        !t.name.toLowerCase().includes(q)
      )
        continue
      const g = TOOL_GROUP_LABELS[t.group] ? t.group : "other"
      const arr = byGroup.get(g) ?? []
      arr.push(t)
      byGroup.set(g, arr)
    }
    const ordered: { group: string; label: string; tools: AutomationTool[] }[] =
      []
    for (const g of TOOL_GROUP_ORDER) {
      const tools = byGroup.get(g)
      if (tools?.length)
        ordered.push({ group: g, label: TOOL_GROUP_LABELS[g], tools })
    }
    return ordered
  })

  const toggle = (name: string) => {
    const s = new Set(selected())
    if (s.has(name)) s.delete(name)
    else s.add(name)
    // Preserve catalog order for a stable, readable value string.
    const order = new Map(allTools().map((t, i) => [t.name, i]))
    props.onChange(
      [...s]
        .sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9))
        .join(", ")
    )
  }

  return (
    <div class="flex flex-col gap-2 rounded-md border border-input p-2.5">
      <Input
        placeholder="Filter tools…"
        value={query()}
        onInput={(e) => setQuery(e.currentTarget.value)}
      />
      <Show when={props.loading}>
        <p class="text-xs text-muted-foreground">Loading your tools…</p>
      </Show>
      <div class="flex max-h-72 flex-col gap-3 overflow-y-auto">
        <For each={groups()}>
          {(grp) => (
            <div class="flex flex-col gap-1.5">
              <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                {grp.label}
              </p>
              <For each={grp.tools}>
                {(t) => (
                  <label class="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      class="h-4 w-4 rounded border-input accent-primary"
                      checked={selected().has(t.name)}
                      onChange={() => toggle(t.name)}
                    />
                    <span>{t.label}</span>
                    <span class="truncate text-xs text-muted-foreground">
                      {t.name}
                    </span>
                  </label>
                )}
              </For>
            </div>
          )}
        </For>
        <Show when={groups().length === 0}>
          <p class="text-xs text-muted-foreground">
            No tools match your filter.
          </p>
        </Show>
      </div>
    </div>
  )
}

/**
 * AutomationForm creates a new automation or edits an existing one (full config
 * + controls). Create mode (no `automation` prop) offers quick-start templates
 * and POSTs; edit mode PATCHes. Natural-language creation via chat remains; this
 * is the structured alternative.
 */
export const AutomationForm: Component<{
  automation?: Automation
  onDone: () => void
}> = (props) => {
  const isEdit = () => !!props.automation
  const [f, set] = createStore<FormState>(initialState(props.automation))
  const create = useCreateAutomation()
  const update = useUpdateAutomation()
  const pending = () => create.isPending || update.isPending
  // One shared fetch of the user's full tool catalog for both ToolMultiSelects.
  const toolsQuery = useAutomationTools()
  const toolCatalog = createMemo<AutomationTool[]>(
    () => toolsQuery.data?.tools ?? []
  )
  // The exact model an agentic run uses when none is pinned — surfaced (with its
  // price) so the cost is transparent instead of hidden behind "fast model".
  const defaultModelId = createMemo(() => toolsQuery.data?.defaultModel ?? "")
  const models = useModelsSync()
  // The model that will actually run: the pinned one, else the backend default.
  const effectiveModel = createMemo(() =>
    models.allModels().find((m) => m.name === (f.model || defaultModelId()))
  )
  const defaultLabel = createMemo(() =>
    defaultModelId() ? `Default — ${defaultModelId()}` : "Default (fast model)"
  )
  // The model picker fetches the full model catalog, so keep it collapsed until
  // the user actually wants to change the model — the form renders instantly.
  const [showModelPicker, setShowModelPicker] = createSignal(false)

  // Client-side validation mirrors the backend's required-field rules so the
  // user gets immediate feedback instead of a deferred 400.
  const validationError = createMemo<string | null>(() => {
    if (!f.name.trim()) return "Name is required."
    if (f.triggerType === "cron" && !f.cronExpr.trim())
      return "A cron expression is required."
    if (f.triggerType === "once" && !f.runAt) return "A run time is required."
    if (f.executionMode === "agentic" && !f.goal.trim())
      return "A goal is required for agentic automations."
    if (f.executionMode === "script" && !f.script.trim())
      return "A script is required for script automations."
    return null
  })

  const applyTemplate = (t: Template) => {
    for (const [k, v] of Object.entries(t.apply)) {
      set(k as keyof FormState, v as never)
    }
  }

  const save = async (e: Event) => {
    e.preventDefault()
    if (validationError()) return
    try {
      if (props.automation) {
        await update.mutateAsync({ id: props.automation.id, spec: toSpec(f) })
      } else {
        await create.mutateAsync(toSpec(f))
      }
      props.onDone()
    } catch {
      // toast handled in the hook; keep the form open to fix input
    }
  }

  return (
    <form class="flex flex-col gap-4" onSubmit={save}>
      <button
        type="button"
        class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        onClick={props.onDone}
      >
        <ArrowLeft size={14} /> Cancel
      </button>

      <h3 class="text-lg font-semibold">
        {isEdit() ? "Edit automation" : "New automation"}
      </h3>

      <Show when={!isEdit()}>
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-xs text-muted-foreground">
            Start from a template:
          </span>
          <For each={TEMPLATES}>
            {(t) => (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => applyTemplate(t)}
              >
                {t.label}
              </Button>
            )}
          </For>
        </div>
      </Show>

      <Section title="Basics">
        <Field label="Name">
          <Input
            value={f.name}
            onInput={(e) => set("name", e.currentTarget.value)}
          />
        </Field>
        <Field label="Description">
          <Input
            value={f.description}
            onInput={(e) => set("description", e.currentTarget.value)}
          />
        </Field>
      </Section>

      <Section title="Schedule">
        <Field label="Trigger">
          <select
            class={selectClass}
            value={f.triggerType}
            onChange={(e) =>
              set("triggerType", e.currentTarget.value as "cron" | "once")
            }
          >
            <option class={optionClass} value="cron">
              Recurring (cron)
            </option>
            <option class={optionClass} value="once">
              Once
            </option>
          </select>
        </Field>
        <Show when={f.triggerType === "cron"}>
          <Field label="Schedule">
            <CronBuilder
              value={f.cronExpr}
              onChange={(c) => set("cronExpr", c)}
            />
          </Field>
        </Show>
        <Show when={f.triggerType === "once"}>
          <Field label="Run at">
            <Input
              type="datetime-local"
              value={f.runAt}
              onInput={(e) => set("runAt", e.currentTarget.value)}
            />
          </Field>
        </Show>
        <Field label="Timezone">
          <select
            class={selectClass}
            value={f.timezone}
            onChange={(e) => set("timezone", e.currentTarget.value)}
          >
            <Show when={!TIMEZONES.includes(f.timezone)}>
              <option class={optionClass} value={f.timezone}>
                {f.timezone}
              </option>
            </Show>
            <For each={TIMEZONES}>
              {(tz) => (
                <option class={optionClass} value={tz}>
                  {tz}
                </option>
              )}
            </For>
          </select>
        </Field>
      </Section>

      <Section title="What it does">
        <Field label="Mode">
          <select
            class={selectClass}
            value={f.executionMode}
            onChange={(e) =>
              set(
                "executionMode",
                e.currentTarget.value as "agentic" | "script"
              )
            }
          >
            <option class={optionClass} value="agentic">
              Agentic (natural-language goal)
            </option>
            <option class={optionClass} value="script">
              Script (Code Mode)
            </option>
          </select>
        </Field>

        {/* Plain-language contrast so non-technical users can choose. */}
        <div class="space-y-2 rounded-md border border-input bg-muted/30 p-3 text-xs text-muted-foreground">
          <p>
            <span class="font-semibold text-foreground">Agentic</span> — you
            describe the outcome in plain language and Ditto figures out the
            steps on each run, choosing which tools to use (memory, web, your
            connected apps). Flexible and adapts to what it finds, but it uses
            the model each run — so it costs tokens and may vary run-to-run.
          </p>
          <p class="pl-3 italic">
            e.g. “Search my memories from yesterday, summarize the key themes,
            and save a digest artifact.”
          </p>
          <p>
            <span class="font-semibold text-foreground">
              Script (Code Mode)
            </span>{" "}
            — you write a short JavaScript snippet that calls the tools directly
            via <span class="font-mono">tools.&lt;name&gt;(args)</span>. It runs
            the exact same way every time with no model/planning cost — precise,
            fast, and repeatable, but you spell out each step yourself. Calls
            are synchronous (no <span class="font-mono">await</span>) and the
            script ends with <span class="font-mono">return</span>.
          </p>
          <p class="whitespace-pre-wrap pl-3 font-mono not-italic">
            {`const m = tools.search_memories({ queries: ["yesterday"] })
tools.save_artifact({ path: "digests/today.md", content: m })
return "Saved a digest of " + m.length + " memories"`}
          </p>
          <p>
            Pick <span class="font-semibold text-foreground">Agentic</span> when
            the task needs judgment or changes over time; pick{" "}
            <span class="font-semibold text-foreground">Script</span> when the
            steps are fixed and you want them run identically each time.
          </p>
        </div>

        <Show when={f.executionMode === "agentic"}>
          <Field
            label="Goal"
            hint="What should this automation accomplish each run? Write it like an instruction to an assistant."
          >
            <Textarea
              rows={3}
              placeholder="e.g. Search my memories from the past day, summarize the key themes, and email me a 5-bullet digest."
              value={f.goal}
              onInput={(e) => set("goal", e.currentTarget.value)}
            />
          </Field>
        </Show>
        <Show when={f.executionMode === "script"}>
          <Field
            label="Script (Code Mode)"
            hint="JavaScript that calls your tools synchronously (no await) and ends with `return`. Call tools as tools.<name>(args), e.g. tools.search_web({ queries: [...] })."
          >
            <div class="flex flex-col gap-2">
              <button
                type="button"
                class="self-start text-xs font-medium text-primary underline-offset-2 hover:underline"
                onClick={() => requestCodeModeDocs()}
              >
                Open Code Mode docs &amp; tool reference ↗
              </button>
              <Textarea
                rows={7}
                class="font-mono"
                placeholder={`const found = tools.search_memories({ queries: ["this week"] })\nconst body = "# Weekly digest\\n\\n" + JSON.stringify(found)\ntools.save_artifact({ path: "digests/weekly.md", content: body })\nreturn "Saved weekly digest"`}
                value={f.script}
                onInput={(e) => set("script", e.currentTarget.value)}
              />
              <CodeModeValidator script={f.script} catalog={toolCatalog()} />
            </div>
          </Field>
        </Show>
        <Field
          label="Model"
          hint="the model that runs the agentic loop; leave as default to use the model shown"
        >
          {/* The Change/Done button stays mounted across the toggle: removing a
              focused button from the DOM makes the browser scroll the container
              to top, so we keep it and reveal the picker BELOW it instead of
              swapping it out. */}
          <div class="flex flex-col gap-2">
            <div class="flex items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
              <div class="min-w-0">
                <div class="truncate font-mono text-sm text-foreground">
                  {f.model || defaultLabel()}
                </div>
                <Show
                  when={effectiveModel()}
                  fallback={
                    <Show when={!f.model && defaultModelId()}>
                      <div class="text-xs text-muted-foreground">
                        default model
                      </div>
                    </Show>
                  }
                >
                  {(m) => (
                    <div class="text-xs text-muted-foreground">
                      {priceLabel(m())}
                    </div>
                  )}
                </Show>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowModelPicker((v) => !v)}
              >
                {showModelPicker() ? "Done" : "Change"}
              </Button>
            </div>
            <Show when={showModelPicker()}>
              <ModelPicker
                value={f.model}
                onSelect={(m) => {
                  set("model", m)
                  setShowModelPicker(false)
                }}
                toolsOnly
                defaultLabel={defaultLabel()}
              />
            </Show>
          </div>
        </Field>
      </Section>

      <Section title="Tools">
        <p class="text-xs text-muted-foreground">
          Automations have the same tools you do in chat — memory, web search,
          your Google Workspace, your connected MCP servers (GitHub, etc.), and
          Ditto Code agent tasks. Leave "Allowed tools" empty to grant all of
          them; select some to restrict.
        </p>
        <Field label="Allowed tools" hint="none selected = all available">
          <ToolMultiSelect
            value={f.allowedTools}
            onChange={(v) => set("allowedTools", v)}
            catalog={toolCatalog()}
            loading={toolsQuery.isLoading}
          />
        </Field>
        <Field
          label="Auto-approved tools"
          hint="destructive/outbound tools (delete, send, deploy, run agent task) allowed to run automatically without asking each time"
        >
          <ToolMultiSelect
            value={f.autoApproveTools}
            onChange={(v) => set("autoApproveTools", v)}
            catalog={toolCatalog()}
            loading={toolsQuery.isLoading}
          />
        </Field>
      </Section>

      <Section title="Per-run limits">
        <NumberField
          label="Timeout (s)"
          value={f.timeoutSeconds}
          onInput={(v) => set("timeoutSeconds", v)}
        />
        <NumberField
          label="Max tool calls"
          value={f.maxToolCalls}
          onInput={(v) => set("maxToolCalls", v)}
        />
        <NumberField
          label="Max turns"
          value={f.maxTurns}
          onInput={(v) => set("maxTurns", v)}
        />
      </Section>

      <Section title="Budget & lifecycle">
        <NumberField
          label="Per-run cost cap ($)"
          step="0.01"
          value={f.maxCostDollars}
          onInput={(v) => set("maxCostDollars", v)}
          hint="0 = no cap"
        />
        <NumberField
          label="Lifetime budget ($)"
          step="0.01"
          value={f.budgetDollars}
          onInput={(v) => set("budgetDollars", v)}
          hint="0 = unlimited"
        />
        <NumberField
          label="Max runs"
          value={f.maxRuns}
          onInput={(v) => set("maxRuns", v)}
          hint="0 = unlimited"
        />
        <NumberField
          label="Auto-pause after N failures"
          value={f.disableOnFailureCount}
          onInput={(v) => set("disableOnFailureCount", v)}
          hint="0 = never"
        />
        <Field label="Starts (optional)">
          <Input
            type="datetime-local"
            value={f.startAt}
            onInput={(e) => set("startAt", e.currentTarget.value)}
          />
        </Field>
        <Field label="Expires (optional)">
          <Input
            type="datetime-local"
            value={f.expiresAt}
            onInput={(e) => set("expiresAt", e.currentTarget.value)}
          />
        </Field>
        <Field label="Overlap policy">
          <select
            class={selectClass}
            value={f.concurrencyPolicy}
            onChange={(e) =>
              set(
                "concurrencyPolicy",
                e.currentTarget.value as "skip" | "allow"
              )
            }
          >
            <option class={optionClass} value="skip">
              Skip while a run is active
            </option>
            <option class={optionClass} value="allow">
              Allow overlapping runs
            </option>
          </select>
        </Field>
      </Section>

      <Show when={validationError()}>
        <p class="text-sm text-destructive">{validationError()}</p>
      </Show>

      <div class="flex gap-2">
        <Button type="submit" disabled={pending() || !!validationError()}>
          {pending()
            ? "Saving…"
            : isEdit()
              ? "Save changes"
              : "Create automation"}
        </Button>
        <Button type="button" variant="outline" onClick={props.onDone}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

const Section: Component<{ title: string; children: JSX.Element }> = (
  props
) => (
  <section class="flex flex-col gap-2">
    <h4 class="text-sm font-medium">{props.title}</h4>
    {props.children}
  </section>
)

const Field: Component<{
  label: string
  hint?: string
  children: JSX.Element
}> = (props) => (
  <div class="flex flex-col gap-1">
    <Label>{props.label}</Label>
    {props.children}
    <Show when={props.hint}>
      <span class="text-xs text-muted-foreground">{props.hint}</span>
    </Show>
  </div>
)

const NumberField: Component<{
  label: string
  value: number
  onInput: (v: number) => void
  hint?: string
  step?: string
}> = (props) => (
  <Field label={props.label} hint={props.hint}>
    <Input
      type="number"
      step={props.step}
      value={props.value}
      onInput={(e) => props.onInput(Number(e.currentTarget.value))}
    />
  </Field>
)

import { ArrowLeft } from "lucide-solid"
import { Component, createMemo, createSignal, For, JSX, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type { Automation, AutomationWriteSpec } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  useCreateAutomation,
  useUpdateAutomation,
} from "@/hooks/useAutomations"
import { ModelPicker } from "@/components/model-preferences/ModelPicker"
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
  "h-9 rounded-md border border-input bg-transparent px-3 text-sm shadow-sm"

// Built-in tools an automation can call (mirrors automationexec/tools.go). The
// user's Google Workspace tools and connected MCP servers (GitHub, etc.) are
// ALSO available at run time — add their tool names in the "Other tools" box to
// restrict to / auto-approve them.
const AUTOMATION_TOOLS: { name: string; label: string }[] = [
  { name: "search_memories", label: "Search memories" },
  { name: "search_subjects", label: "Search subjects" },
  { name: "fetch_memories", label: "Fetch memories" },
  { name: "save_memory", label: "Save memory" },
  { name: "save_artifact", label: "Save artifact" },
  { name: "search_web", label: "Search the web" },
  { name: "read_links", label: "Read web pages" },
  { name: "execute_agent_job", label: "Run a Ditto Code agent task" },
]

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

// ToolMultiSelect renders the built-in tool catalog as checkboxes plus a free
// text box for arbitrary tool names (Google Workspace / MCP server tools like
// github__create_issue), storing the union as a comma-separated string.
const ToolMultiSelect: Component<{
  value: string
  onChange: (v: string) => void
}> = (props) => {
  const builtinNames = new Set(AUTOMATION_TOOLS.map((t) => t.name))
  const checkedBuiltins = () =>
    new Set(parseCsv(props.value).filter((n) => builtinNames.has(n)))
  const [extraText, setExtraText] = createSignal(
    parseCsv(props.value)
      .filter((n) => !builtinNames.has(n))
      .join(", ")
  )

  const emit = (builtins: string[], extraStr: string) =>
    props.onChange([...builtins, ...parseCsv(extraStr)].join(", "))

  const toggle = (name: string) => {
    const s = checkedBuiltins()
    if (s.has(name)) s.delete(name)
    else s.add(name)
    emit([...s], extraText())
  }
  const onExtra = (text: string) => {
    setExtraText(text)
    emit([...checkedBuiltins()], text)
  }

  return (
    <div class="flex flex-col gap-2 rounded-md border border-input p-2.5">
      <For each={AUTOMATION_TOOLS}>
        {(t) => (
          <label class="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              class="h-4 w-4 rounded border-input accent-primary"
              checked={checkedBuiltins().has(t.name)}
              onChange={() => toggle(t.name)}
            />
            <span>{t.label}</span>
            <span class="text-xs text-muted-foreground">{t.name}</span>
          </label>
        )}
      </For>
      <Input
        placeholder="Other tools (e.g. github__create_issue, gmail__send_message)"
        value={extraText()}
        onInput={(e) => onExtra(e.currentTarget.value)}
      />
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
            <option value="cron">Recurring (cron)</option>
            <option value="once">Once</option>
          </select>
        </Field>
        <Show when={f.triggerType === "cron"}>
          <Field label="Schedule">
            <CronBuilder
              value={f.cronExpr}
              onChange={(c) => set("cronExpr", c)}
            />
          </Field>
          <details class="rounded-md border border-border px-3 py-2">
            <summary class="cursor-pointer text-sm text-muted-foreground">
              Advanced: cron expression
            </summary>
            <div class="mt-2 flex flex-col gap-1">
              <Input
                value={f.cronExpr}
                onInput={(e) => set("cronExpr", e.currentTarget.value)}
              />
              <span class="text-xs text-muted-foreground">
                Optional override — e.g. 0 9 * * * or @daily. Set the builder
                above to "Custom" to edit freely here.
              </span>
            </div>
          </details>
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
              <option value={f.timezone}>{f.timezone}</option>
            </Show>
            <For each={TIMEZONES}>
              {(tz) => <option value={tz}>{tz}</option>}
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
            <option value="agentic">Agentic (natural-language goal)</option>
            <option value="script">Script (Code Mode)</option>
          </select>
        </Field>
        <Show when={f.executionMode === "agentic"}>
          <Field label="Goal">
            <Textarea
              rows={3}
              value={f.goal}
              onInput={(e) => set("goal", e.currentTarget.value)}
            />
          </Field>
        </Show>
        <Show when={f.executionMode === "script"}>
          <Field label="Script (must end with `return`)">
            <Textarea
              rows={5}
              class="font-mono"
              value={f.script}
              onInput={(e) => set("script", e.currentTarget.value)}
            />
          </Field>
        </Show>
        <Field
          label="Model"
          hint="the model that runs the agentic loop; default is a fast, low-cost model"
        >
          <Show
            when={showModelPicker()}
            fallback={
              <div class="flex items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
                <span class="truncate font-mono text-sm text-foreground">
                  {f.model || "Default (fast model)"}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowModelPicker(true)}
                >
                  Change
                </Button>
              </div>
            }
          >
            <ModelPicker
              value={f.model}
              onSelect={(m) => {
                set("model", m)
                setShowModelPicker(false)
              }}
              toolsOnly
              defaultLabel="Default (fast model)"
            />
          </Show>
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
          />
        </Field>
        <Field
          label="Auto-approved tools"
          hint="destructive/outbound tools (delete, send, deploy, run agent task) allowed to run automatically without asking each time"
        >
          <ToolMultiSelect
            value={f.autoApproveTools}
            onChange={(v) => set("autoApproveTools", v)}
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
            <option value="skip">Skip while a run is active</option>
            <option value="allow">Allow overlapping runs</option>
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

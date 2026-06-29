import { ArrowLeft } from "lucide-solid"
import { Component, JSX, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type { Automation, AutomationWriteSpec } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useUpdateAutomation } from "@/hooks/useAutomations"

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

function initialState(a: Automation): FormState {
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

/**
 * AutomationForm edits an existing automation's full configuration and controls,
 * PATCHing on save. Used from AutomationDetail's Edit action. (Creation stays in
 * chat via the create_automation proposal card.)
 */
export const AutomationForm: Component<{
  automation: Automation
  onDone: () => void
}> = (props) => {
  const [f, set] = createStore<FormState>(initialState(props.automation))
  const update = useUpdateAutomation()

  const save = async (e: Event) => {
    e.preventDefault()
    try {
      await update.mutateAsync({ id: props.automation.id, spec: toSpec(f) })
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

      <h3 class="text-lg font-semibold">Edit automation</h3>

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
          <Field label="Cron expression" hint="e.g. 0 9 * * *  or  @daily">
            <Input
              value={f.cronExpr}
              onInput={(e) => set("cronExpr", e.currentTarget.value)}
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
        <Field label="Timezone" hint="IANA, e.g. America/New_York">
          <Input
            value={f.timezone}
            onInput={(e) => set("timezone", e.currentTarget.value)}
          />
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
        <Field label="Model" hint="blank = default">
          <Input
            value={f.model}
            onInput={(e) => set("model", e.currentTarget.value)}
          />
        </Field>
      </Section>

      <Section title="Tools">
        <Field
          label="Allowed tools"
          hint="comma-separated; blank = all available"
        >
          <Input
            value={f.allowedTools}
            onInput={(e) => set("allowedTools", e.currentTarget.value)}
          />
        </Field>
        <Field
          label="Auto-approved tools"
          hint="destructive/outbound tools allowed to run without asking"
        >
          <Input
            value={f.autoApproveTools}
            onInput={(e) => set("autoApproveTools", e.currentTarget.value)}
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

      <div class="flex gap-2">
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save changes"}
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

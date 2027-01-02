import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  Loader2,
  Sparkles,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { createStore } from "solid-js"
import { queryData } from "@/lib/queryData"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { toast } from "@/lib/toast"
import {
  type Automation,
  type AutomationTool,
  type AutomationWriteSpec,
  autoRunWithin,
  completeCodeModeScript,
  createAutomation,
  NO_TOOLS,
  synthesizeAutomation,
  synthesizeCodeModeScript,
  updateAutomation,
} from "@/api/automations"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { flexiblePlanRestricts } from "@/api/billingResources"
import {
  automationModelForSpec,
  automationModelScope,
  type SavedAutomationModelScope,
} from "./modelScope"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useFormDraft } from "@/hooks/useFormDraft"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  useAutomationTools,
  useCreateAutomation,
  useUpdateAutomation,
} from "@/hooks/useAutomations"
import { useRecipesList } from "@/hooks/useRecipes"
import {
  ModelPicker,
  priceLabel,
} from "@/components/model-preferences/ModelPicker"
import { AutoModelControl } from "@/components/model-preferences/AutoModelControl"
import { autoModelId, autoModelLabel, stepAutoLevelOf } from "@/lib/autoModel"
import { isTEEModel, isTEEModelId } from "@/lib/tee"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useModelsSync } from "@/hooks/useModelsSync"
import {
  isSimpleTemplate,
  type WorkflowTemplate,
} from "@/components/workflows/workflowTemplates"
import { useWorkflowTemplates } from "@/hooks/useWorkflowTemplates"
import { msg, Plural, T, useT } from "@/i18n"
import { preserveScrollAcross } from "@/lib/preserveScroll"
import { CodeModeDocsPanel } from "./CodeModeDocsPanel"
import { CodeModeEditor } from "./CodeModeEditor"
import { CodeModeValidator } from "./CodeModeValidator"
import { ToolAccessMatrix } from "./ToolAccessMatrix"
import { CronBuilder, missingFromSchedule } from "./CronBuilder"
import { cronError, formatCron } from "./cronFormat"
import type { JSX } from "@solidjs/web"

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
  triggerType: "cron" | "once" | "event"
  cronExpr: string
  timezone: string
  runAt: string
  executionMode: "agentic" | "script" | "recipe"
  goal: string
  script: string
  recipeId: string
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
    recipeId: "",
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

// specToState seeds create mode from a proposal's WriteSpec (the in-chat
// create_automation card), so the user can edit any field before creating.
function specToState(spec: AutomationWriteSpec): FormState {
  const b = blankState()
  return {
    ...b,
    name: spec.name ?? "",
    description: spec.description ?? "",
    triggerType: spec.triggerType ?? "cron",
    cronExpr: spec.cronExpr || b.cronExpr,
    timezone: spec.timezone || b.timezone,
    runAt: toLocalInput(spec.runAt),
    executionMode: spec.executionMode ?? "agentic",
    goal: spec.goal ?? "",
    script: spec.script ?? "",
    recipeId: spec.recipeId ?? "",
    model: spec.model ?? "",
    allowedTools: (spec.allowedTools ?? []).join(", "),
    autoApproveTools: (spec.autoApproveTools ?? []).join(", "),
    timeoutSeconds: spec.timeoutSeconds || b.timeoutSeconds,
    maxToolCalls: spec.maxToolCalls || b.maxToolCalls,
    maxTurns: spec.maxTurns || b.maxTurns,
    maxCostDollars: mcToDollars(spec.maxCostMillicents ?? 0),
    budgetDollars: mcToDollars(spec.budgetMillicents ?? 0),
    maxRuns: spec.maxRuns ?? 0,
    disableOnFailureCount: spec.disableOnFailureCount ?? 0,
    startAt: toLocalInput(spec.startAt),
    expiresAt: toLocalInput(spec.expiresAt),
    concurrencyPolicy: spec.concurrencyPolicy ?? "skip",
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
    recipeId: a.recipeId,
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

// Quick-start templates shown in create mode: the one-step templates from the
// backend catalog (the same ones the workflow gallery offers), so every
// template's tool-result shapes are maintained in one place.
interface Template {
  label: string
  apply: Partial<FormState>
}
function quickStartTemplates(offers: WorkflowTemplate[]): Template[] {
  return offers
    .filter((o) => o.ready && isSimpleTemplate(o))
    .map((o) => {
      const step = o.spec.steps[0]
      return {
        label: o.label,
        apply: {
          name: o.spec.name,
          description: o.spec.description ?? "",
          ...(o.schedule
            ? { triggerType: "cron" as const, cronExpr: o.schedule.cronExpr }
            : {}),
          executionMode: step.kind === "script" ? "script" : "agentic",
          goal: step.goal ?? "",
          script: step.script ?? "",
          allowedTools: (step.allowedTools ?? []).join(", "),
          autoApproveTools: (step.autoApproveTools ?? []).join(", "),
        },
      }
    })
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
    recipeId: f.executionMode === "recipe" ? f.recipeId : "",
    model: f.model.trim(),
    allowedTools: csv(f.allowedTools),
    autoApproveTools: autoRunWithin(
      csv(f.autoApproveTools),
      csv(f.allowedTools)
    ),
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

/**
 * AutomationForm creates a new automation or edits an existing one (full config
 * + controls). Create mode (no `automation` prop) offers quick-start templates
 * and POSTs; edit mode PATCHes. Natural-language creation via chat remains; this
 * is the structured alternative.
 */
export const AutomationForm: Component<{
  automation?: Automation
  // Seed create mode from a proposal spec (in-chat create_automation card).
  initialSpec?: AutomationWriteSpec
  onDone: () => void
  // Called after a successful create (distinct from onDone, which also fires on
  // cancel) so an embedding card can retain the persisted values.
  onCreated?: (automation: Automation) => void
  // Stable identity for an in-chat proposal. It must survive the Edit path so
  // the approval card can find this same automation after navigation/reload.
  idempotencyKey?: string
  // Fired when autosave first creates the draft row, so the surface can reflect
  // the new id into the URL and a refresh resumes this in-progress form.
  onDraftId?: (id: string) => void
  // Draft autosave defaults on. Card-embedded editing (an in-chat proposal with
  // no existing entity) sets this false so a Cancel/Dismiss doesn't strand a
  // status:'draft' row created on first edit.
  autosave?: boolean
}> = (props) => {
  const t = useT()
  // An existing live automation is an "edit" (no autosave — don't mutate a live,
  // scheduled automation mid-edit). A draft passed in is being "resumed":
  // autosave stays on and submit promotes it. A blank/proposal form is a new
  // draft. isEdit (= editingActive) gates create-time helpers + the no-autosave rule.
  const editingActive = () =>
    !!props.automation &&
    (props.automation.status === "active" ||
      props.automation.status === "completed_by_limit")
  const resuming = () =>
    !!props.automation && props.automation.status === "draft"
  const isEdit = editingActive
  const [f, set] = createStore<FormState>(
    untrack(() =>
      props.automation
        ? initialState(props.automation)
        : props.initialSpec
          ? specToState(props.initialSpec)
          : blankState()
    )
  )
  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    set((draft) => {
      draft[key] = value
    })
  }
  const create = useCreateAutomation()
  const update = useUpdateAutomation()
  const pending = () => create.isPending || update.isPending
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // Active workspace state, for stamping the workspace binding at create time.
  const graph = useActiveGraphState()
  // The workspace this automation binds to (kgId is CREATE-ONLY; "" = main):
  // - editing/resuming an existing row: its immutable, already-stored binding
  // - a chat proposal: the workspace the proposal was made in (spec.kgId)
  // - a fresh create: the active workspace
  const boundKgId = () =>
    props.automation
      ? props.automation.kgId
      : props.initialSpec?.kgId !== undefined
        ? props.initialSpec.kgId
        : graph().kgID
  // Whether that binding is authoritative. Only the fresh-create path depends
  // on the active-graph alias resolving — "" is the main-workspace sentinel, so
  // creating (or autosaving the draft row) while a non-main alias is still
  // loading would silently bind to the MAIN workspace. (See the tri-state note
  // in useActiveGraph.ts; mirrors the SendMessage send gate.)
  const accessibleGraphs = useAccessibleKnowledgeGraphs()
  const [savedCompanyScope, setSavedCompanyScope] =
    createSignal<SavedAutomationModelScope>()
  createEffect(
    () => {
      if (accessibleGraphs.isPending || accessibleGraphs.isError)
        return undefined
      const kgId = boundKgId()
      const found = queryData(accessibleGraphs)?.knowledgeGraphs.find(
        (g) => g.kgID === kgId
      )
      return {
        scope: found
          ? { kgId, companyID: found.companyID, mode: found.mode }
          : undefined,
      }
    },
    (next) => {
      if (!next) return
      setSavedCompanyScope((prev) =>
        prev?.kgId === next.scope?.kgId &&
        prev?.companyID === next.scope?.companyID &&
        prev?.mode === next.scope?.mode
          ? prev
          : next.scope
      )
    }
  )
  const modelScope = createMemo(() =>
    automationModelScope(boundKgId(), graph(), savedCompanyScope())
  )
  const modelCompanyID = () => modelScope().companyID
  const modelScopeReady = () => modelScope().ready
  const modelBilling = useResourceBilling(modelCompanyID)
  const modelPrefs = useModelPreferences()
  const teeOnly = () => modelPrefs.preferences?.teeOnly === true
  const models = useModelsSync()
  const isModelAllowedInTee = (name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return true
    const matched = models.allModels().find((m) => m.name === trimmed)
    return matched ? isTEEModel(matched) : isTEEModelId(trimmed)
  }
  const autoOnly = () =>
    !modelScopeReady() ||
    flexiblePlanRestricts(modelBilling.snapshot(), "manualModels")
  // Preserve draft intent while billing is unresolved. Writes and execution
  // independently enforce the current payer's entitlement on the server; an
  // unresolved lookup must not erase a saved model choice during autosave.
  const selectedModelName = () =>
    automationModelForSpec(
      f.model,
      modelScopeReady() && !!modelBilling.snapshot(),
      autoOnly(),
      teeOnly(),
      isModelAllowedInTee(f.model)
    )
  const removedByTeeOnly = () =>
    teeOnly() && !!f.model.trim() && selectedModelName() !== f.model
  const removesSavedModel = () =>
    !!f.model.trim() && selectedModelName() !== f.model
  const currentSpec = () => ({
    ...toSpec(f),
    model: selectedModelName().trim(),
  })
  const bindingReady = () =>
    !!props.automation || props.initialSpec?.kgId !== undefined || graph().ready
  const recipeUnavailable = () =>
    boundKgId() !== "" || (!bindingReady() && graph().alias !== "main")
  // Saved recipes, for scheduling one (execution_mode='recipe').
  const recipesList = useRecipesList({ poll: () => false })
  // Autosave is on unless a card embedding this form opts out.
  const autosaveEnabled = () => props.autosave !== false

  // Draft autosave: persist in-progress work as a status:'draft' automation so
  // it's never lost and shows up in the list to resume later.
  const draft = useFormDraft({
    create: createAutomation,
    update: updateAutomation,
    onDraftCreated: (id) => {
      // The raw create bypasses the mutation hook's cache invalidation, so
      // refresh the list to surface the new draft immediately (not on next poll).
      queryClient.invalidateQueries({ queryKey: ["automations"] })
      props.onDraftId?.(id)
    },
    onDraftLeft: () =>
      queryClient.invalidateQueries({ queryKey: ["automations"] }),
  })
  // When resuming a draft from the list, autosaves PATCH that same row and submit
  // promotes it (draft → active).
  onSettled(() => {
    if (resuming()) draft.setDraftId(props.automation!.id)
  })

  // Autosave whenever the form changes — for a new automation OR a resumed draft
  // (anything that isn't editing an already-live automation). defer skips the
  // initial run so an untouched blank form never creates an empty draft.
  // Tracks bindingReady too: kgId is create-only, so the draft row must not be
  // created until the workspace binding is known (a draft born during alias
  // resolution would be permanently bound to the main workspace); once the
  // binding resolves, the pending edit saves immediately. kgId on the follow-up
  // draft PATCHes is ignored server-side — harmless.
  createEffect(
    () => ({
      spec: currentSpec(),
      ready: bindingReady(),
      enabled: !editingActive() && autosaveEnabled(),
      kgId: boundKgId(),
      idempotencyKey: props.idempotencyKey,
    }),
    ({ spec, ready, enabled, kgId, idempotencyKey }, prev) => {
      if (!prev || !enabled || !ready) return
      if (spec.executionMode === "recipe" && kgId !== "") return
      draft.autosave({ ...spec, kgId, idempotencyKey })
    }
  )

  // Whole-automation synthesis: describe the job and its timing once; the
  // backend drafts the schedule, execution mode, and goal/script, and the form
  // seeds itself with the result for review.
  const [autoDescription, setAutoDescription] = createSignal("")
  const [autoGenerating, setAutoGenerating] = createSignal(false)
  const [autoGenNote, setAutoGenNote] = createSignal<string | null>(null)
  const generateAutomation = async () => {
    const uid = user()?.uid
    const desc = autoDescription().trim()
    if (!uid || !desc) return
    setAutoGenerating(true)
    setAutoGenNote(null)
    const res = await synthesizeAutomation(uid, desc)
    setAutoGenerating(false)
    const data = res.ok
    if (res.err || !data) {
      setAutoGenNote(
        res.err
          ? t(msg("Couldn't generate: {{error}}"), { error: String(res.err) })
          : t(msg("Couldn't generate a draft — try rephrasing."))
      )
      return
    }
    const d = data.draft
    if (d.name) setField("name", d.name)
    setField("description", d.description)
    setField("triggerType", d.triggerType)
    if (d.triggerType === "cron") {
      setField("cronExpr", d.cronExpr)
      setField("timezone", d.timezone || "UTC")
    } else {
      setField("runAt", toLocalInput(d.runAt))
    }
    setField("executionMode", d.executionMode)
    setField("goal", d.goal)
    setField("script", d.script)
    setField("allowedTools", d.allowedTools.join(", "))
    const errs = data.issues.filter((i) => i.severity === "error")
    setAutoGenNote(
      errs.length > 0
        ? errs.length === 1
          ? t(
              msg(
                "Drafted with 1 unresolved issue — review before saving: {{message}}"
              ),
              { message: errs[0].message }
            )
          : t(
              msg(
                "Drafted with {{count}} unresolved issues — review before saving: {{message}}"
              ),
              { count: errs.length, message: errs[0].message }
            )
        : d.executionMode === "script"
          ? t(
              msg(
                "Drafted a deterministic script automation (no model cost per run) — review the schedule and script below."
              )
            )
          : t(
              msg(
                "Drafted an agentic automation — review the schedule and goal below."
              )
            )
    )
  }

  // Natural-language → Code Mode synthesis. Describe the task once; the backend
  // compiles a validated deterministic script (no per-run model cost).
  const [nlDescription, setNlDescription] = createSignal("")

  // Predictive ghost-text completion for the script editor. Errors (including
  // 429 back-pressure and aborts) resolve to null — the ghost simply doesn't
  // appear. Reads reactive state lazily so the closure itself stays stable.
  const requestCompletion = async (
    prefix: string,
    suffix: string,
    signal: AbortSignal
  ): Promise<string | null> => {
    const uid = user()?.uid
    if (!uid) return null
    const context = [f.name, f.description, nlDescription()]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" — ")
    const res = await completeCodeModeScript(
      uid,
      { prefix, suffix, context: context || undefined },
      signal
    )
    return res.err ? null : res.ok.completion || null
  }
  const [synthesizing, setSynthesizing] = createSignal(false)
  const [synthNote, setSynthNote] = createSignal<string | null>(null)
  const generateScript = async () => {
    const uid = user()?.uid
    const desc = nlDescription().trim()
    if (!uid || !desc) return
    setSynthesizing(true)
    setSynthNote(null)
    const res = await synthesizeCodeModeScript(
      uid,
      desc,
      selectedModelName() || undefined
    )
    setSynthesizing(false)
    const data = res.ok
    if (res.err || !data) {
      setSynthNote(
        res.err
          ? t(msg("Couldn't generate: {{error}}"), { error: String(res.err) })
          : t(msg("Couldn't generate a script."))
      )
      return
    }
    setField("script", data.script)
    const errCount = data.issues.filter((i) => i.severity === "error").length
    setSynthNote(
      data.ok
        ? t(
            msg(
              "Generated with {{model}} — review it below; each run is then deterministic with no model cost."
            ),
            { model: data.model }
          )
        : errCount === 1
          ? t(msg("Generated a draft with 1 issue to resolve below."))
          : t(
              msg("Generated a draft with {{count}} issues to resolve below."),
              {
                count: errCount,
              }
            )
    )
  }
  // One shared fetch of the user's full tool catalog for both ToolMultiSelects.
  const toolsQuery = useAutomationTools()
  const toolCatalog = createMemo<AutomationTool[]>(() =>
    toolsQuery.isPending ? [] : (queryData(toolsQuery)?.tools ?? [])
  )
  // System guardrails from the backend (min cron interval, per-user cap, per-run
  // ceilings) so the form can show the constraints before a 400.
  const limits = createMemo(() =>
    toolsQuery.isPending ? undefined : queryData(toolsQuery)?.limits
  )
  const minIntervalText = createMemo(() => {
    const secs = limits()?.minCronIntervalSeconds ?? 60
    const mins = Math.max(1, Math.round(secs / 60))
    return mins === 1
      ? t(msg("Runs at most once per minute."))
      : t(msg("Runs at most once every {{minutes}} minutes."), {
          minutes: mins,
        })
  })
  // Live plain-language preview of the chosen recurring schedule.
  const schedulePreview = createMemo(() =>
    f.cronExpr.trim() && !missingFromSchedule(f.cronExpr)
      ? formatCron(f.cronExpr, f.timezone)
      : ""
  )
  // A run is on Auto unless a model is picked: with no model chosen, Ditto
  // picks one each run at the default Auto level.
  const autoLevel = createMemo(() => stepAutoLevelOf(selectedModelName()))
  // The picked model, for its price. Auto has no single model to price.
  const effectiveModel = createMemo(() =>
    autoLevel()
      ? undefined
      : models.allModels().find((m) => m.name === selectedModelName())
  )
  // The model picker fetches the full model catalog, so keep it collapsed until
  // the user actually wants to change the model — the form renders instantly.
  const [docsOpen, setDocsOpen] = createSignal(false)
  const [showModelPicker, setShowModelPicker] = createSignal(false)
  let modelFieldRef: HTMLDivElement | undefined
  // An empty list means every tool, so "Only specific tools" starts from none.
  const allowMode = () => (f.allowedTools ? "specific" : "all")
  const [showAutoRun, setShowAutoRun] = createSignal(false)
  // Advanced (limits + budget) is collapsed by default to cut scrolling.
  const [showAdvanced, setShowAdvanced] = createSignal(false)
  const chooseAllowMode = (mode: "all" | "specific") =>
    changeAllowed(mode === "all" ? "" : f.allowedTools || NO_TOOLS)
  // A tool that is no longer allowed loses its Auto-run, so allowing it again
  // later doesn't quietly let it run without asking.
  const changeAllowed = (allowed: string) => {
    const autoRun = autoRunWithin(csv(f.autoApproveTools), csv(allowed))
    setField("allowedTools", allowed)
    setField("autoApproveTools", autoRun.join(", "))
  }

  // Client-side validation mirrors the backend's required-field rules so the
  // user gets immediate feedback instead of a deferred 400.
  const validationError = createMemo<string | null>(() => {
    if (!f.name.trim()) return t(msg("Name is required."))
    if (f.triggerType === "cron") {
      const missing = missingFromSchedule(f.cronExpr)
      if (missing) return t(missing)
      const ce = cronError(f.cronExpr)
      if (ce) return ce
    }
    if (f.triggerType === "once" && !f.runAt)
      return t(msg("A run time is required."))
    if (f.executionMode === "agentic" && !f.goal.trim())
      return t(msg("An AI step needs a goal."))
    if (f.executionMode === "script" && !f.script.trim())
      return t(msg("A script is required for script automations."))
    if (f.executionMode === "recipe" && recipeUnavailable())
      return t(
        msg(
          "Multi-step workflows can only be scheduled from your personal Space."
        )
      )
    if (f.executionMode === "recipe" && !f.recipeId)
      return t(msg("Choose a workflow to schedule."))
    return null
  })

  const templatesQ = useWorkflowTemplates()
  const templates = createMemo(() =>
    quickStartTemplates(templatesQ.isSuccess ? templatesQ.data.templates : [])
  )
  const applyTemplate = (t: Template) => {
    set((draft) => {
      Object.assign(draft, t.apply)
    })
  }

  const save = async (e: Event) => {
    e.preventDefault()
    if (validationError()) return
    // Workspace readiness guard (create-only — edit never re-binds): don't
    // create while the active workspace is still resolving or unresolvable.
    if (!editingActive() && !bindingReady()) {
      if (graph().status === "loading") {
        toast.info(t(msg("Loading your workspace — try again in a moment.")))
      } else {
        toast.error(
          t(
            msg(
              "That workspace isn't available right now. Switch workspaces and try again."
            )
          )
        )
      }
      return
    }
    try {
      if (editingActive()) {
        // PATCH: no kgId — the binding is immutable after create.
        await update.mutate({
          id: props.automation!.id,
          spec: currentSpec(),
        })
      } else {
        let created: Automation
        // New or resuming a draft: freeze autosave and get the draft row's id,
        // then promote that exact row draft→active so the draft becomes the
        // automation (no duplicate). Falls back to create if no draft exists yet.
        const id = await draft.stop()
        if (id) {
          // Promotion PATCH: the row keeps the kgId it was created with.
          created = await update.mutate({
            id,
            spec: { ...currentSpec(), status: "active" },
          })
        } else {
          created = await create.mutate({
            ...currentSpec(),
            status: "active",
            kgId: boundKgId(),
            idempotencyKey: props.idempotencyKey,
          })
        }
        props.onCreated?.(created)
      }
      props.onDone()
    } catch {
      // toast handled in the hook; keep the form open to fix input
      draft.resume()
    }
  }

  // This form replaces the page whose Edit button opened it, so focus falls to
  // <body>. Land keyboard and screen reader users on its title instead.
  let formHeading: HTMLHeadingElement | undefined
  onSettled(() =>
    scheduleRestoreFocusIfDropped(() => formHeading, { preventScroll: true })
  )

  return (
    <form
      class="flex flex-col gap-6"
      onSubmit={save}
      // Leaving any field flushes the pending draft immediately, so autosave
      // doesn't hinge on the trailing debounce (no-op when nothing changed).
      onFocusOut={() => {
        if (!editingActive() && autosaveEnabled()) void draft.flush()
      }}
    >
      <button
        type="button"
        class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        onClick={props.onDone}
      >
        <ArrowLeft size={14} /> <T>Cancel</T>
      </button>

      <h3
        ref={(el) => {
          formHeading = el
        }}
        tabindex={-1}
        class="text-lg font-semibold focus:outline-none"
      >
        {editingActive() ? (
          <T>Edit automation</T>
        ) : resuming() ? (
          <T>Resume draft</T>
        ) : (
          <T>New automation</T>
        )}
      </h3>

      {/* Autosave notice: this is a draft that persists in the list to resume. */}
      <Show when={!editingActive() && autosaveEnabled()}>
        <p class="text-xs text-muted-foreground">
          {resuming() ? (
            <T>Resuming your saved draft.</T>
          ) : (
            <T>Your progress autosaves as a draft.</T>
          )}{" "}
          <T>You can leave anytime and pick it back up from the list.</T>
        </p>
      </Show>

      {/* Agentic authoring: describe the automation once and let the model
          draft the schedule, mode, and goal/script. Create mode only. */}
      <Show when={!isEdit() && !props.initialSpec}>
        <div class="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <div class="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <Sparkles size={14} class="text-primary" />
            <T>Generate an automation from a description</T>
          </div>
          <p class="mt-0.5 text-xs text-muted-foreground">
            <T>
              Describe what should happen and when. Ditto drafts the schedule
              and chooses a free deterministic script where it can, or an
              agentic goal where it needs to reason. Review everything below
              before creating.
            </T>
          </p>
          <div class="mt-2 flex flex-col gap-2 sm:flex-row sm:items-stretch">
            <Textarea
              rows={2}
              class="flex-1"
              placeholder={t(
                msg(
                  "e.g. Every weekday at 8am, check the web for news about my competitors and save a short briefing, but only when there's actually something new."
                )
              )}
              value={autoDescription()}
              onInput={(e) => setAutoDescription(e.currentTarget.value)}
            />
            <Button
              type="button"
              class="shrink-0 sm:self-end"
              onClick={generateAutomation}
              disabled={autoGenerating() || !autoDescription().trim()}
            >
              <Show
                when={autoGenerating()}
                fallback={
                  <>
                    <Sparkles size={14} />{" "}
                    {f.goal.trim() || f.script.trim() ? (
                      <T>Regenerate</T>
                    ) : (
                      <T>Generate</T>
                    )}
                  </>
                }
              >
                <Loader2 size={14} class="animate-spin" /> <T>Drafting…</T>
              </Show>
            </Button>
          </div>
          <Show when={autoGenNote()}>
            <p class="mt-1.5 text-[11px] text-muted-foreground">
              {autoGenNote()}
            </p>
          </Show>
        </div>
      </Show>

      <Show when={!isEdit() && !props.initialSpec && templates().length > 0}>
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-xs text-muted-foreground">
            <T>Start from a template:</T>
          </span>
          <For each={templates()}>
            {(tpl) => (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => applyTemplate(tpl)}
              >
                {t(tpl.label)}
              </Button>
            )}
          </For>
        </div>
      </Show>

      <Section title={t(msg("Basics"))}>
        <Grid>
          <Field label={t(msg("Name"))}>
            {(id) => (
              <Input
                id={id}
                value={f.name}
                onInput={(e) => setField("name", e.currentTarget.value)}
              />
            )}
          </Field>
          <Field label={t(msg("Description"))}>
            {(id) => (
              <Input
                id={id}
                value={f.description}
                onInput={(e) => setField("description", e.currentTarget.value)}
              />
            )}
          </Field>
        </Grid>
      </Section>

      <Section title={t(msg("Schedule"))}>
        <Grid>
          <Field label={t(msg("Trigger"))}>
            {(id) => (
              <select
                id={id}
                class={selectClass}
                value={f.triggerType}
                onChange={(e) =>
                  setField(
                    "triggerType",
                    e.currentTarget.value as "cron" | "once" | "event"
                  )
                }
              >
                <option class={optionClass} value="cron">
                  <T>Recurring</T>
                </option>
                <option class={optionClass} value="once">
                  <T>Once</T>
                </option>
                <option class={optionClass} value="event">
                  <T>Event / webhook</T>
                </option>
              </select>
            )}
          </Field>
          <Field label={t(msg("Timezone"))}>
            {(id) => (
              <select
                id={id}
                class={selectClass}
                value={f.timezone}
                onChange={(e) => setField("timezone", e.currentTarget.value)}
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
            )}
          </Field>
        </Grid>
        <Show when={f.triggerType === "cron"}>
          <Field label={t(msg("When"))}>
            <CronBuilder
              value={f.cronExpr}
              onChange={(c) => setField("cronExpr", c)}
            />
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <Show when={schedulePreview()}>
                <span class="text-xs text-muted-foreground">
                  {schedulePreview()}
                </span>
              </Show>
              <span class="text-xs text-muted-foreground/70">
                {minIntervalText()}
              </span>
            </div>
          </Field>
        </Show>
        <Show when={f.triggerType === "once"}>
          <Field label={t(msg("Run at"))}>
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={f.runAt}
                onInput={(e) => setField("runAt", e.currentTarget.value)}
              />
            )}
          </Field>
        </Show>
      </Section>

      <Section title={t(msg("What it does"))}>
        <Field label={t(msg("Mode"))}>
          {(id) => (
            <select
              id={id}
              class={selectClass}
              value={f.executionMode}
              onChange={(e) =>
                setField(
                  "executionMode",
                  e.currentTarget.value as "agentic" | "script" | "recipe"
                )
              }
            >
              <option class={optionClass} value="agentic">
                <T>AI step (a goal in plain words)</T>
              </option>
              <option class={optionClass} value="script">
                <T>Code step</T>
              </option>
              <option
                class={optionClass}
                value="recipe"
                disabled={recipeUnavailable()}
              >
                {recipeUnavailable() ? (
                  <T>Multi-step workflow (personal Space only)</T>
                ) : (
                  <T>Multi-step workflow</T>
                )}
              </option>
            </select>
          )}
        </Field>

        <Show when={recipeUnavailable()}>
          <p class="text-xs text-muted-foreground">
            <T>
              Multi-step workflows can only be scheduled from your personal
              Space.
            </T>
          </p>
        </Show>

        {/* One-line contrast; the full guide lives on the Code Mode docs page. */}
        <p class="text-xs text-muted-foreground">
          <Show when={f.executionMode === "agentic"}>
            <T>
              Describe the outcome; Ditto plans each run using the model. Switch
              to Script for fixed, repeatable steps with no model cost.
            </T>
          </Show>
          <Show when={f.executionMode === "script"}>
            <T>
              Runs a fixed JavaScript snippet that calls tools for the same
              result every time, with no model cost.
            </T>
          </Show>
          <Show when={f.executionMode === "recipe"}>
            <T>Runs one of your saved workflows on this schedule.</T>
          </Show>
        </p>

        <Show when={f.executionMode === "recipe"}>
          {/* isPending must be checked BEFORE reading queryData(recipesList): a
              cold read here suspends the whole Settings surface. */}
          <Field
            label={t(msg("Workflow"))}
            hint={t(
              msg(
                "Manage workflows in Settings → Workflows. Only enabled workflows run."
              )
            )}
          >
            {(id) => (
              <Show
                when={
                  !recipesList.isPending &&
                  (queryData(recipesList)?.recipes ?? []).length > 0
                }
                fallback={
                  <Show
                    when={recipesList.isPending}
                    fallback={
                      <p class="text-sm text-muted-foreground">
                        <T>
                          No multi-step workflows yet — create one in Settings →
                          Workflows first.
                        </T>
                      </p>
                    }
                  >
                    <p class="text-sm text-muted-foreground">
                      <T>Loading workflows…</T>
                    </p>
                  </Show>
                }
              >
                <select
                  id={id}
                  class={selectClass}
                  value={f.recipeId}
                  onChange={(e) => setField("recipeId", e.currentTarget.value)}
                >
                  <option class={optionClass} value="">
                    <T>Choose a workflow…</T>
                  </option>
                  <For each={queryData(recipesList)?.recipes ?? []}>
                    {(r) => (
                      <option class={optionClass} value={r.id}>
                        {r.name} (
                        <Plural
                          n={r.steps.length}
                          one="{n} step"
                          other="{n} steps"
                        />
                        )
                      </option>
                    )}
                  </For>
                </select>
              </Show>
            )}
          </Field>
        </Show>

        <Show when={f.executionMode === "agentic"}>
          <Field
            label={t(msg("Goal"))}
            hint={t(msg("Write it like an instruction to an assistant."))}
          >
            {(id) => (
              <Textarea
                id={id}
                rows={3}
                placeholder={t(
                  msg(
                    "e.g. Search my memories from the past day, summarize the key themes, and email me a 5-bullet digest."
                  )
                )}
                value={f.goal}
                onInput={(e) => setField("goal", e.currentTarget.value)}
              />
            )}
          </Field>
        </Show>
        <Show when={f.executionMode === "script"}>
          <Field
            label={t(msg("Code"))}
            hint={t(
              msg(
                "JavaScript that calls your tools synchronously (no await) and ends with `return`. Call tools as tools.toolName(args), e.g. tools.search_web({ queries: [...] })."
              )
            )}
          >
            <div class="flex flex-col gap-2">
              {/* Describe-once authoring: compile natural language into a
                  deterministic script so non-coders get script-mode efficiency
                  (no per-run model cost) without writing JavaScript. */}
              <div class="rounded-md border border-primary/30 bg-primary/5 p-2.5">
                <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <Sparkles size={13} class="text-primary" />
                  <T>Generate from a description</T>
                </div>
                <p class="mt-0.5 text-[11px] text-muted-foreground">
                  <T>
                    Describe the task in plain English. Ditto writes the script
                    once, then every run is deterministic with no model cost.
                  </T>
                </p>
                <Textarea
                  rows={2}
                  class="mt-1.5"
                  placeholder={t(
                    msg(
                      "e.g. Search my memories from the past day and save a markdown digest artifact titled with today's date."
                    )
                  )}
                  value={nlDescription()}
                  onInput={(e) => setNlDescription(e.currentTarget.value)}
                />
                <div class="mt-1.5 flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={generateScript}
                    disabled={synthesizing() || !nlDescription().trim()}
                  >
                    <Show
                      when={synthesizing()}
                      fallback={
                        <>
                          <Sparkles size={13} />{" "}
                          {f.script.trim() ? (
                            <T>Regenerate</T>
                          ) : (
                            <T>Generate script</T>
                          )}
                        </>
                      }
                    >
                      <Loader2 size={13} class="animate-spin" />{" "}
                      <T>Generating…</T>
                    </Show>
                  </Button>
                  <Show when={synthNote()}>
                    <span class="text-[11px] text-muted-foreground">
                      {synthNote()}
                    </span>
                  </Show>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                class="self-start"
                aria-expanded={docsOpen() ? "true" : "false"}
                onClick={() => setDocsOpen((o) => !o)}
              >
                <BookOpen size={13} />{" "}
                {docsOpen() ? <T>Hide docs</T> : <T>Docs & tool reference</T>}
              </Button>
              <CodeModeDocsPanel
                open={docsOpen()}
                onClose={() => setDocsOpen(false)}
                catalog={toolCatalog()}
                loading={toolsQuery.isLoading}
                error={toolsQuery.isError}
              />
              <CodeModeEditor
                value={f.script}
                onChange={(v) => setField("script", v)}
                catalog={toolCatalog()}
                onRequestCompletion={requestCompletion}
                placeholder={`const found = tools.search_memories({ queries: ["this week"] })\nconst body = "# Weekly digest\\n\\n" + JSON.stringify(found)\ntools.save_artifact({ path: "digests/weekly.md", content: body })\nreturn "Saved weekly digest"`}
              />
              <CodeModeValidator script={f.script} catalog={toolCatalog()} />
            </div>
          </Field>
        </Show>
        <Show when={f.executionMode !== "recipe"}>
          <Field
            label={t(msg("Model"))}
            hint={t(
              msg(
                "Runs on Auto unless you pick a model: Ditto chooses one each time this runs."
              )
            )}
          >
            {/* The picker mounting can shift the page's scroll; preserveScrollAcross
              pins the scroll container so toggling never jumps to the top. */}
            <div ref={(el) => (modelFieldRef = el)} class="flex flex-col gap-2">
              <div class="flex items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
                <div class="min-w-0">
                  <div class="truncate font-mono text-sm text-foreground">
                    {autoModelLabel(selectedModelName(), t) ||
                      selectedModelName() ||
                      t(msg("Auto (default)"))}
                  </div>
                  <Show when={removesSavedModel()}>
                    <p role="status" class="text-xs text-muted-foreground">
                      <Show
                        when={removedByTeeOnly()}
                        fallback={<T>Manual model will be removed on save</T>}
                      >
                        <T>
                          Non-TEE model will switch to Auto on save because
                          TEE-only mode is enabled.
                        </T>
                      </Show>
                    </p>
                  </Show>
                  <Show when={autoLevel()}>
                    <div class="text-xs text-muted-foreground">
                      <T>Ditto picks the model each time this runs</T>
                    </div>
                  </Show>
                  <Show when={effectiveModel()}>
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
                  onClick={() =>
                    preserveScrollAcross(modelFieldRef, () =>
                      setShowModelPicker((v) => !v)
                    )
                  }
                >
                  {showModelPicker() ? <T>Done</T> : <T>Change</T>}
                </Button>
              </div>
              <Show when={showModelPicker()}>
                <AutoModelControl
                  level={autoLevel()}
                  teeOnly={teeOnly()}
                  lockedToAuto={
                    modelScopeReady() && !!modelBilling.snapshot() && autoOnly()
                  }
                  onChange={(level) => {
                    setField("model", autoModelId(level))
                  }}
                  description={t(
                    msg("Ditto picks the model each time this runs")
                  )}
                />
                <Show
                  when={!autoOnly() && !!modelBilling.snapshot()}
                  fallback={
                    <p class="text-xs text-muted-foreground">
                      <Show
                        when={modelScopeReady() && !!modelBilling.snapshot()}
                        fallback={
                          <Show
                            when={
                              !accessibleGraphs.isPending &&
                              !accessibleGraphs.isError &&
                              !modelScopeReady()
                            }
                            fallback={
                              <Show
                                when={
                                  accessibleGraphs.isError ||
                                  modelBilling.query.isError
                                }
                                fallback={<T>Checking workspace access…</T>}
                              >
                                <T>
                                  Could not check model access. Please try
                                  again.
                                </T>
                                <Button
                                  type="button"
                                  variant="outline"
                                  onClick={() => {
                                    void accessibleGraphs.refetch()
                                    void modelBilling.query.refetch()
                                  }}
                                >
                                  <T>Retry</T>
                                </Button>
                              </Show>
                            }
                          >
                            <T>
                              Workspace payer or access information is
                              unavailable.
                            </T>
                          </Show>
                        }
                      >
                        <T>Manual model selection requires Pro.</T>
                      </Show>
                    </p>
                  }
                >
                  <ModelPicker
                    dittoKeyOnly
                    value={autoLevel() ? "" : selectedModelName()}
                    teeOnly={teeOnly()}
                    onSelect={(m) => {
                      if (
                        teeOnly() &&
                        m &&
                        !stepAutoLevelOf(m) &&
                        !isModelAllowedInTee(m)
                      ) {
                        return
                      }
                      setField("model", m)
                      setShowModelPicker(false)
                    }}
                    toolsOnly
                    hideSelectedSummary
                    defaultLabel={t(msg("Auto: Ditto picks the model"))}
                  />
                </Show>
              </Show>
            </div>
          </Field>
        </Show>
      </Section>

      <Show when={f.executionMode !== "recipe"}>
        <Section title={t(msg("Tools"))}>
          <p class="text-xs text-muted-foreground">
            <T>
              Use the same tools you have in chat: memory, web, Google
              Workspace, MCP, and tasks.
            </T>
          </p>
          <div class="flex flex-wrap gap-2">
            <label class="flex cursor-pointer items-center gap-1.5 text-sm">
              <input
                type="radio"
                class="accent-primary"
                checked={allowMode() === "all"}
                onChange={() => chooseAllowMode("all")}
              />
              <T>All tools</T>{" "}
              <span class="text-muted-foreground">
                <T>(default)</T>
              </span>
            </label>
            <label class="flex cursor-pointer items-center gap-1.5 text-sm">
              <input
                type="radio"
                class="accent-primary"
                checked={allowMode() === "specific"}
                onChange={() => chooseAllowMode("specific")}
              />
              <T>Only specific tools</T>
            </label>
          </div>

          <Show when={allowMode() === "specific"}>
            <ToolAccessMatrix
              catalog={toolCatalog()}
              loading={toolsQuery.isLoading}
              error={toolsQuery.isError}
              allowed={f.allowedTools}
              autoApprove={f.autoApproveTools}
              onAllowedChange={changeAllowed}
              onAutoApproveChange={(v) => setField("autoApproveTools", v)}
            />
          </Show>

          {/* When all tools are allowed, pre-authorizing unattended (gated) tools
            is an advanced, opt-in concern — keep it collapsed by default. */}
          <Show when={allowMode() === "all"}>
            <Collapsible
              title={`${t(msg("Run some tools without asking"))}${
                f.autoApproveTools ? ` (${csv(f.autoApproveTools).length})` : ""
              }`}
              open={showAutoRun()}
              onToggle={() => setShowAutoRun((v) => !v)}
            >
              <p class="text-xs text-muted-foreground">
                <T>
                  By default, destructive/outbound tools (delete, send, deploy)
                  pause for your approval. Pick any to let them run
                  automatically.
                </T>
              </p>
              <ToolAccessMatrix
                catalog={toolCatalog()}
                loading={toolsQuery.isLoading}
                error={toolsQuery.isError}
                allowed={f.allowedTools}
                autoApprove={f.autoApproveTools}
                showAllow={false}
                onAllowedChange={changeAllowed}
                onAutoApproveChange={(v) => setField("autoApproveTools", v)}
              />
            </Collapsible>
          </Show>
        </Section>
      </Show>

      <Collapsible
        title={t(msg("Advanced limits, budget & lifecycle"))}
        open={showAdvanced()}
        onToggle={() => setShowAdvanced((v) => !v)}
      >
        <p class="text-xs font-medium text-muted-foreground">
          <T>Per-run limits</T>{" "}
          <Show when={limits()}>
            <span class="font-normal text-muted-foreground/70">
              <T>(values above the ceiling are capped on save)</T>
            </span>
          </Show>
        </p>
        <Grid cols={3}>
          <NumberField
            label={t(msg("Timeout (s)"))}
            value={f.timeoutSeconds}
            onInput={(v) => setField("timeoutSeconds", v)}
            hint={
              limits()
                ? t(msg("max {{value}}"), {
                    value: limits()?.maxTimeoutSeconds ?? 0,
                  })
                : undefined
            }
          />
          <NumberField
            label={t(msg("Max tool calls"))}
            value={f.maxToolCalls}
            onInput={(v) => setField("maxToolCalls", v)}
            hint={
              limits()
                ? t(msg("max {{value}}"), {
                    value: limits()?.maxToolCalls ?? 0,
                  })
                : undefined
            }
          />
          <NumberField
            label={t(msg("Max turns"))}
            value={f.maxTurns}
            onInput={(v) => setField("maxTurns", v)}
            hint={
              limits()
                ? t(msg("max {{value}}"), { value: limits()?.maxTurns ?? 0 })
                : undefined
            }
          />
        </Grid>

        <p class="mt-2 text-xs font-medium text-muted-foreground">
          <T>Budget & lifecycle</T>
        </p>
        <Grid>
          <NumberField
            label={t(msg("Per-run cost cap ($)"))}
            step="0.01"
            value={f.maxCostDollars}
            onInput={(v) => setField("maxCostDollars", v)}
            hint={t(msg("0 = no cap"))}
          />
          <NumberField
            label={t(msg("Lifetime budget ($)"))}
            step="0.01"
            value={f.budgetDollars}
            onInput={(v) => setField("budgetDollars", v)}
            hint={t(msg("0 = unlimited"))}
          />
          <NumberField
            label={t(msg("Max runs"))}
            value={f.maxRuns}
            onInput={(v) => setField("maxRuns", v)}
            hint={t(
              msg(
                "0 = unlimited. Failed scheduled runs count toward the limit; manual runs do not."
              )
            )}
          />
          <NumberField
            label={t(msg("Auto-pause after N failures"))}
            value={f.disableOnFailureCount}
            onInput={(v) => setField("disableOnFailureCount", v)}
            hint={t(msg("0 = never"))}
          />
          <Field label={t(msg("Starts (optional)"))}>
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={f.startAt}
                onInput={(e) => setField("startAt", e.currentTarget.value)}
              />
            )}
          </Field>
          <Field label={t(msg("Expires (optional)"))}>
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={f.expiresAt}
                onInput={(e) => setField("expiresAt", e.currentTarget.value)}
              />
            )}
          </Field>
        </Grid>
        <Field label={t(msg("Overlap policy"))}>
          {(id) => (
            <select
              id={id}
              class={selectClass}
              value={f.concurrencyPolicy}
              onChange={(e) =>
                setField(
                  "concurrencyPolicy",
                  e.currentTarget.value as "skip" | "allow"
                )
              }
            >
              <option class={optionClass} value="skip">
                <T>Skip while a run is active</T>
              </option>
              <option class={optionClass} value="allow">
                <T>Allow overlapping runs</T>
              </option>
            </select>
          )}
        </Field>
      </Collapsible>

      <Show when={validationError()}>
        <p class="text-sm text-destructive">{validationError()}</p>
      </Show>

      {/* Workspace binding note: creating inside a non-main workspace scopes
          every run to it (binding is permanent — kgId is create-only). */}
      <Show when={!editingActive() && boundKgId() !== ""}>
        <p class="text-xs text-muted-foreground">
          <T>
            Runs in this workspace. Memory, artifacts, and tasks stay scoped to
            it.
          </T>
        </p>
      </Show>

      <div class="flex gap-2">
        <Button type="submit" disabled={pending() || !!validationError()}>
          {pending() ? (
            <T>Saving…</T>
          ) : isEdit() ? (
            <T>Save changes</T>
          ) : (
            <T>Create automation</T>
          )}
        </Button>
        <Button type="button" variant="outline" onClick={props.onDone}>
          <T>Cancel</T>
        </Button>
      </div>
    </form>
  )
}

const Section: Component<{ title: string; children: JSX.Element }> = (
  props
) => (
  <section class="flex flex-col gap-2.5">
    <h4 class="text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground">
      {props.title}
    </h4>
    {props.children}
  </section>
)

// Grid lays fields out horizontally to use width and cut vertical scroll.
const Grid: Component<{ cols?: 2 | 3; children: JSX.Element }> = (props) => (
  <div
    class={
      props.cols === 3
        ? "grid grid-cols-1 gap-3 sm:grid-cols-3"
        : "grid grid-cols-1 gap-3 sm:grid-cols-2"
    }
  >
    {props.children}
  </div>
)

// Collapsible disclosure for advanced/optional settings.
const Collapsible: Component<{
  title: string
  open: boolean
  onToggle: () => void
  children: JSX.Element
}> = (props) => (
  <div class="rounded-md border border-input">
    <button
      type="button"
      class="flex w-full items-center justify-between gap-2 px-3 py-2 text-sm font-medium text-foreground"
      onClick={props.onToggle}
      aria-expanded={props.open ? "true" : "false"}
    >
      {props.title}
      <ChevronDown
        size={16}
        class={`shrink-0 text-muted-foreground transition-transform ${props.open ? "rotate-180" : ""}`}
      />
    </button>
    <Show when={props.open}>
      <div class="flex flex-col gap-3 border-t border-input p-3">
        {props.children}
      </div>
    </Show>
  </div>
)

// Field labels its control. Pass children as a function to receive a generated
// id and wire it onto the control (id={id}) so the <label for> associates with
// it; a plain-element child (composite controls) renders without association.
const Field: Component<{
  label: string
  hint?: string
  children: JSX.Element | ((id: string) => JSX.Element)
}> = (props) => {
  const id = createUniqueId()
  return (() => {
    const c = props.children
    const fn = typeof c === "function"
    return (
      <div class="flex flex-col gap-1">
        <Label for={fn ? id : undefined}>{props.label}</Label>
        {fn ? (c as (id: string) => JSX.Element)(id) : c}
        <Show when={props.hint}>
          <span class="text-xs text-muted-foreground">{props.hint}</span>
        </Show>
      </div>
    )
  })()
}

const NumberField: Component<{
  label: string
  value: number
  onInput: (v: number) => void
  hint?: string
  step?: string
}> = (props) => (
  <Field label={props.label} hint={props.hint}>
    {(id) => (
      <Input
        id={id}
        type="number"
        step={props.step}
        value={props.value}
        onInput={(e) => props.onInput(Number(e.currentTarget.value))}
      />
    )}
  </Field>
)

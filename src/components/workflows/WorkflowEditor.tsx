import { movesWhatIsUnderPointer, removesListItem } from "@/lib/doubleClick"
import { scrollGuardedToCenter } from "@/lib/scroll-place"
import { scrollPageToTop } from "@/lib/scroll-reset-guard"
import {
  Loader2,
  Network,
  Pencil,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createStore,
  flush,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  snapshot,
  Switch,
  untrack,
} from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { CREDITS_PER_MILLICENT, useCreditCost } from "@/hooks/usePlanCost"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { queryData } from "@/lib/queryData"
import {
  ignoreHeldEnter,
  moveFocusFromPressed,
  scheduleRestoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import { forgetDeletedWorkflow, isWorkflowGone } from "@/lib/goneWorkflow"
import { getErrorStatus, hasErrorStatus } from "@/types/errors"
import { GoalText } from "./GoalText"
import { readWorkflowRefusal } from "./workflowRefusal"
import {
  autoApproveFor,
  briefOutcome,
  currentForChange,
  identityFor,
  outcomeOf,
  type PendingQuestion,
  planSteps,
  specHasContent,
} from "./describeFollowUp"
import {
  type SimpleSeedStep,
  type SimpleStep,
  simpleStepsToSpec,
} from "./simpleStepSpec"
import {
  blankEditorInput,
  type EditorInput,
  editorInputsToSchema,
  exposeInputs,
  goalPieces,
  humanizeInputName,
  inputKind,
  inputNameFromLabel,
  inputProblems,
  type InputShape,
  insertToken,
  parseDefault,
  relabelInput,
  renameInputRefs,
  shapeHasChoices,
  shapeTypeAndKind,
  stepUsesInput,
  toEditorInput,
  unknownInputRefs,
} from "./workflowInputs"
import { WorkflowInputsSection } from "./WorkflowInputsSection"
import { QuestionStepCard } from "./QuestionStepCard"
import {
  ActionRow,
  BackAction,
  cardBox,
  DeleteAction,
  fieldLabel,
  fieldStack,
  helperText,
  insetBox,
  itemTitle,
  PrimaryAction,
  SecondaryAction,
  sectionHeading,
  sectionStack,
  TextAction,
  viewStack,
  viewTitle,
} from "./WorkflowActions"
import {
  RehearsalStatus,
  type RehearsalView,
  type TryNeed,
} from "./RehearsalStatus"
import {
  andList,
  changedStepIndexes,
  fellShort,
  inputLabel,
  missingUsualValues,
  rehearsalKey,
  repairChanges,
  repairedDraft,
  repairWidensAuthority,
  tryInputs,
} from "./workflowRehearsal"
import { holdStepsInPlace } from "./holdStepsInPlace"
import { missingApps, stepToolNames } from "./workflowConnections"
import { ConnectAppButton } from "./ConnectAppButton"
import { type BuildStage, WorkflowBuildProgress } from "./WorkflowBuildProgress"
import {
  type SavePhase,
  type SaveStep,
  WorkflowSaveProgress,
} from "./WorkflowSaveProgress"
import {
  type OutlineEdit,
  type UnsentEdit,
  type UnsentEdits,
  WorkflowOutline,
} from "./WorkflowOutline"
import { blockResult } from "./outlineResults"
import {
  setShowTechnicalDetails,
  showTechnicalDetails,
} from "./technicalDetails"
import { useWorkflowOutline } from "./useWorkflowOutline"
import {
  type DittoWords,
  nameStands,
  noWords,
  rememberWords,
  sentenceStands,
  type WordedStep,
} from "./wordsForSteps"
import {
  DRAFT_TIMEOUT_MS,
  synthesisToWorkflowDraft,
  type WorkflowDraft,
} from "./workflowDraft"
import { useWorkflowRehearsal } from "@/hooks/useWorkflowRehearsal"
import { trackWorkflow, type WorkflowEntry } from "@/lib/workflowEvents"
import {
  getAutomation as apiGetAutomation,
  type AutomationWriteSpec,
} from "@/api/automations"
import {
  createRecipe as apiCreateRecipe,
  getRecipe as apiGetRecipe,
  updateRecipe as apiUpdateRecipe,
  briefRecipe,
  checkRecipe,
  type InputParam,
  type OutlineBlock,
  type Recipe,
  type RecipeSource,
  type RecipeSynthesis,
  type RecipeWriteSpec,
  replanRecipe,
  type SuggestedSchedule,
  synthesizeRecipe,
  synthesizeRecipeFromThread,
  type UnmetNeed,
  WARNING_DECISION_EVENT_AUTO_APPROVE,
  type WorkflowBrief,
  type WorkflowOutputRouting,
  type WorkflowOwner,
  type WorkflowPlan,
  writeSpecOwner,
} from "@/api/recipes"
import { InterruptReplay } from "./InterruptReplay"
import {
  isWorkflowRoutingValid,
  WorkflowOwnershipFields,
} from "./WorkflowOwnershipFields"
import {
  abilityList,
  scriptDescription,
  scriptToolCalls,
  toolAbility,
  toolAction,
  toolActionTitle,
  toolActsOutward,
} from "@/components/recipes/stepDescription"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT } from "@/i18n"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { userQueryKey } from "@/hooks/useUser"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { LOW_DRAFT_CREDITS, useDraftCredits } from "@/hooks/useDraftCredits"
import { useFormDraft } from "@/hooks/useFormDraft"
import { requestSettings } from "@/hooks/useHomeScreen"
import { draftRefusal } from "./draftRefusal"
import { canOpenPlansBeside, openPlansBeside } from "@/lib/openPlans"
import {
  errorActionHandler,
  errorActionLabel,
  formatErrorDetails,
  isWorkflowAlreadyCreated,
  notifyError,
  toUserFacingError,
  type UserFacingError,
  workflowInvalidReason,
} from "@/lib/errors"
import { copyTextToClipboard } from "@/lib/clipboard"
import type { Result } from "@/types/common"
import {
  registerSurfaceLeaveGuard,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import {
  useAutomationTools,
  useCreateAutomation,
  useDeleteAutomation,
  useUpdateAutomation,
} from "@/hooks/useAutomations"
import { useCreateRecipe, useUpdateRecipe } from "@/hooks/useRecipes"
import {
  CronBuilder,
  missingFromSchedule,
} from "@/components/automations/CronBuilder"
import { cronError } from "@/components/automations/cronFormat"
import {
  RecipeForm,
  type RecipeFormHandle,
} from "@/components/recipes/RecipeForm"
import { graphToSimpleSteps } from "./graphToSimpleSteps"
import {
  mergeScheduleSave,
  mergeWorkflowSave,
  type WorkflowPart,
} from "./mergeWorkflowSave"
import { automationToSpec } from "./workflowEditSeed"
import { planWorkflowSave, type WorkflowBacking } from "./workflowSavePlan"
import type { JSX } from "@solidjs/web"
import { isComposingKey } from "@/lib/isComposingKey"

// One editable step: an AI goal or a bit of code. This is the whole vocabulary
// of a workflow — no "recipe", no "automation", no modes to choose between.
// Everything else on SimpleStep is carried straight through from the loaded
// workflow or draft so a save preserves what this editor does not expose (see
// simpleStepsToSpec for what each field protects).
interface WFStep extends SimpleStep {
  // Editor-local key for <For>; NOT the persisted step id.
  id: number
  // Tools the person took off this step's "runs on its own" list here, so the
  // step says it will now stop and ask, and the list as it was, for Undo.
  // Editor-only; simpleStepsToSpec never saves them.
  askFirst?: string[]
  autoRunBefore?: string[]
  // The goal or code is open for editing. A review of a draft from a chat
  // starts with every step closed to a plain summary; the editor starts with
  // goals that name an input shown as text with labels, not `inputs.x`.
  open?: boolean
}

type RunMode = "manual" | "once" | "cron" | "event"

// The most runs a schedule may be limited to (backend MaxScheduleMaxRuns).
const MAX_SCHEDULE_RUNS = 1000

interface WFState {
  name: string
  // "Things that change each time": the workflow's declared inputs.
  inputs: EditorInput[]
  steps: WFStep[]
  runMode: RunMode
  cronExpr: string
  runAt: string // <input type=datetime-local> local wall-clock
  timezone: string
  maxRuns: string // "" = unlimited; see runLimitInvalid
  expiresAt: string // <input type=datetime-local> optional end time
}

/** A seeded "When it runs". `suggestedNote` marks one prefilled from a chat. */
export interface WorkflowEditorSchedule {
  runMode: RunMode
  cronExpr?: string
  runAt?: string
  timezone?: string
  maxRuns?: number
  expiresAt?: string
  // How the chat said it ("Mondays at 9:00"); "" when it said no more.
  suggestedNote?: string
}

const browserTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

// One per review session; crypto.randomUUID needs a secure context.
const newIdempotencyKey = (): string => {
  try {
    return `wf-${crypto.randomUUID()}`
  } catch {
    return `wf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  }
}

let nextStepId = 1
const blankStep = (): WFStep => ({
  id: nextStepId++,
  type: "agentic",
  goal: "",
  script: "",
})

let nextInputId = 1
const toEditorInputs = (params: InputParam[] = []): EditorInput[] =>
  params.map((p) => toEditorInput(p, nextInputId++))

/**
 * WorkflowEditor is the single page for building a workflow: a name, one or more
 * steps (each an AI goal or a bit of code), an optional schedule, and — for
 * branches/loops/parallel — an in-place expansion into the full graph editor.
 * Everything lives on this one page, no navigation. WorkflowEditor owns the name,
 * schedule, save, and draft autosave for BOTH the simple step list and the
 * embedded graph editor; the embedded RecipeForm is purely the graph body and
 * reports its live spec through a handle. On save it persists as a step flow
 * (and, when scheduled, wires the trigger) behind the scenes.
 */
// How long a save runs before the editor says it is taking longer than
// usual. Creating a workflow is a few small writes; this is well past them.
const SLOW_SAVE_MS = 8_000

export const WorkflowEditor: Component<{
  // Seed the steps + name (from a template, or an existing workflow being
  // edited). Steps derived from a linear step flow; branches live in the
  // advanced editor.
  seedName?: string
  seedSteps?: SimpleSeedStep[]
  // The workflow's declared inputs, for the simple editor. Saved back exactly
  // as given unless the person edits them.
  seedInputs?: InputParam[]
  // The workflow is a guide: it runs as a conversation in a chat.
  seedRunsInChat?: boolean
  // The workflow's description. The simple editor has no field for it, so it
  // is carried through a save: as loaded, or as the latest draft wrote it. One
  // Ditto wrote goes once the steps are changed by hand (see dittoWords).
  seedDescription?: string
  // The plan a saved workflow's steps were assembled from, when it has one.
  seedPlan?: WorkflowPlan
  seedSchedule?: WorkflowEditorSchedule
  seedOwner?: WorkflowOwner | null
  seedOutputRouting?: WorkflowOutputRouting | null
  // Ready-made workflows to start from, shown under "describe it" for as long
  // as a new workflow is still blank. A function, so they are only built (and
  // their catalog only fetched) when shown.
  starters?: () => JSX.Element
  // Open straight into the graph editor, seeded with this spec (a graph template,
  // a branchy synthesis, or an existing multi-step workflow being edited).
  seedAdvancedSpec?: RecipeWriteSpec
  // When set, this is an EDIT: the backend rows already backing the workflow, so
  // save updates/reconciles them instead of creating fresh ones. keepAutomation
  // carries the existing schedule row's full spec so a save preserves its
  // advanced settings (budget, tools, limits) the simple editor doesn't expose.
  existing?: WorkflowBacking & {
    kgId?: string
    keepAutomation?: AutomationWriteSpec
    // Still a draft: saving it is what creates it.
    draft?: boolean
    // Its schedule is paused.
    schedulePaused?: boolean
    // The workflow as it was read for this page. A save compares it with the
    // workflow as it is then, so it never undoes a change made elsewhere.
    openedFrom?: Recipe
  }
  // The chat this new workflow was drafted from ("Save as workflow"). Sent on
  // create so the workflow links back to it.
  source?: RecipeSource
  // Tools the drafted workflow calls that the chat never used.
  toolsNotInTrace?: string[]
  // Opened on a draft from a chat ("Save as workflow"): the page is about
  // reviewing that draft, so it leads with its name and keeps "describe it"
  // folded away as "Change something…".
  fromChat?: boolean
  // Open the run history for the workflow being edited.
  onViewRuns?: () => void
  // Open with "Change something…" already asking for this ("Fix it" on a run
  // that found nothing).
  revisePrompt?: string
  // A description typed earlier and not drafted yet, put back in the box.
  seedPrompt?: string
  // The description typed so far, for as long as nothing else on the page
  // holds it: "" once there is a workflow (kept as a draft of its own).
  onDescription?: (text: string) => void
  // Where the person started this draft (the chip, a Details row, the chat
  // menu, a suggested workflow). Sent with the create so
  // the funnel can be read end to end; absent for a workflow built by hand.
  entry?: WorkflowEntry
  // The draft is already kept as this draft workflow (it finished drafting
  // while the person was elsewhere): continue that row, don't start another.
  seedDraftId?: string
  // The workflow has just become real (once per editor, on a new workflow).
  // This, not opening the draft, is when a suggestion it came from is
  // accepted.
  onCreated?: (recipeId: string) => void
  onDone: () => void
  // The rows the save wrote, so the caller can open the workflow it just made.
  // `open` asks for the workflow's own page: this draft was created as a
  // workflow somewhere else, and nothing was saved here, or the workflow that
  // was edited is gone and this is a new one in its place.
  onSaved?: (saved: {
    recipeId: string
    automationId?: string
    open?: boolean
  }) => void
}> = (props) => {
  const t = useT()
  const toWFSteps = (steps: SimpleSeedStep[]): WFStep[] =>
    steps.map((s) => ({
      ...s,
      id: nextStepId++,
      goal: s.goal ?? "",
      script: s.script ?? "",
    }))
  const seeded = (): WFStep[] =>
    props.seedSteps && props.seedSteps.length
      ? toWFSteps(props.seedSteps)
      : [blankStep()]
  // A draft from a chat is reviewed, not built: its inputs start as one line
  // each and its steps closed to a plain summary (see WFStep.open). Read
  // once, as the seed is.
  const reviewing = !!props.fromChat && !props.existing
  // The workflow's description, which this editor never shows. A draft that
  // wrote one replaces it; a draft that wrote none leaves it as it was.
  const [description, setDescription] = createSignal(props.seedDescription)
  const [owner, setOwner] = createSignal<WorkflowOwner | undefined>(
    props.seedOwner ?? writeSpecOwner(props.seedAdvancedSpec) ?? undefined
  )
  const [outputRouting, setOutputRouting] = createSignal<
    WorkflowOutputRouting | undefined
  >(
    props.seedOutputRouting ??
      props.seedAdvancedSpec?.outputRouting ??
      undefined
  )
  const draftDescription = (drafted: string | undefined) =>
    drafted?.trim() ? drafted : standingDescription()
  // A draft on its way into the graph editor, with the same rule: the graph
  // saves the spec it is given, so a draft with no description would clear
  // the workflow's.
  const withDescription = (spec: RecipeWriteSpec): RecipeWriteSpec => {
    const kept = draftDescription(spec.description)
    setDescription(kept)
    return { ...spec, description: kept }
  }
  const [f, set] = createStore<WFState>({
    name: props.seedName ?? "",
    inputs: toEditorInputs(props.seedInputs),
    steps: seeded(),
    runMode: props.seedSchedule?.runMode ?? "manual",
    cronExpr: props.seedSchedule?.cronExpr || "0 9 * * *",
    runAt: props.seedSchedule?.runAt ?? "",
    timezone: props.seedSchedule?.timezone || browserTimezone(),
    maxRuns:
      props.seedSchedule?.maxRuns && props.seedSchedule.maxRuns > 0
        ? String(props.seedSchedule.maxRuns)
        : "",
    expiresAt: props.seedSchedule?.expiresAt ?? "",
  })

  // The names and sentences Ditto wrote for these steps. Once a step is
  // changed by hand they can be about something it no longer does, and this
  // editor has no field to correct them in, so they are neither shown nor
  // saved from then on. Changing the step back brings them back. The steps of
  // a saved workflow are known to be Ditto's only while it has its plan: the
  // backend keeps one just as long as it assembles into these very steps.
  const wordedSteps = (steps: WFStep[]): WordedStep[] =>
    steps.map((s) => ({ ...s, kind: s.type }))
  const [dittoWords, setDittoWords] = createSignal<DittoWords>(
    untrack(() => {
      if (props.existing && !props.seedPlan) return noWords
      const graph = props.seedAdvancedSpec
      return rememberWords(noWords, {
        steps: graph?.steps ?? wordedSteps(snapshot(f.steps)),
        sentences: [
          props.seedPlan?.task,
          props.existing
            ? undefined
            : (graph?.description ?? props.seedDescription),
        ],
      })
    })
  )
  const rememberDraft = (
    draft: WorkflowDraft,
    before: RecipeWriteSpec | null,
    task?: string
  ) =>
    setDittoWords((words) =>
      rememberWords(
        words,
        { steps: draft.spec.steps, sentences: [draft.spec.description, task] },
        before
      )
    )
  // A step's name, for as long as it still says what the step does.
  const stepName = (s: WFStep): string | undefined =>
    nameStands(dittoWords(), { ...s, kind: s.type }) ? s.name : undefined
  const standingDescription = () =>
    sentenceStands(dittoWords(), description(), wordedSteps(f.steps))
      ? description()
      : undefined

  // The workflow was deleted elsewhere while it was edited here, and the person
  // chose to keep their version as a new one. From then on this page creates.
  const [asNew, setAsNew] = createSignal(false)
  const backing = () => (asNew() ? undefined : props.existing)
  const isEdit = () => !!backing()
  // A workflow that has been created and may be live. It changes only on Save;
  // everything else on this page is a draft, and keeps itself.
  const savedWorkflow = () => isEdit() && !backing()?.draft
  const savedNotifyAbout = untrack(outputRouting)?.notify?.about ?? ""
  // A draft opened again ("Continue editing"): it is kept already, but it was
  // never created, so the page still reads as a new workflow.
  const continuing = () => !!backing()?.draft
  const fromChat = () => !!props.fromChat && !isEdit()

  // The time a saved one-time run was opened with. Once it has passed the run
  // is over, but it doesn't stop the rest of the workflow from being saved.
  const savedRunAt = untrack(() =>
    savedWorkflow() &&
    props.existing?.automationId &&
    props.seedSchedule?.runMode === "once"
      ? props.seedSchedule.runAt
      : undefined
  )
  const keepsSavedRun = () =>
    !asNew() && f.runMode === "once" && !!savedRunAt && f.runAt === savedRunAt
  // Likewise the end time of a saved schedule that is over.
  const savedEnd = untrack(() =>
    savedWorkflow() &&
    props.existing?.automationId &&
    props.seedSchedule?.runMode === "cron"
      ? props.seedSchedule.expiresAt
      : undefined
  )
  const keepsSavedEnd = () =>
    !asNew() && f.runMode === "cron" && !!savedEnd && f.expiresAt === savedEnd
  const hasPassed = (localTime: string) =>
    !(new Date(localTime).getTime() > Date.now())
  // Moves when the picked time passes with the form open, so the page says so.
  const [clock, setClock] = createSignal(Date.now())
  const runAtPassed = () => {
    clock()
    return f.runMode === "once" && !!f.runAt && hasPassed(f.runAt)
  }
  const needsLaterTime = () => runAtPassed() && !keepsSavedRun()
  const endPassed = () => {
    clock()
    return f.runMode === "cron" && !!f.expiresAt && hasPassed(f.expiresAt)
  }
  const needsLaterEnd = () => endPassed() && !keepsSavedEnd()
  // The run limit a saved schedule was opened with. The backend takes an old
  // one above the maximum only if it is unchanged.
  const savedMaxRuns = untrack(() =>
    savedWorkflow() && props.existing?.automationId ? f.maxRuns : ""
  )
  // Blank is how to ask for no limit; the 0 that stands for it in a saved
  // schedule is never shown here, so a 0 in the field was typed.
  const runLimitInvalid = () => {
    if (f.runMode !== "cron" || f.maxRuns.trim() === "") return false
    if (!asNew() && f.maxRuns === savedMaxRuns) return false
    const runs = Number(f.maxRuns)
    return !Number.isInteger(runs) || runs < 1 || runs > MAX_SCHEDULE_RUNS
  }
  const runLimitMessage = () =>
    t(
      msg(
        "To limit the runs, enter a whole number from 1 to {{max}}. For no limit, leave it blank."
      ),
      { max: MAX_SCHEDULE_RUNS }
    )
  createEffect(
    () =>
      f.runMode === "once" ? f.runAt : f.runMode === "cron" ? f.expiresAt : "",
    (picked) => {
      if (!picked || hasPassed(picked)) return
      const at = new Date(picked).getTime()
      let timer: ReturnType<typeof setTimeout>
      // In steps: one long timeout overflows past 24 days.
      const wait = () => {
        timer = setTimeout(
          () => {
            if (hasPassed(picked)) setClock(Date.now())
            else wait()
          },
          Math.min(at - Date.now(), 60 * 60 * 1000)
        )
      }
      wait()
      return () => clearTimeout(timer)
    }
  )

  // "When it runs", prefilled from what the chat said. It is labelled as a
  // suggestion until the person changes it.
  const seededSuggestion = (): { cron: string; note: string } | null =>
    props.seedSchedule?.suggestedNote !== undefined &&
    props.seedSchedule.runMode === "cron" &&
    props.seedSchedule.cronExpr
      ? {
          cron: props.seedSchedule.cronExpr,
          note: props.seedSchedule.suggestedNote,
        }
      : null
  const [suggested, setSuggested] = createSignal(seededSuggestion())
  // A suggested schedule reads as one line; Change opens the picker.
  const [cronOpen, setCronOpen] = createSignal(!suggested())
  const scheduleSuggested = () => {
    const s = suggested()
    return !!s && f.runMode === "cron" && f.cronExpr === s.cron ? s : null
  }
  const applySuggestedSchedule = (s: SuggestedSchedule | undefined) => {
    if (!s || s.runMode !== "recurring" || !s.cron) return
    // Only over a schedule the person hasn't set themselves.
    if (f.runMode !== "manual" && !scheduleSuggested()) return
    set((state) => {
      state.runMode = "cron"
      state.cronExpr = s.cron!
      state.timezone = s.timezone || browserTimezone()
    })
    setSuggested({ cron: s.cron, note: s.note })
    setCronOpen(false)
  }

  // The name, as the page title: click it to rename (a draft from a chat
  // shows no separate Name field, so the name is not shown twice).
  const [renaming, setRenaming] = createSignal(false)
  let nameBeforeRename = ""
  const startRename = () => {
    nameBeforeRename = f.name
    setRenaming(true)
  }
  const finishRename = (reason: "Enter" | "Escape" | "blur") => {
    if (reason === "Escape" || !f.name.trim())
      set((s) => {
        s.name = nameBeforeRename
      })
    setRenaming(false)
    if (reason !== "blur") {
      queueMicrotask(() => document.getElementById("wf-title-button")?.focus())
    }
  }

  // Review shows each input as one line; Edit opens the full form.
  const [inputsOpen, setInputsOpen] = createSignal(!reviewing)
  const { user } = useAuth()
  const activeGraph = useActiveGraphState()
  const editorUserID = user()?.uid
  const [leaving, setLeaving] = createSignal(false)
  const [submitting, setSubmitting] = createSignal(false)
  let disposed = false
  let submitted = false
  const queryClient = useQueryClient()
  // A save found that the workflow was deleted elsewhere. Pages and cards that
  // show it are told only once this editor closes: they may hold the editor,
  // and what was typed would go with them.
  let deletedId: string | undefined
  onCleanup(() => {
    disposed = true
    if (!deletedId || !editorUserID || user()?.uid !== editorUserID) return
    forgetDeletedWorkflow(queryClient, editorUserID, deletedId)
  })
  const { requestConfirmation } = useConfirmationDialog()
  // A workflow the backend won't save as written comes back as a sentence
  // shown next to Create (serverError), not as a toast. Creating opens the new
  // workflow's page, which is the confirmation; a toast would cover its title.
  // (Create may promote the autosaved draft, so that is an update too.)
  // Every other failure is shown there too, with its reference and Try
  // again (saveFailure); a toast is only for an editor that has gone.
  const saveOptions = {
    invalidInline: true,
    // Kept as a new workflow, it may not open by itself (over a chat).
    get quietSuccess() {
      return !isEdit() && !asNew()
    },
    quietError: true,
  }
  const createRecipe = useCreateRecipe({
    ...saveOptions,
    get quietSuccess() {
      return saveOptions.quietSuccess
    },
    // In place of a deleted workflow: where that one was.
    kgId: () => (asNew() ? props.existing?.kgId : undefined),
  })
  const updateRecipe = useUpdateRecipe(saveOptions)
  const [serverError, setServerError] = createSignal("")
  // While Create/Save runs: the writes it will make, the one it is on, and
  // whether it has taken longer than a save usually does. A save is never a
  // silent wait (FB-77).
  const [saveSteps, setSaveSteps] = createSignal<SaveStep[]>([])
  const [savePhase, setSavePhase] = createSignal<SavePhase | null>(null)
  const [saveSlow, setSaveSlow] = createSignal(false)
  // The last save that failed for a reason other than the workflow itself
  // (that is serverError): what failed, why, and its reference.
  const [saveFailure, setSaveFailure] = createSignal<{
    error: UserFacingError
    where: string
  } | null>(null)
  // A new workflow whose schedule didn't save says so next to Create (the
  // workflow itself was created), so that failure is not also a toast.
  const createAutomation = useCreateAutomation({
    get quietSuccess() {
      return !savedWorkflow()
    },
    get quietError() {
      return !savedWorkflow()
    },
  })
  // Saving the workflow already says "Workflow updated". The schedule is
  // written each time, so its own toast would claim a change nobody made.
  const updateAutomation = useUpdateAutomation({
    quietSuccess: true,
    quietError: true,
  })
  const deleteAutomation = useDeleteAutomation({ quietError: true })

  // Advanced (graph) mode renders the full editor (branches/loops/parallel)
  // INLINE on this same page — no navigation. The embedded RecipeForm reports its
  // live spec + validity through this handle; WorkflowEditor owns everything else.
  const [advanced, setAdvanced] = createSignal(!!props.seedAdvancedSpec)
  const [advSpec, setAdvSpec] = createSignal<RecipeWriteSpec | null>(
    props.seedAdvancedSpec ?? null
  )
  const [advHandle, setAdvHandle] = createSignal<RecipeFormHandle | null>(null)
  // The graph was opened by a change Ditto made, not on the steps as they were.
  let graphOpenedOnChange = false
  // The graph was filled from the simple steps, so while nobody has changed it
  // the list already says the same.
  let graphFromList = false
  // The steps live in one editor at a time: opening the graph fills it from
  // the list (or from what Ditto drafted), and going back fills the list from
  // the graph (see backToSimple).
  const goAdvanced = (spec?: RecipeWriteSpec) => {
    if (spec) graphOpenedOnChange = true
    graphFromList = !spec
    setAdvSpec(spec ?? toRecipeSpec())
    setAdvanced(true)
  }
  const closeGraph = () => {
    setAdvanced(false)
    setAdvSpec(null)
    setAdvHandle(null)
    graphAtOpen = undefined
    partsAtOpen.graph = undefined
  }

  // Draft autosave (new workflows and drafts opened again — never mutate a live
  // recipe mid-edit):
  // persist the step flow as a status:'draft' recipe so progress is never lost,
  // in the simple list AND the graph editor. On save the same row is promoted.
  const draft = useFormDraft({
    create: (uid, spec, opts?: Parameters<typeof apiCreateRecipe>[2]) => {
      const graph = activeGraph()
      if (!spec.source?.sessionId && !graph.ready) {
        return Promise.resolve({
          err: new Error(t(msg("This space is still loading. Try again."))),
        })
      }
      return apiCreateRecipe(
        uid,
        spec,
        graph.kgID ? { ...opts, kgId: graph.kgID } : opts
      )
    },
    update: apiUpdateRecipe,
    onDraftCreated: () =>
      queryClient.invalidateQueries({ queryKey: ["recipes"] }),
    // A name typed after the first save has to reach the list too.
    onDraftLeft: () => queryClient.invalidateQueries({ queryKey: ["recipes"] }),
  })
  onSettled(() => {
    if (continuing()) draft.setDraftId(props.existing?.recipeId ?? null)
    else if (props.seedDraftId && !props.existing)
      draft.setDraftId(props.seedDraftId)
  })
  // The same draft was open twice and the other page created the workflow.
  // From then on this page saves nothing: what was typed stays on it, and the
  // live workflow stays as it was created.
  const [createdElsewhere, setCreatedElsewhere] = createSignal(false)
  createEffect(
    () => draft.lastRefusal(),
    (refusal) => {
      if (isWorkflowAlreadyCreated(refusal)) setCreatedElsewhere(true)
    }
  )

  const saving = () =>
    leaving() ||
    submitting() ||
    createRecipe.isPending ||
    updateRecipe.isPending ||
    createAutomation.isPending ||
    updateAutomation.isPending ||
    deleteAutomation.isPending ||
    draft.saving()

  // Create-from-a-prompt (available at ALL times — create + edit, simple + graph).
  // The model drafts the whole flow, preferring a single step but expressing rich
  // control flow (branches, bounded loops, parallel, fan-out) when the goal needs
  // it. A branchy result opens the graph editor; a linear one fills the step list.
  // Regenerating while the graph editor is open reloads it in place.
  const [prompt, setPrompt] = createSignal(
    props.revisePrompt ?? props.seedPrompt ?? ""
  )
  const [generating, setGenerating] = createSignal(false)
  const [genError, setGenError] = createSignal("")
  // The last draft was refused for a reason rewording can't fix (no credits
  // left, a spending limit): what to do about it is offered beside the error.
  const [genRefusal, setGenRefusal] = createSignal<UserFacingError | null>(null)
  // The last thing asked for was a change made on the outline.
  const [onOutline, setOnOutline] = createSignal(false)
  const outlineError = () => (onOutline() ? genError() : "")
  // Ditto asked a question instead of drafting: the next thing typed is the
  // answer to it, sent with the request it was about.
  const [pendingQuestion, setPendingQuestion] =
    createSignal<PendingQuestion | null>(null)
  // What the last request asked for that a workflow cannot do. `declined`
  // means nothing was drafted because of it.
  const [unmet, setUnmet] = createSignal<UnmetNeed[]>([])
  const [declined, setDeclined] = createSignal(false)
  // Ditto returned its best attempt but could not fix every problem in it.
  const [unfinished, setUnfinished] = createSignal(false)
  // The plan for the request, shown as soon as it is known and while the steps
  // are still being written.
  const [plan, setPlan] = createSignal<WorkflowBrief | null>(null)
  // The plan the steps in the editor were assembled from: a saved workflow's,
  // or the latest draft's. Null when Ditto wrote the steps without one.
  const [keptPlan, setKeptPlan] = createSignal<WorkflowPlan | null>(
    props.seedPlan ?? null
  )
  // Which pass is running while Ditto builds the workflow, and whether this
  // run is a change to an existing one (a single pass).
  const [stage, setStage] = createSignal<BuildStage | null>(null)
  const [changing, setChanging] = createSignal(false)
  // What the check fixed before the draft was shown, in Ditto's words.
  const [fixedNotes, setFixedNotes] = createSignal<string[]>([])
  // Credits the last draft took from the balance; 0 when it took none.
  const [draftCredits, setDraftCredits] = createSignal(0)
  // What is left to draft with, once it is little enough that one draft can
  // take the balance below zero: the last call before the funds run out is
  // charged in full.
  const spendable = useDraftCredits()
  const fmtCost = useCreditCost("personal")
  const lowDraftCredits = () => {
    const credits = spendable()
    return credits !== undefined && credits < LOW_DRAFT_CREDITS
      ? { credits }
      : undefined
  }
  // Once the editor holds a workflow, what is typed is a change to it.
  const describingChange = () =>
    isEdit() || (!pendingQuestion() && specHasContent(recipeSpec()))
  const askSomethingElse = () => {
    const q = pendingQuestion()
    if (!q) return
    setPendingQuestion(null)
    setPrompt(q.request)
  }
  // A draft from a chat keeps "describe it" folded into "Change something…".
  const [reviseOpen, setReviseOpen] = createSignal(!!props.revisePrompt)
  const [toolsNotInTrace, setToolsNotInTrace] = createSignal(
    props.toolsNotInTrace ?? []
  )
  // Drafting can be cancelled and has a bounded wait.
  let genAttempt:
    | { abort: AbortController; stopped?: "cancelled" | "timeout" }
    | undefined
  const cancelGenerate = () => {
    if (!genAttempt || genAttempt.stopped) return
    genAttempt.stopped = "cancelled"
    genAttempt.abort.abort()
  }
  onCleanup(cancelGenerate)
  // The block of the outline a change is being made to, and the one the last
  // change was made to: said on the block, where the person is looking.
  const [pendingBlock, setPendingBlock] = createSignal<string | null>(null)
  const [changedBlock, setChangedBlock] = createSignal<string | null>(null)
  // A saved workflow Ditto has changed here, not yet saved.
  const [unsaved, setUnsaved] = createSignal(false)
  // The name a plan put in while its steps are still being written: nothing
  // the person typed, and taken back if there is no draft.
  let plannedName: { filled: string; before: string } | undefined
  const generate = () => runGenerate()
  // `edit` is a change made on the outline instead of typed in the box: a
  // described change to one part, or words typed straight into one.
  const runGenerate = async (edit?: OutlineEdit) => {
    const typed = edit
      ? "change" in edit
        ? edit.change.trim()
        : (edit.words.reason ?? edit.words.alertWhen ?? "").trim()
      : prompt().trim()
    const uid = user()?.uid
    if (!typed || !uid || generating()) return
    // The plan the change is made through: only while the steps are still the
    // ones it assembles into. After a step is changed by hand the plan would
    // put the old steps back, so the change is made to the steps as they are.
    const through = planNow()
    leftOut = undefined
    setChangedBlock(null)
    setPendingBlock(edit?.block ?? null)
    setOnOutline(!!edit)
    // An answer goes back with the request it answers; anything else is the
    // request itself. A change made on the outline is never an answer.
    const asked = edit ? null : pendingQuestion()
    const desc = asked ? asked.request : typed
    const clarifications = asked
      ? [...asked.answered, { question: asked.question, answer: typed }]
      : []
    // A chat draft is revised against the chat it came from ("…and email me
    // the result"), so the change is applied to what was done there rather
    // than a fresh workflow drafted from the change alone.
    const chat = fromChat() ? props.source : undefined
    // Otherwise, with a workflow already in the editor, send it: Ditto applies
    // the change to it instead of drafting a new workflow from the change text
    // alone.
    const current = chat ? null : recipeSpec()
    const change =
      current && specHasContent(current) ? currentForChange(current) : null
    const attempt: NonNullable<typeof genAttempt> = {
      abort: new AbortController(),
    }
    genAttempt = attempt
    const timer = setTimeout(() => {
      attempt.stopped ??= "timeout"
      attempt.abort.abort()
    }, DRAFT_TIMEOUT_MS)
    const stopped = new Promise<"stopped">((resolve) =>
      attempt.abort.signal.addEventListener("abort", () => resolve("stopped"), {
        once: true,
      })
    )
    setGenerating(true)
    setGenError("")
    setGenRefusal(null)
    setDeclined(false)
    setUnfinished(false)
    // What the last request could not do says nothing about this one.
    setUnmet([])
    setPlan(null)
    setFixedNotes([])
    setDraftCredits(0)
    // Every pass that answers says what it charged.
    let charged = 0
    // A new request is built in passes (plan, write, check). A change to the
    // workflow in the editor, or a redraft from a chat, is a single pass.
    const multipass = !change && !chat
    setChanging(!multipass)
    setStage(multipass ? "understand" : "write")
    const stale = () =>
      disposed || leaving() || submitting() || user()?.uid !== editorUserID
    // Set once there is a draft to show. The plan describes that draft, so it
    // goes away when the build ends any other way: an error, a question, a
    // refusal, Cancel or the time limit.
    let built = false
    // What the plan filled in ahead of the draft, to take back with it.
    let undoPlanFill: (() => void) | undefined
    // Every pass can be cancelled, and together they share the time limit.
    const signal = attempt.abort.signal
    const pass = <T,>(request: Promise<T>): Promise<T | "stopped"> =>
      Promise.race([request, stopped])
    const wasStopped = (reply: unknown): reply is "stopped" => {
      if (reply !== "stopped" && !attempt.stopped) return false
      if (attempt.stopped === "timeout")
        setGenError(t(msg("Couldn't draft a workflow — try again.")))
      return true
    }
    try {
      // A new request gets its plan first: in a couple of seconds the person
      // sees what Ditto will do, or its question, or what is missing, instead
      // of a spinner until every step is written. A change to an existing
      // workflow, or a redraft from a chat, has no plan of its own. A backend
      // without the plan endpoint just goes on to write the steps.
      if (multipass) {
        const planned = await pass(
          briefRecipe(uid, desc, { clarifications, signal })
        )
        if (stale() || wasStopped(planned)) return
        const brief = planned.ok
        if (brief) {
          setUnmet(brief.unmet)
          switch (briefOutcome(brief)) {
            case "question":
              setPendingQuestion({
                question: brief.question,
                request: desc,
                answered: clarifications,
              })
              setPrompt("")
              return
            case "declined":
              setPendingQuestion(null)
              if (asked) setPrompt(desc)
              setDeclined(true)
              return
          }
          // Only a plan to build is shown and used. An "ask" with no question
          // or a "decline" that names nothing gives the person nothing to act
          // on, so writing the steps decides instead: that pass asks, declines
          // or drafts in its own right.
          if (brief.outcome === "build") {
            setPlan(brief)
            const { cronExpr, runMode, name } = f
            // The request said when to run: fill it in, unless the person has
            // already chosen a schedule themselves. A schedule Ditto got wrong
            // is left out, so "When it runs" never holds one that cannot run.
            if (
              brief.cron &&
              !cronError(brief.cron) &&
              f.runMode === "manual"
            ) {
              set((s) => {
                s.cronExpr = brief.cron!
              })
              set((s) => {
                s.runMode = "cron"
              })
            }
            if (brief.name && !f.name.trim()) {
              plannedName = { filled: brief.name.trim(), before: name.trim() }
              set((s) => {
                s.name = brief.name!
              })
            }
            const before = { cronExpr, runMode, name }
            const after = {
              cronExpr:
                brief.cron && !cronError(brief.cron) && runMode === "manual"
                  ? brief.cron
                  : cronExpr,
              runMode:
                brief.cron && !cronError(brief.cron) && runMode === "manual"
                  ? "cron"
                  : runMode,
              name: brief.name && !name.trim() ? brief.name : name,
            }
            // Only what the person has not touched since goes back.
            undoPlanFill = () => {
              if (f.runMode === after.runMode && f.cronExpr === after.cronExpr)
                set((s) => {
                  s.runMode = before.runMode
                  s.cronExpr = before.cronExpr
                })
              if (f.name === after.name)
                set((s) => {
                  s.name = before.name
                })
            }
          }
        }
      }
      setStage("write")
      const res = await pass<
        Result<
          RecipeSynthesis & {
            toolsNotInTrace?: string[]
            suggestedSchedule?: SuggestedSchedule
          }
        >
      >(
        chat
          ? synthesizeRecipeFromThread(
              uid,
              {
                sessionId: chat.sessionId,
                pairIds: chat.pairIds,
                // This endpoint takes one request, so answers ride along in it.
                request: [
                  desc,
                  ...clarifications.map((c) => `${c.question} ${c.answer}`),
                ].join("\n"),
                entry: chatEntry(),
              },
              signal
            )
          : edit && "words" in edit && through
            ? replanRecipe(uid, through, edit.words, { signal })
            : synthesizeRecipe(uid, desc, {
                current: change?.current,
                // A workflow with a plan is changed through its plan.
                plan: through ?? undefined,
                about: edit && "change" in edit ? edit.about : undefined,
                clarifications,
                // A new workflow is checked as its own pass, so the person sees
                // it happen. A change is a single pass.
                skipCheck: multipass,
                signal,
              })
      )
      if (stale() || wasStopped(res)) return
      if (res.err || !res.ok) {
        const refusal = res.err && draftRefusal(res.err, t)
        setGenRefusal(refusal ?? null)
        setGenError(
          refusal
            ? `${refusal.title}. ${refusal.message}`
            : t(msg("Couldn't draft a workflow — try rephrasing."))
        )
        return
      }
      let reply = res.ok
      charged += reply.chargedCredits
      // The last pass: check the draft against the request. Ditto may hand
      // back a repaired draft; that is the one to show. A backend without the
      // check simply keeps the draft it built.
      if (multipass && reply.steps.length > 0) {
        setStage("check")
        const checked = await pass(
          checkRecipe(uid, desc, reply, { clarifications, signal })
        )
        if (stale() || wasStopped(checked)) return
        charged += checked.ok?.chargedCredits ?? 0
        if (checked.ok && checked.ok.steps.length > 0) {
          reply = checked.ok
          if (reply.repaired && reply.review) {
            // The plan shown was for the draft before the repair.
            setPlan(null)
            setFixedNotes([
              ...reply.review.limits,
              ...reply.review.missing,
              ...reply.review.overclaims,
            ])
          }
        }
      }
      setUnmet(reply.unmet ?? [])
      switch (outcomeOf(reply)) {
        case "question":
          setPendingQuestion({
            question: reply.question,
            request: desc,
            answered: clarifications,
          })
          setPrompt("")
          return
        case "declined":
          // Leave the request in the box so it can be reworded. Not what was
          // typed on the outline: a few words about one part are no request
          // on their own, and sending them from the box would lose the part
          // they were about.
          setPendingQuestion(null)
          if (asked) setPrompt(desc)
          setDeclined(true)
          return
        case "empty":
          setGenError(
            t(msg("The draft came back empty. Try describing it differently."))
          )
          return
      }
      built = true
      if (edit) setChangedBlock(edit.block)
      if (savedWorkflow()) setUnsaved(true)
      setKeptPlan(reply.assembled ? (reply.brief ?? null) : null)
      setPendingQuestion(null)
      // What is in the box was not what was just asked for.
      if (!edit) setPrompt("")
      setUnfinished(!reply.ok)
      const drafted = synthesisToWorkflowDraft(
        reply,
        f.name.trim() || t(msg("New workflow"))
      )
      // A step Ditto kept is still the same step: it keeps its id, its model
      // and its pre-authorized tools (plus any the draft says it now needs).
      const kept = reply.steps.map((s) => identityFor(s, change?.identity))
      const d: WorkflowDraft = {
        ...drafted,
        spec: {
          ...drafted.spec,
          steps: drafted.spec.steps.map((s, i) => ({
            ...s,
            id: kept[i]?.id,
            model: kept[i]?.model,
            autoApproveTools: autoApproveFor(s.autoApproveTools, kept[i]),
            ...kept[i]?.limits,
          })),
        },
        steps: drafted.steps.map((s, i) => ({
          ...s,
          backendId: kept[i]?.id,
          model: kept[i]?.model,
          autoApproveTools: autoApproveFor(s.autoApproveTools, kept[i]),
          limits: kept[i]?.limits,
        })),
      }
      rememberDraft(d, untrack(recipeSpec), reply.brief?.task ?? plan()?.task)
      // Keep the user's name if they've already set one; otherwise adopt the
      // drafted name.
      if (reply.name.trim() && !f.name.trim())
        set((s) => {
          s.name = d.name
        })
      if (chat) {
        setToolsNotInTrace(reply.toolsNotInTrace ?? [])
        applySuggestedSchedule(reply.suggestedSchedule)
        // Fold "Change something…" away, unless it has something to say
        // about this draft.
        if (reply.ok && !reply.unmet?.length) setReviseOpen(false)
      }
      // Route into whichever surface is active.
      if (advanced()) {
        const h = advHandle()
        const spec = withDescription(d.spec)
        if (h) h.load(spec)
        else goAdvanced(spec)
        queueMicrotask(() => outline.adopt(reply.outline))
        return
      }
      if (d.needsGraph) {
        goAdvanced(withDescription(d.spec))
        queueMicrotask(() => outline.adopt(reply.outline))
        return
      }
      // Linear draft in simple mode → fill the step list (and the things that
      // change each time) right here.
      set((s) => {
        s.inputs = toEditorInputs(d.spec.inputSchema)
      })
      set((s) => {
        s.steps = toWFSteps(d.steps)
      })
      setRemovedSteps([])
      setDescription(draftDescription(d.spec.description))
      queueMicrotask(() => outline.adopt(reply.outline))
    } catch {
      if (!attempt.stopped)
        setGenError(t(msg("Couldn't draft a workflow — try again.")))
    } finally {
      clearTimeout(timer)
      if (genAttempt === attempt) genAttempt = undefined
      // A draft that failed or was refused can have been charged too.
      void queryClient.invalidateQueries({ queryKey: userQueryKey(uid) })
      void queryClient.invalidateQueries({
        queryKey: ["billingResources", uid],
      })
      if (!disposed) {
        setDraftCredits(charged)
        setGenerating(false)
        setPendingBlock(null)
        setStage(null)
        // No draft: the plan goes, and so do the name and schedule it filled
        // in, so a build that was stopped or failed changes nothing.
        if (!built) {
          setPlan(null)
          undoPlanFill?.()
        }
        plannedName = undefined
      }
    }
  }
  // synthesize-from-thread only knows the chat entries.
  const chatEntry = () =>
    props.entry === "chip" ||
    props.entry === "details_row" ||
    props.entry === "chat_menu"
      ? props.entry
      : undefined

  const addStep = () =>
    set((s) => {
      s.steps.push(blankStep())
    })
  // Steps the person removed that had something in them, newest last, each
  // with the ids of the steps that were above it. The newest is offered back
  // where it was, for as long as these are still the same steps.
  interface RemovedStep {
    step: WFStep
    title: string
    above: number[]
  }
  const [removedSteps, setRemovedSteps] = createSignal<RemovedStep[]>([])
  const lastRemoved = createMemo(() => removedSteps().at(-1))
  // How many of the steps on screen the removed one comes after.
  const removedAt = createMemo(() => {
    const above = lastRemoved()?.above ?? []
    return f.steps.findLastIndex((s) => above.includes(s.id)) + 1
  })
  let addStepEl: HTMLButtonElement | undefined
  let undoRemoveEl: HTMLButtonElement | undefined
  const removeStep = (id: number, title: string, event: MouseEvent) => {
    const at = f.steps.findIndex((s) => s.id === id)
    if (at < 0 || f.steps.length < 2) return
    const step = snapshot(f.steps[at])
    const worthKeeping =
      step.type === "ask" || !!step.goal.trim() || !!step.script.trim()
    const above = f.steps.slice(0, at).map((s) => s.id)
    if (worthKeeping) setRemovedSteps((all) => [...all, { step, title, above }])
    set((s) => {
      s.steps = s.steps.filter((x) => x.id !== id)
    })
    // With only blank steps left the list would fold, and hide Undo.
    setStepsOpen(true)
    // The pressed button goes with its step.
    flush()
    moveFocusFromPressed(event, {
      control: worthKeeping ? undoRemoveEl : addStepEl,
    })
  }
  const undoRemoveStep = (event: MouseEvent) => {
    const removed = untrack(lastRemoved)
    if (!removed) return
    const at = untrack(removedAt)
    set((s) => {
      s.steps.splice(at, 0, { ...removed.step })
    })
    setRemovedSteps((all) => all.slice(0, -1))
    flush()
    moveFocusFromPressed(event, {
      control: document.getElementById(`wf-step-remove-${removed.step.id}`),
    })
  }
  const removedStepNotice = () => (
    <div
      class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"
      data-testid="workflow-step-removed"
    >
      <span id="wf-step-removed" class="min-w-0 break-words">
        {t(msg("Removed {{name}}"), { name: lastRemoved()?.title ?? "" })}
      </span>
      <TextAction
        ref={(el: HTMLButtonElement) => {
          undoRemoveEl = el
        }}
        aria-describedby="wf-step-removed"
        onClick={undoRemoveStep}
      >
        <T>Undo</T>
      </TextAction>
    </div>
  )
  const setStep = (id: number, patch: Partial<WFStep>) =>
    set((s) => {
      const step = s.steps.find((x) => x.id === id)
      if (step) Object.assign(step, patch)
    })

  // ---- Tools a step runs on its own ---------------------------------------
  // A step's autoApproveTools run without stopping to ask. Taking one back
  // means the step stops at that call and waits for the person.
  const askBefore = (step: WFStep, tool: string) => {
    const current = step.autoApproveTools ?? []
    setStep(step.id, {
      autoApproveTools: current.filter((x) => x !== tool),
      askFirst: [...(step.askFirst ?? []), tool],
      autoRunBefore: step.autoRunBefore ?? [...current],
    })
  }
  const undoAskBefore = (step: WFStep) =>
    setStep(step.id, {
      autoApproveTools: step.autoRunBefore ?? step.autoApproveTools,
      askFirst: undefined,
      autoRunBefore: undefined,
    })
  const toolPhrases = (tools: string[]) =>
    tools.map((name) => toolAction(name, t)).join(", ")
  const abilities = (tools: string[]) =>
    abilityList(
      tools.map((name) => toolAbility(name, t)),
      t
    )
  // A code step can't stop to ask, so a tool taken back from it that it
  // still calls is one it can no longer use: that blocks Create.
  const cantAsk = (step: WFStep): string[] => {
    if (step.type !== "script" || !step.askFirst?.length) return []
    const calls = scriptToolCalls(step.script)
    return step.askFirst.filter((tool) => calls.includes(tool))
  }
  const cantAskSentence = (step: WFStep, n: number, own: boolean) =>
    own
      ? t(
          msg(
            "This step can't stop to ask. Without this, it can't {{abilities}}."
          ),
          {
            abilities: abilities(cantAsk(step)),
          }
        )
      : t(
          msg(
            "Step {{n}} can't stop to ask. Without this, it can't {{abilities}}."
          ),
          {
            n,
            abilities: abilities(cantAsk(step)),
          }
        )

  // A refusal about approvals, on the step it is about (see
  // workflowRefusal.ts): the tools to allow there, and the backend's own
  // words for "Copy details".
  const [needsOk, setNeedsOk] = createSignal<{
    stepId: number
    tools: string[]
    error: unknown
    raw: string
  } | null>(null)
  const needsOkSentence = (n: number, tools: string[]) =>
    t(msg("Step {{n}} needs your OK to {{abilities}}."), {
      n,
      abilities: abilities(tools),
    })
  const allow = (step: WFStep, tools: string[]) => {
    const current = step.autoApproveTools ?? []
    setStep(step.id, {
      autoApproveTools: [
        ...current,
        ...tools.filter((x) => !current.includes(x)),
      ],
      askFirst: step.askFirst?.filter((x) => !tools.includes(x)),
    })
    setNeedsOk(null)
    setServerError("")
  }
  const copyRefusalDetails = async (error: unknown, raw: string) => {
    const details = `${formatErrorDetails(
      toUserFacingError(error, t, {
        operation: t(msg("Couldn't create the workflow")),
      }),
      { where: t(msg("Workflows › Review")) }
    )}\nDetail: ${raw}`
    if (await copyTextToClipboard(details))
      toast.success(t(msg("Error details copied")))
  }
  // Every tool the workflow will run without asking, in either editor.
  const autoRunTools = createMemo((): string[] => {
    const steps: { autoApproveTools?: string[] }[] = advanced()
      ? (advHandle()?.spec().steps ?? [])
      : f.steps
    return [...new Set(steps.flatMap((s) => s.autoApproveTools ?? []))]
  })

  // ---- Things that change each time --------------------------------------
  const setInput = (id: number, patch: Partial<EditorInput>) =>
    set((s) => {
      const input = s.inputs.find((x) => x.id === id)
      if (input) Object.assign(input, patch)
    })
  const addInput = () =>
    set((s) => {
      s.inputs.push(blankEditorInput(nextInputId++))
    })
  const removeInput = (id: number) =>
    set((s) => {
      s.inputs = s.inputs.filter((x) => x.id !== id)
    })
  // The Name field edits the label. The machine name of an input that was
  // never saved follows it: letter by letter the first time, and after that
  // when the person leaves the field, together with the steps that read it.
  // A saved input keeps its name, so nothing that calls the workflow breaks.
  const renameInput = (id: number, label: string) => {
    const input = f.inputs.find((x) => x.id === id)
    if (!input) return
    const others = f.inputs.filter((x) => x.id !== id).map((o) => o.name)
    setInput(id, relabelInput(input, label, others))
  }
  // The person finished typing a name. Every unsaved input is looked at: one
  // that had to be "topic_2" can be "topic" once the other Topic is Subject.
  const settleInputNames = () => {
    const renamed: [from: string, to: string][] = []
    const removed = removedSteps()
    set((s) => {
      for (const input of s.inputs) {
        if (input.nameFixed || !input.name || !input.label.trim()) continue
        input.nameSettled = true
        const from = input.name
        const to = inputNameFromLabel(
          input.label,
          s.inputs.filter((x) => x.id !== input.id).map((x) => x.name)
        )
        if (to === from) continue
        const patches = s.steps.map((step) => renameInputRefs(step, from, to))
        // One that Undo can bring back has to be able to follow too.
        const undoable = removed.every((r) => renameInputRefs(r.step, from, to))
        if (!undoable || patches.includes(null)) continue
        s.steps.forEach((step, k) => {
          if (stepUsesInput(step, from)) Object.assign(step, patches[k])
        })
        input.name = to
        renamed.push([from, to])
      }
    })
    if (!renamed.length) return
    // A removed step that Undo can bring back, and a value typed for a try,
    // go by the same name.
    setRemovedSteps((all) =>
      all.map((r) => ({
        ...r,
        step: renamed.reduce(
          (step, [from, to]) => ({
            ...step,
            ...renameInputRefs(step, from, to),
          }),
          r.step
        ),
      }))
    )
    setTryValues((values) =>
      renamed.reduce((all, [from, to]) => {
        if (!(from in all)) return all
        const { [from]: value, ...rest } = all
        return { ...rest, [to]: value }
      }, values)
    )
  }
  const fixInputName = (id: number) => {
    const input = f.inputs.find((x) => x.id === id)
    if (input && input.name && !input.nameFixed)
      setInput(id, { nameFixed: true })
  }
  const setInputShape = (id: number, shape: InputShape) => {
    const input = f.inputs.find((x) => x.id === id)
    if (!input) return
    const { type, kind } = shapeTypeAndKind(shape)
    // A different kind reads the usual value afresh. Yes/no, a choice and a
    // date have no text to fix, so a value that does not fit starts over
    // rather than hiding behind the picker.
    const fits = parseDefault(type, input.defaultText).ok
    const startsOver =
      (type === "boolean" && !fits) ||
      shapeHasChoices(shape) ||
      shape === "date"
    setInput(id, {
      type,
      kind,
      answerEdited: true,
      defaultEdited: true,
      ...(startsOver ? { defaultText: "" } : {}),
    })
  }
  const setInputOptions = (id: number, optionsText: string) =>
    setInput(id, { optionsText, answerEdited: true })
  const setInputAllowOther = (id: number, allowOther: boolean) =>
    setInput(id, { allowOther, answerEdited: true })
  const setInputDefault = (id: number, defaultText: string) =>
    setInput(id, { defaultText, defaultEdited: true })
  const inputIssues = createMemo(() => inputProblems(f.inputs))
  // The step numbers (1-based) reading an input.
  const stepsUsing = (input: EditorInput): number[] =>
    f.steps.flatMap((s, i) => (stepUsesInput(s, input.name) ? [i + 1] : []))
  const namedInputs = () => f.inputs.filter((i) => i.name && i.label.trim())
  const inputLabelsFor = (s: WFStep) =>
    f.inputs
      .filter((i) => stepUsesInput(s, i.name))
      .map((i) => {
        const label = i.label.trim() || humanizeInputName(i.name)
        // Shown under the step's text, which has the name it was saved with:
        // say which one is which when that is not what its label says.
        return inputNameFromLabel(label) === i.name
          ? label
          : `${label} (inputs.${i.name})`
      })
  const missingInputsFor = (s: WFStep) =>
    unknownInputRefs(
      s,
      f.inputs.map((i) => i.name)
    ).map(humanizeInputName)

  // "Insert an input": the reference the runner actually resolves, at the
  // caret. An AI goal names it (`inputs.topic`, read off the inputs the runner
  // appends to the goal); code reads it (`context.inputs.topic`). A step that
  // picks what it reads (inputMapping) also gets `inputs` added to that list.
  const goalFields = new Map<number, HTMLTextAreaElement>()
  const [insertOpen, setInsertOpen] = createSignal<number | null>(null)
  const insertInput = (step: WFStep, input: EditorInput) => {
    const field = goalFields.get(step.id)
    const isCode = step.type === "script"
    const text = isCode ? step.script : step.goal
    const start = field?.selectionStart ?? text.length
    const end = field?.selectionEnd ?? text.length
    // A step reads it now, so its name no longer changes on its own.
    if (!input.nameSettled) setInput(input.id, { nameSettled: true })
    const token = `${isCode ? "context." : ""}inputs.${input.name}`
    const next = insertToken(text, start, end, token)
    setStep(step.id, {
      ...(isCode ? { script: next.text } : { goal: next.text }),
      inputMapping: exposeInputs(step.inputMapping),
      open: true,
    })
    setInsertOpen(null)
    queueMicrotask(() => {
      if (!field) return
      field.focus()
      field.setSelectionRange(next.caret, next.caret)
    })
  }

  // The save went through, and the backend found a risk worth saying at once:
  // a decision that reads the triggering event can choose a path that acts
  // without asking. The workflow's page keeps showing it.
  const warnIfSteerable = (
    warnings: { kind: string; message: string }[] | null | undefined
  ) => {
    const steerable = (warnings ?? []).filter(
      (w) => w.kind === WARNING_DECISION_EVENT_AUTO_APPROVE
    )
    if (steerable.length === 0) return
    toast.warning(
      t(
        msg(
          "Saved. The event that starts this workflow can steer a decision into acting without asking."
        )
      ),
      { description: steerable[0].message }
    )
  }

  const stepFilled = (s: WFStep) =>
    s.type === "ask"
      ? (s.control?.questions?.length ?? 0) > 0
      : s.type === "agentic"
        ? s.goal.trim() !== ""
        : s.script.trim() !== ""

  // A guide: instead of running on its own, the workflow is instructions
  // Ditto follows with the person in a chat. Only a workflow that is one AI
  // step can be one, and only while it is that; it has no schedule.
  const [wantsChat, setWantsChat] = createSignal(props.seedRunsInChat === true)
  const canRunInChat = () =>
    !advanced() && f.steps.length === 1 && f.steps[0].type === "agentic"
  const inChat = () => wantsChat() && canRunInChat() && f.runMode === "manual"

  // Build the persisted step flow from the editor's simple steps. outputKey lets
  // later steps read earlier results; the runner threads them automatically.
  const toRecipeSpec = (): RecipeWriteSpec => ({
    name: f.name.trim(),
    // Always said, so turning it off is saved too.
    runsInChat: inChat(),
    // Not shown here, so sent back as it stands: an update writes whatever
    // description it is given, and leaving it out cleared the workflow's.
    // One the steps have moved on from is left out for just that reason.
    description: standingDescription(),
    status: "active",
    // Identity and the settings this editor does not expose are carried
    // through by simpleStepsToSpec, so a simple edit cannot recreate a step,
    // strip its pre-authorized tools, reset its pinned model, or rename its
    // outputKey or drop its inputMapping.
    steps: simpleStepsToSpec(f.steps.map((s) => ({ ...s, name: stepName(s) }))),
    edges: [],
    // Untouched inputs go back exactly as loaded (see editorInputsToSchema).
    inputSchema: editorInputsToSchema(f.inputs),
  })

  // The recipe spec to persist: the graph editor's live spec when advanced (with
  // the name WorkflowEditor owns), else the simple step flow. Null while the
  // embedded editor is mounting and hasn't reported its handle yet.
  // The schedule a draft's plan carries: the one chosen here, "" for "Only
  // when I start it". A schedule that cannot run (still being typed) is not
  // stored: the plan keeps the last one that could.
  const draftCron = (p: WorkflowPlan): string => {
    if (f.runMode !== "cron") return ""
    if (!cronError(f.cronExpr)) return f.cronExpr
    return typeof p.cron === "string" ? p.cron : ""
  }

  const recipeSpec = (): RecipeWriteSpec | null => {
    let spec: RecipeWriteSpec
    if (advanced()) {
      const h = advHandle()
      if (!h) return null
      spec = { ...h.spec(), name: f.name.trim() }
    } else spec = toRecipeSpec()
    // The source is written on create only, and the first write may be the
    // draft autosave (Create then promotes that row), so every spec carries it.
    // The plan goes with every save. The backend keeps it only while it still
    // assembles into these steps, so a step changed by hand quietly drops it.
    const p = keptPlan()
    if (p) {
      // A draft has no schedule row until it is created, so the plan carries
      // the repeating schedule chosen here: reopening the draft restores it,
      // and "Only when I start it" stays chosen too.
      const unsaved = !isEdit() || continuing()
      spec = {
        ...spec,
        plan: unsaved ? { ...p, cron: draftCron(p) } : p,
      }
    }
    const chosenOwner = owner()
    const chosenRouting = outputRouting()
    const chosenOwnerAgentId = chosenOwner?.agentId?.trim() || ""
    const { owner: _legacyOwner, ...cleanSpec } = spec
    spec = cleanSpec
    if (chosenOwnerAgentId) {
      spec = { ...spec, ownerAgentId: chosenOwnerAgentId }
    }
    if (chosenRouting) spec = { ...spec, outputRouting: chosenRouting }
    return props.source && !isEdit() ? { ...spec, source: props.source } : spec
  }

  // The workflow as sentences (see WorkflowOutline). While Ditto builds, it is
  // the outline of the plan; after that, of the steps in the editor.
  const outline = useWorkflowOutline({
    userId: () => user()?.uid,
    spec: recipeSpec,
    planned: () => (generating() ? (plan()?.outline ?? []) : []),
  })
  // With an outline to read, the step list is detail: it folds away behind
  // "More options". It opens by itself whenever a step has something to say
  // that the outline does not: a tool that needs an OK, a draft Ditto could
  // not finish, or a tool the chat it came from never used.
  // A saved workflow opens on the outline of its plan.
  onSettled(() => {
    if (props.seedPlan) outline.adopt(props.seedPlan.outline)
  })
  // What the workflow does in one sentence: the plan's, which a change made
  // through the plan rewrites and a saved workflow brings back with it.
  // Not once the steps have moved on from it.
  const taskSentence = () => {
    const kept = keptPlan()?.task
    const task = kept?.trim() ? kept : (plan()?.task ?? "")
    return sentenceStands(dittoWords(), task, recipeSpec()?.steps ?? [])
      ? task
      : ""
  }
  // The plan, while it still says what the steps do (see runGenerate).
  function planNow(): WorkflowPlan | null {
    return outline.fromPlan() ? keptPlan() : null
  }
  // The highlighted parts can be changed while the plan stands. After a step
  // is changed by hand they are only read, and the page says why.
  const outlineEditable = () => !!planNow() && !fromChat()
  const handEdited = () =>
    !!keptPlan() && !fromChat() && !generating() && !outline.fromPlan()
  const [stepsOpen, setStepsOpen] = createSignal(false)
  // A blank new workflow leads with "describe it": building the steps by hand
  // is there, one tap away, for the people who want it.
  const blank = () => {
    if (isEdit() || fromChat() || advanced() || props.seedSteps?.length)
      return false
    const spec = recipeSpec()
    return !spec || !specHasContent(spec)
  }
  // Nothing but "describe it" (and the way to the steps) until there is a
  // workflow: a name, a schedule and Create are about one that exists.
  const bare = () => blank() && !stepsOpen() && !generating()
  // While the first outline is on its way the steps are folded already, so the
  // page opens the way it will stay. They unfold if there is no outline.
  const stepsFoldable = () =>
    outline.blocks().length > 0 || outline.pending() || blank()
  // Steps someone is working in stay open, whatever arrives or is resolved
  // meanwhile: folding them would take the field away mid-word.
  const keepStepsOpen = () => {
    if (!stepsFolded()) setStepsOpen(true)
  }
  // Things that change each time that are set (or need attention) are always
  // on the page.
  const inputsShown = () =>
    f.inputs.length > 0 || inputIssues().length > 0 || unanswerable().length > 0
  const stepsFolded = () =>
    stepsFoldable() &&
    !stepsOpen() &&
    !needsOk() &&
    !unfinished() &&
    toolsNotInTrace().length === 0

  // Where the draft went beyond the chat it came from, in plain words, on
  // the step that does it. A tool no step can be pinned to (the graph
  // editor, or an AI step free to pick) is named under the title instead.
  const stepCalls = (s: WFStep, tool: string) =>
    !!s.allowedTools?.includes(tool) ||
    !!s.autoApproveTools?.includes(tool) ||
    (s.type === "script" && scriptToolCalls(s.script).includes(tool))
  const extraToolsFor = (s: WFStep) =>
    advanced() ? [] : toolsNotInTrace().filter((tool) => stepCalls(s, tool))
  const toolsNotInTraceLine = () => {
    const tools = toolsNotInTrace().filter(
      (tool) => advanced() || !f.steps.some((s) => stepCalls(s, tool))
    )
    if (!tools.length) return ""
    return t(msg("Your chat didn't do this: {{tools}}"), {
      tools: toolPhrases(tools),
    })
  }

  const normalizedCronLimits = () => ({
    maxRuns:
      f.runMode === "cron"
        ? Math.max(0, Math.floor(Number(f.maxRuns) || 0))
        : 0,
    // Left alone, it goes back exactly as it came (see runAt in scheduleSpec).
    expiresAt: keepsSavedEnd()
      ? (props.existing?.keepAutomation?.expiresAt ??
        new Date(f.expiresAt).toISOString())
      : f.runMode === "cron" && f.expiresAt
        ? new Date(f.expiresAt).toISOString()
        : null,
  })

  // What a schedule goes back with besides the fields here. For a workflow
  // kept as a new one it is a new schedule: in that workflow's space, and
  // still paused if it was.
  const keptSchedule = (): AutomationWriteSpec | undefined => {
    const keep = props.existing?.keepAutomation
    if (!asNew() || !keep) return keep
    return {
      ...keep,
      kgId: undefined,
      ...(props.existing?.schedulePaused ? { enabled: false } : {}),
    }
  }

  const scheduleSpec = (
    recipeId: string,
    recipeKgId?: string,
    keep = keptSchedule()
  ): AutomationWriteSpec => {
    const limits = normalizedCronLimits()
    return {
      // Preserve the existing schedule row's advanced settings, then override
      // the fields this editor owns.
      ...keep,
      kgId:
        keep?.kgId ?? recipeKgId ?? props.existing?.kgId ?? activeGraph().kgID,
      name: f.name.trim(),
      executionMode: "recipe",
      recipeId,
      goal: "",
      script: "",
      triggerType:
        f.runMode === "event"
          ? "event"
          : f.runMode === "once"
            ? "once"
            : "cron",
      cronExpr: f.runMode === "cron" ? f.cronExpr : "",
      // A time left alone goes back exactly as it came: the field has no
      // seconds, and the backend takes a passed time only if it is the same.
      runAt: keepsSavedRun()
        ? (keep?.runAt ?? new Date(f.runAt).toISOString())
        : f.runMode === "once" && f.runAt
          ? new Date(f.runAt).toISOString()
          : null,
      // A one-time run is turned off once it has run. A new schedule in its
      // place has to turn it on again, or it would never start.
      ...(savedRunAt && hasPassed(savedRunAt) && !keepsSavedRun()
        ? { enabled: true }
        : {}),
      timezone: f.timezone,
      ...(f.runMode === "cron"
        ? { maxRuns: limits.maxRuns, expiresAt: limits.expiresAt }
        : keep?.triggerType === "cron"
          ? { maxRuns: 0, expiresAt: null }
          : {}),
    }
  }

  // The schedule's own key: the review's key plus what was asked for, so the
  // same schedule sent twice is one, and a changed one is a new request.
  const scheduleKey = (key: string) => {
    const limits = normalizedCronLimits()
    return `${key}:${f.runMode}:${f.runMode === "cron" ? f.cronExpr : f.runAt}:${f.timezone}:${limits.maxRuns}:${limits.expiresAt ?? ""}`
  }

  const validationError = (): string | null => {
    if (!f.name.trim()) return t(msg("Give your workflow a name."))
    if (f.runMode === "once" && !f.runAt) return t(msg("Pick a time to run."))
    const missing = f.runMode === "cron" && missingFromSchedule(f.cronExpr)
    if (missing) return t(missing)
    if (advanced()) return advHandle()?.validationError() ?? null
    const problem = inputIssues()[0]
    if (problem?.kind === "unnamed") return t(msg("Give each input a name."))
    if (problem?.kind === "duplicate")
      return t(
        msg(
          "Two inputs are both called “{{name}}”. Give each one its own name."
        ),
        { name: problem.label }
      )
    if (problem?.kind === "noChoices")
      return t(msg("Add at least one choice for “{{name}}”."), {
        name: problem.label,
      })
    if (problem?.kind === "badDefault")
      return problem.type === "number"
        ? t(msg("The usual value for “{{name}}” needs to be a number."), {
            name: problem.label,
          })
        : problem.type === "array"
          ? t(
              msg(
                "The usual value for “{{name}}” needs to be a list, separated by commas."
              ),
              { name: problem.label }
            )
          : t(msg("The usual value for “{{name}}” doesn't fit its kind."), {
              name: problem.label,
            })
    if (!f.steps.every(stepFilled))
      return t(msg("Every step needs a goal or some code."))
    const stuck = f.steps.findIndex((s) => cantAsk(s).length > 0)
    if (stuck >= 0) return cantAskSentence(f.steps[stuck], stuck + 1, false)
    return null
  }

  // ---- A scheduled run can't ask ---------------------------------------------
  // Nobody is there to fill a value in on a scheduled run, so a needed input
  // with no usual value would stop every one of them. Create waits, and the
  // input says why and what to do.
  const scheduled = () => f.runMode !== "manual"
  const unanswerable = createMemo((): InputParam[] => {
    if (!scheduled()) return []
    const spec = recipeSpec()
    return spec ? missingUsualValues(spec.inputSchema) : []
  })
  // What keeps Create (not a try) waiting.
  const createError = (): string | null => {
    const invalid = validationError()
    if (invalid) return invalid
    if (needsLaterTime()) return t(msg("Pick a time in the future."))
    if (runLimitInvalid()) return runLimitMessage()
    if (needsLaterEnd()) return t(msg("Pick an end time in the future."))
    if (!inChat() && !isWorkflowRoutingValid(outputRouting())) {
      return t(msg("Enter a chat thread ID for output delivery."))
    }
    const first = unanswerable()[0]
    if (!first) return null
    return advanced()
      ? t(
          msg(
            "A scheduled run can't ask for “{{name}}”. Add a usual value, or run it only when you start it."
          ),
          { name: inputLabel(first) }
        )
      : t(msg("“{{name}}” needs a usual value before this can be scheduled."), {
          name: inputLabel(first),
        })
  }

  // ---- Trying it once -------------------------------------------------------
  // A try only ever starts from a tap ("Try it once", "Try again"): it runs a
  // workflow the person hasn't agreed to yet, with real reads. Opening a draft
  // never starts one, and neither does editing it. Create never waits for one.
  // Trying is offered to everyone. It is hidden only once a backend has
  // answered that it cannot try workflows (one older than this app).
  const rehearsal = useWorkflowRehearsal()
  const tryAvailable = () => rehearsal.phase() !== "unavailable"
  // A fix the person took ("Use fix"), with the draft as it was for Undo.
  // `changed` marks the steps it touched.
  interface UsedFix {
    note: string
    changed: number[]
    originalKey: string
    before: {
      inputs: EditorInput[]
      steps: WFStep[]
      advanced: boolean
      advSpec: RecipeWriteSpec | null
      description: string | undefined
      graphOpenedOnChange: boolean
    }
  }
  const [usedFix, setUsedFix] = createSignal<UsedFix | null>(null)
  const currentKey = createMemo(() => {
    const spec = recipeSpec()
    return spec ? rehearsalKey(spec) : ""
  })
  // Everything said about a try is about the draft that is on screen. When a
  // fix came back and hasn't been taken, that is the first try; the result's
  // own status, steps, held and limits are the fixed draft's (see fixTry).
  const reportsFirstTry = () => {
    const r = rehearsal.result()
    return !!r?.repairedSpec && !!r.firstTry && !usedFix()
  }
  const shownTry = () => {
    const r = rehearsal.result()
    return reportsFirstTry() ? r!.firstTry! : r
  }
  // What each block of the outline came back with, once the workflow as it
  // stands has been tried. A change since the try says nothing about it.
  const triedResult = createMemo(() => {
    const r = shownTry()
    if (!r || rehearsal.phase() !== "done") return undefined
    if (rehearsal.triedKey() !== currentKey()) return undefined
    const names = (recipeSpec()?.steps ?? []).map((s) => s.name ?? "")
    return (block: OutlineBlock) => blockResult(block, r, names)
  })
  // Values typed for this try only, for needed inputs with no usual value.
  const [tryValues, setTryValues] = createSignal<Record<string, string>>({})
  const tryNeeds = createMemo((): TryNeed[] => {
    const spec = recipeSpec()
    if (!spec) return []
    return missingUsualValues(spec.inputSchema).map((p) => ({
      name: p.name,
      label: inputLabel(p),
      type: p.type,
      value: tryValues()[p.name] ?? "",
    }))
  })
  const tryRun = () => {
    const spec = recipeSpec()
    return spec ? tryInputs(spec.inputSchema, tryValues()) : undefined
  }
  const canTry = () =>
    !!recipeSpec() && !validationError() && !saving() && !!tryRun()?.ok
  // The needed inputs a try still waits for: no value yet, or one that
  // doesn't fit. Their fields are near the top of the editor.
  const tryMissing = createMemo(() => {
    const run = tryRun()
    return run && !run.ok ? run.missing : []
  })
  const tryNow = () => {
    const spec = recipeSpec()
    const run = tryRun()
    if (!spec || validationError() || !run?.ok) return
    const {
      source: _source,
      idempotencyKey: _key,
      entry: _entry,
      scheduled: _scheduled,
      ...body
    } = spec
    setUsedFix(null)
    trackWorkflow({ action: "try_started" })
    rehearsal.start(
      {
        spec: { ...body, status: "active" },
        inputs: run.inputs,
        source: props.source,
      },
      rehearsalKey(spec)
    )
  }

  // The steps as either editor holds them, for comparing with a fix.
  const comparableSteps = () =>
    advanced()
      ? (advHandle()?.spec().steps ?? [])
      : f.steps.map((s) => ({ ...s, name: stepName(s), kind: s.type }))

  // A fix Ditto found for the draft on screen. It is an offer: nothing here
  // applies it. It is only offered for the very draft that was tried (never
  // over the person's edits), and never when it would let the workflow use a
  // tool or skip an approval the draft didn't have.
  interface OfferedFix {
    note: string
    draft: WorkflowDraft
    changes: string[]
    changed: number[]
  }
  const offeredFix = createMemo((): OfferedFix | null => {
    const r = rehearsal.result()
    if (!r?.repairedSpec || usedFix()) return null
    if (rehearsal.triedKey() !== currentKey()) return null
    const d = repairedDraft(
      r.repairedSpec,
      f.name.trim() || t(msg("New workflow"))
    )
    if (!d) return null
    const before = comparableSteps()
    const after =
      d.needsGraph || advanced()
        ? d.spec.steps
        : d.steps.map((step) => ({ ...step, kind: step.type }))
    if (repairWidensAuthority(before, after)) return null
    return {
      note: r.repairNote,
      draft: d,
      changes: repairChanges(before, after, t),
      changed: changedStepIndexes(before, after),
    }
  })

  const copySteps = (steps: WFStep[]): WFStep[] => steps.map((s) => ({ ...s }))
  const useFix = () => {
    const fix = untrack(offeredFix)
    if (!fix) return
    const originalKey = untrack(currentKey)
    const graph = untrack(advanced)
    const before = {
      inputs: f.inputs.map((x) => ({ ...x })),
      steps: copySteps(f.steps),
      advanced: graph,
      advSpec: graph ? (advHandle()?.spec() ?? null) : null,
      description: untrack(description),
      graphOpenedOnChange,
    }
    rememberDraft(fix.draft, untrack(recipeSpec))
    if (fix.draft.needsGraph || graph) {
      const h = advHandle()
      const spec = withDescription(fix.draft.spec)
      if (h && graph) h.load(spec)
      else goAdvanced(spec)
    } else {
      set((s) => {
        s.inputs = toEditorInputs(fix.draft.spec.inputSchema)
      })
      set((s) => {
        s.steps = toWFSteps(fix.draft.steps)
      })
      setRemovedSteps([])
      setDescription(draftDescription(fix.draft.spec.description))
    }
    setUsedFix({ note: fix.note, changed: fix.changed, originalKey, before })
    trackWorkflow({ action: "repair_used" })
    // The draft on screen is now the one the second try ran.
    queueMicrotask(() => rehearsal.adopt(currentKey()))
  }
  const undoFix = () => {
    const used = usedFix()
    if (!used) return
    const { before } = used
    set((s) => {
      s.inputs = before.inputs
    })
    set((s) => {
      s.steps = before.steps
    })
    setRemovedSteps([])
    setDescription(before.description)
    if (before.advanced && before.advSpec) {
      const h = advanced() ? advHandle() : null
      if (h) h.load(before.advSpec)
      else goAdvanced(before.advSpec)
    } else {
      // The draft was in the simple editor, so the graph goes with the fix.
      closeGraph()
      graphOpenedOnChange = before.graphOpenedOnChange
    }
    setUsedFix(null)
    trackWorkflow({ action: "repair_undone" })
    // Back on the draft the first try ran; the fix is on offer again.
    queueMicrotask(() => rehearsal.adopt(used.originalKey))
  }
  const stepChanged = (i: number) => !!usedFix()?.changed.includes(i)

  const verdict = (status: string): RehearsalView["status"] =>
    status === "running" ||
    status === "passed" ||
    status === "partial" ||
    status === "failed"
      ? status
      : "partial"
  const tryView = createMemo((): RehearsalView | undefined => {
    const r = shownTry()
    return r
      ? { status: verdict(r.status), summary: r.summary, steps: r.steps }
      : undefined
  })
  // What the fix on offer did when Ditto tried it, for "Show what happened".
  const fixTry = () => {
    const r = rehearsal.result()
    return r && reportsFirstTry() && offeredFix()
      ? { summary: r.summary, steps: r.steps }
      : undefined
  }
  const tryStale = () =>
    !!rehearsal.triedKey() && rehearsal.triedKey() !== currentKey()
  // Try comes first on a new, complete workflow that has not been tried as it
  // now stands: "Try it" is then the main action and Create the quiet one.
  // Once this draft has been tried, or the workflow exists, Create leads.
  // A try can be started: nothing is running, and the workflow as it stands
  // has not been tried. A guide has nothing to try: it is a conversation,
  // not steps that run on their own.
  const tryOffered = () =>
    tryAvailable() &&
    !inChat() &&
    !createdId() &&
    !validationError() &&
    (rehearsal.phase() === "idle" ||
      (rehearsal.phase() === "done" && tryStale()))
  const tryFirst = () => tryOffered() && (!isEdit() || continuing())
  // On a saved workflow saving leads, and a try sits beside it.
  const tryBeside = () => tryOffered() && !tryFirst() && !fromChat()
  // The try reports near the top of the editor; bring it into view when the
  // try is started from the action row at the bottom. Starting it removes the
  // button that was pressed, so focus goes to the report too: left alone it
  // would fall to the page and a keyboard user would lose their place.
  let tryStatusEl: HTMLDivElement | undefined
  const tryFromActions = () => {
    // It can't start without a value: go to the field that takes it.
    const missing = tryMissing()[0]
    if (missing) {
      const field = [
        ...(tryStatusEl?.querySelectorAll<HTMLElement>(
          "[data-rehearsal-need]"
        ) ?? []),
      ]
        .find((el) => el.dataset.rehearsalNeed === missing.name)
        ?.querySelector<HTMLElement>("input, select")
      field?.focus({ preventScroll: true })
      if (field) scrollGuardedToCenter(field)
      return
    }
    tryNow()
    // Nothing started (the button is still there): focus stays on it.
    if (tryOffered()) return
    tryStatusEl?.focus({ preventScroll: true })
    if (tryStatusEl) scrollGuardedToCenter(tryStatusEl)
  }
  // Enter in a one-line field submits a form through its submit button, which
  // is Create. While Try leads, that would create the workflow untried from a
  // key that reads as "done with this field", so Enter there does nothing.
  // Create itself, and Enter on any button, work as usual.
  const holdEnterWhileTryLeads = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.defaultPrevented) return
    if (!(e.target instanceof HTMLInputElement)) return
    // The Enter that commits text being composed (an IME) belongs to the
    // composition: holding it would drop what was typed. Some browsers report
    // that key as 229 without setting isComposing.
    if (isComposingKey(e)) return
    if (tryFirst()) e.preventDefault()
  }
  // A try of this very draft that fell short: said once, above Create.
  const triedShort = () => {
    const view = tryView()
    return (
      tryAvailable() &&
      rehearsal.phase() === "done" &&
      !!view &&
      !tryStale() &&
      fellShort(view)
    )
  }
  // How each try ended, once.
  createEffect(
    () => rehearsal.phase(),
    (phase) => {
      if (phase === "done") {
        const view = untrack(tryView)
        if (view && view.status !== "running")
          trackWorkflow({
            action: "try_result",
            verdict: view.status,
            repair_offered: !!untrack(offeredFix),
          })
      } else if (phase === "error" || phase === "limit" || phase === "timeout")
        trackWorkflow({ action: "try_result", verdict: phase })
    },
    { defer: true }
  )

  // Autosave the draft recipe on change — a new workflow, or a draft opened
  // again. Mirrors RecipeForm's draft pattern; `defer` skips the initial run so an untouched form never
  // creates an empty draft.
  // Nor does one the person has not changed: a name the plan filled in is not
  // theirs, and goes again when the draft is refused, fails or is stopped.
  if (!untrack(savedWorkflow)) {
    const untouched = JSON.stringify(untrack(recipeSpec))
    let keptHere = false
    const nothingToKeep = (spec: RecipeWriteSpec) => {
      // A draft opened again is kept as it is: the graph editor reporting in
      // is no change to it. After the first one, taking it back is a change.
      if (continuing()) return !keptHere && !editedSinceOpen()
      return (
        !draft.draftId() &&
        !draft.pending() &&
        JSON.stringify(
          plannedName && spec.name === plannedName.filled
            ? { ...spec, name: plannedName.before }
            : spec
        ) === untouched
      )
    }
    createEffect(
      () => recipeSpec(),
      (spec) => {
        if (
          !spec ||
          user()?.uid !== editorUserID ||
          untrack(createdElsewhere) ||
          nothingToKeep(spec)
        )
          return
        keptHere = true
        draft.autosave(spec)
      },
      { defer: true }
    )
  }

  createEffect(
    () => (describingChange() ? "" : (pendingQuestion()?.request ?? prompt())),
    (text) => props.onDescription?.(text)
  )

  // The backend's reason goes stale once the workflow changes.
  createEffect(
    () => recipeSpec(),
    () => {
      setServerError("")
      setNeedsOk(null)
    },
    { defer: true }
  )

  // Changes to a workflow that already exists are never autosaved, so leaving
  // would lose them (a draft opened again loses only what a draft can't hold). The page is compared with how it opened, so typing
  // something and taking it back is not a change. The step list and the graph
  // write the same steps in their own ways, so each is compared with its own
  // start.
  const scheduleContent = () =>
    JSON.stringify([
      f.runMode,
      // Only the settings the chosen way of running uses.
      f.runMode === "cron" && f.cronExpr,
      f.runMode === "once" && f.runAt,
      scheduled() && [f.timezone, f.maxRuns, f.expiresAt],
    ])
  // A change described but not drafted yet is the person's text too.
  const requestContent = () => (pendingQuestion()?.request ?? prompt()).trim()
  const listContent = () =>
    JSON.stringify({
      spec: toRecipeSpec(),
      plan: keptPlan(),
      owner: owner()?.agentId,
      outputRouting: outputRouting(),
      schedule: scheduleContent(),
      request: requestContent(),
    })
  const graphContent = (graph: RecipeFormHandle) =>
    JSON.stringify(graph.content())
  let listAtOpen = untrack(listContent)
  const stepsContent = () => {
    const { steps, edges, inputSchema, runsInChat } = toRecipeSpec()
    return JSON.stringify({ steps, edges, inputSchema, runsInChat })
  }
  const graphStepsContent = (graph: RecipeFormHandle) => {
    const { steps, edges, inputSchema } = graph.content()
    return JSON.stringify({ steps, edges, inputSchema })
  }
  // The workflow this page's changes are measured against: as it was read, or
  // as this page last saved it when only its schedule failed.
  let openedFrom = untrack(() => props.existing?.openedFrom)
  const pageParts = (description = toRecipeSpec().description) => {
    const graph = advHandle()
    return {
      name: f.name.trim(),
      description: description?.trim() ?? "",
      steps: stepsContent(),
      graph: graph ? graphStepsContent(graph) : undefined,
      owner: owner()?.agentId,
      report: JSON.stringify(outputRouting()),
    }
  }
  const partsAtOpen = untrack(() =>
    pageParts(openedFrom ? openedFrom.description : undefined)
  )
  const scheduleAtOpen = untrack(scheduleContent)
  const requestAtOpen = untrack(requestContent)
  let graphAtOpen: string | undefined
  createEffect(
    () => advHandle(),
    (graph) => {
      if (!graph) return
      graphAtOpen ??= graphContent(graph)
      partsAtOpen.graph ??= graphStepsContent(graph)
    }
  )
  const editedSinceOpen = (): boolean => {
    if (graphOpenedOnChange || listContent() !== listAtOpen) return true
    const graph = advHandle()
    return (
      !!graph &&
      graphAtOpen !== undefined &&
      graphContent(graph) !== graphAtOpen
    )
  }
  // What was changed here of the workflow as it was read, for saving it.
  const changedParts = (
    now: ReturnType<typeof pageParts>
  ): Set<WorkflowPart> => {
    const parts = new Set<WorkflowPart>()
    if (now.name !== partsAtOpen.name) parts.add("name")
    if (now.description !== partsAtOpen.description) parts.add("description")
    if (
      graphOpenedOnChange ||
      now.steps !== partsAtOpen.steps ||
      (now.graph !== undefined && now.graph !== partsAtOpen.graph)
    )
      parts.add("steps")
    if (now.owner !== partsAtOpen.owner) parts.add("owner")
    if (now.report !== partsAtOpen.report) parts.add("report")
    if (scheduleContent() !== scheduleAtOpen) parts.add("schedule")
    return parts
  }
  // The schedule this draft would open with next time. A draft has none of its
  // own: only a repeating one, in the plan its steps still follow.
  const draftKeepsSchedule = () => {
    if (props.existing?.automationId)
      return scheduleContent() === scheduleAtOpen
    if (f.runMode === "manual") return true
    return (
      f.runMode === "cron" &&
      !!planNow() &&
      !cronError(f.cronExpr) &&
      f.timezone === browserTimezone() &&
      !f.maxRuns &&
      !f.expiresAt
    )
  }
  // A change made on the outline is in the steps only once Ditto has made it:
  // until then it is words in an open box, or a request on its way.
  const unsentOnOutline: UnsentEdits = new Set()
  const outlineChanges = (): UnsentEdit[] => {
    const edits = [...unsentOnOutline].flatMap((read) => read() ?? [])
    const block = pendingBlock()
    return block ? [...edits, { text: block, focus: () => {} }] : edits
  }
  // Every change asked for that the steps don't have: saving leaves them out.
  const unmadeChanges = (): UnsentEdit[] => {
    const text = requestContent()
    return text
      ? [
          ...outlineChanges(),
          {
            text,
            focus: () => document.getElementById("wf-describe")?.focus(),
          },
        ]
      : outlineChanges()
  }
  const hasUnsavedEdits = (): boolean => {
    if (outlineChanges().length > 0) return true
    // Nothing of it is stored anywhere any more.
    if (asNew()) return true
    if (savedWorkflow()) return editedSinceOpen()
    // Created, and the page is still open: its schedule didn't save, and later
    // edits are no longer kept as a draft.
    if (createdId()) return true
    if (createdElsewhere()) return !continuing() || editedSinceOpen()
    // A first description is kept for the next time (see onDescription); a
    // change to the workflow here is not.
    if (!continuing()) return describingChange() && unmadeChanges().length > 0
    return (
      editedSinceOpen() &&
      (requestContent() !== requestAtOpen || !draftKeepsSchedule())
    )
  }

  // Back to the simple steps, with the graph's work in them. A list can't hold
  // branches, loops or control steps, so losing those is asked first.
  let backToSimpleEl: HTMLButtonElement | undefined
  let openGraphEl: HTMLButtonElement | undefined
  const openGraph = (event: MouseEvent) => {
    goAdvanced()
    // The pressed button is hidden with the list.
    flush()
    moveFocusFromPressed(event, { control: backToSimpleEl })
  }
  const showList = (event: MouseEvent) => {
    closeGraph()
    setStepsOpen(true)
    flush()
    moveFocusFromPressed(event, {
      // The way back into the graph is there only with technical details on.
      control: openGraphEl?.isConnected
        ? openGraphEl
        : document.getElementById("wf-steps-toggle"),
    })
  }
  const backToSimple = async (event: MouseEvent) => {
    const open = advHandle()
    if (graphFromList && (!open || graphContent(open) === graphAtOpen)) {
      showList(event)
      return
    }
    // Plain data: nothing in the list stays linked to the graph's own store.
    const read = (): RecipeWriteSpec | null => {
      const spec = advHandle()?.content() ?? advSpec()
      return spec && JSON.parse(JSON.stringify(spec))
    }
    const asked = read()
    if (!asked) return
    const { exact, dropped } = graphToSimpleSteps(asked)
    if (!exact) {
      const ok = await requestConfirmation({
        title: t(msg("Go back to simple steps?")),
        content: dropped.length
          ? t(
              msg(
                "Simple steps run one after another. Branches, loops and parallel connections will be removed, and so will these steps: {{steps}}. Your other steps stay."
              ),
              { steps: andList(dropped, t) }
            )
          : t(
              msg(
                "Simple steps run one after another. Your steps stay, but branches, loops and parallel connections will be removed."
              )
            ),
        confirmLabel: t(msg("Remove and go back")),
        cancelLabel: t(msg("Stay in the graph editor")),
        variant: "destructive",
      })
      if (!ok || disposed || !advanced()) return
    }
    // Read again: a draft may have landed in the graph while it was asked.
    const spec = read()
    if (!spec) return
    const hadEdits = editedSinceOpen()
    const flat = graphToSimpleSteps(spec)
    const before: InputParam[] =
      graphFromList && graphAtOpen
        ? (JSON.parse(graphAtOpen).inputSchema ?? [])
        : []
    const same = (a: unknown, b: unknown) =>
      JSON.stringify(a) === JSON.stringify(b)
    const params = spec.inputSchema ?? []
    // Inputs the graph left alone stay as the list has them, half-typed
    // choices and all.
    const inputs =
      graphFromList && same(params, before)
        ? null
        : params.map((p) => {
            const mine = f.inputs.find((x) => x.name === p.name)
            return mine && before.some((b) => same(b, p))
              ? snapshot(mine)
              : toEditorInput(p, nextInputId++)
          })
    if (inputs)
      set((s) => {
        s.inputs = inputs
      })
    set((s) => {
      s.steps = flat.steps.length ? toWFSteps(flat.steps) : [blankStep()]
    })
    setRemovedSteps([])
    setDescription(spec.description || undefined)
    showList(event)
    // The same workflow, shown as a list: looking at it is not an edit.
    if (flat.exact && !hadEdits) {
      listAtOpen = untrack(listContent)
      partsAtOpen.steps = untrack(stepsContent)
    } else if (!flat.exact) graphOpenedOnChange = true
  }

  // At the plan's workflow limit no draft can be saved, however often it is
  // retried: say so, and what lifts it.
  const draftLimit = createMemo(() => {
    const refusal = draft.lastRefusal()
    const error = refusal && toUserFacingError(refusal, t)
    return error?.action === "upgrade" ? error : undefined
  })
  // A draft that can't be saved must not hold the person here.
  let leavingUnsaved = false
  const leaveWithoutSaving = () => {
    leavingUnsaved = true
    props.onDone()
  }

  // The reason sits at the top of a long form, and the exit at the bottom.
  let draftAlertEl: HTMLDivElement | undefined
  const showDraftAlert = () => {
    draftAlertEl?.focus({ preventScroll: true })
    // Not scrollIntoView: the page's reset guard undoes a jump to the top.
    scrollPageToTop(draftAlertEl)
  }

  const saveDraftBeforeLeave = async (): Promise<boolean> => {
    if (submitting()) return false
    if (disposed || user()?.uid !== editorUserID) return false
    // Also a new workflow nothing was changed in: it has no draft to say
    // anything is saved in.
    if (!leavingKeepsDraft()) {
      if (!hasUnsavedEdits()) return true
      return requestConfirmation({
        title: t(msg("Discard unsaved changes?")),
        content: t(
          msg("Your unsaved changes to this workflow will be discarded.")
        ),
        confirmLabel: t(msg("Discard changes")),
        cancelLabel: t(msg("Keep editing")),
        variant: "destructive",
      })
    }
    if (hasUnsavedEdits()) {
      const leave = await requestConfirmation({
        title: t(msg("Some changes won't be kept")),
        content: t(
          msg(
            "Your steps are saved in the draft, but a draft can't keep when it runs or a request you haven't sent yet."
          )
        ),
        confirmLabel: t(msg("Save draft and close")),
        cancelLabel: t(msg("Keep editing")),
      })
      if (!leave || disposed || user()?.uid !== editorUserID) return false
    }
    if (!draft.pending()) return true
    setLeaving(true)
    try {
      // A failed write has no pending debounce left. Retry the current form,
      // while retaining the same draft id from any successful earlier create.
      if (draft.lastError()) {
        const spec = recipeSpec()
        if (spec) draft.autosave(spec)
      }
      await draft.flush()
      if (!disposed && draft.lastError()) queueMicrotask(showDraftAlert)
      return (
        !disposed &&
        user()?.uid === editorUserID &&
        !draft.lastError() &&
        !draft.pending()
      )
    } finally {
      if (!disposed) setLeaving(false)
    }
  }
  const unregisterLeaveGuard = registerSurfaceLeaveGuard({
    shouldBlock: () =>
      !submitted &&
      !leavingUnsaved &&
      (submitting() ||
        hasUnsavedEdits() ||
        (!savedWorkflow() && !createdElsewhere() && draft.pending())),
    beforeLeave: saveDraftBeforeLeave,
  })
  onCleanup(unregisterLeaveGuard)
  // Closing or reloading the tab can only be asked about by the browser.
  onSettled(() => {
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (submitted || user()?.uid !== editorUserID || !hasUnsavedEdits())
        return
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warnBeforeUnload)
    return () => window.removeEventListener("beforeunload", warnBeforeUnload)
  })
  createEffect(
    () => user()?.uid,
    (uid) => {
      if (uid !== editorUserID) unregisterLeaveGuard()
    }
  )
  const requestClose = () => runAfterSurfaceLeave(() => props.onDone())
  // Leaving keeps the draft, so the buttons that leave say so. "Cancel" is for
  // when nothing is kept: a form not changed yet, or edits to a saved workflow.
  const leavingKeepsDraft = () =>
    !savedWorkflow() &&
    !createdId() &&
    !createdElsewhere() &&
    (draft.pending() || !!draft.draftId())
  const LeaveLabel = () => (
    <Show when={leavingKeepsDraft()} fallback={<T>Cancel</T>}>
      <T>Save draft and close</T>
    </Show>
  )

  const seePlans = async () => {
    if (!(await openPlansBeside())) {
      toast.error(t(msg("Could not open heyditto.ai in your browser.")))
    }
  }

  // This view replaces whatever opened it (the list's "New workflow", a
  // template card, a workflow's Edit), so that control is gone and focus
  // falls to <body>. Land keyboard and screen reader users on the view's
  // title instead. A field that took focus itself (a chat draft's "What
  // should change?") keeps it.
  let viewHeading: HTMLHeadingElement | undefined
  onSettled(() =>
    scheduleRestoreFocusIfDropped(() => viewHeading, { preventScroll: true })
  )

  let formEl: HTMLFormElement | undefined
  let stepsBodyEl: HTMLDivElement | undefined
  onSettled(() =>
    formEl ? holdStepsInPlace(formEl, () => stepsBodyEl) : undefined
  )

  const showRefusal = (err: unknown) => {
    const raw = workflowInvalidReason(err)
    if (!raw) {
      setServerError("")
      return
    }
    const graph = advanced() ? advHandle()?.spec().steps : undefined
    const refusal = readWorkflowRefusal(raw, graph ?? f.steps)
    if (refusal.kind === "other") {
      setServerError(refusal.text)
      return
    }
    if (refusal.kind === "webAndPrivate") {
      // Said in the editor's words, with the way out it already offers on
      // that step: take the web reading off its "Runs on its own" list.
      setServerError(
        t(
          msg(
            "Step {{n}} reads web pages without asking, and it can also see your private data. A page could trick it into sending that data out. Take “{{action}}” off that step's “Runs on its own” list, or read the web in an earlier step."
          ),
          { n: refusal.step, action: toolPhrases(refusal.tools) }
        )
      )
      return
    }
    setServerError(needsOkSentence(refusal.step, refusal.tools))
    // The graph editor has no step card to ask on; the sentence says it.
    if (!graph) {
      const step = f.steps[refusal.step - 1]
      const ask = { stepId: step.id, tools: refusal.tools, error: err, raw }
      setNeedsOk(ask)
      return ask
    }
  }

  // ---- Creating it once -------------------------------------------------------
  // One key for this review, sent with the recipe create, so a create that is
  // repeated (a retry, a lost answer) returns the workflow already made
  // instead of making a second one.
  const idempotencyKey = newIdempotencyKey()
  // The workflow this review has already created, and the spec it was written
  // with. Creating is two writes (the workflow, then its schedule); when the
  // second fails, a retry reuses this id and only writes the schedule.
  let created: { recipeId: string; specKey: string; kgId?: string } | null =
    null
  // When switching a scheduled workflow to manual while clearing required-input
  // defaults, the schedule is deleted before updateRecipe. Remember the deleted
  // id across save attempts so a retry after a failed recipe update does not
  // repeat the DELETE and hit a 404.
  let preDeletedAutomationId: string | undefined
  const [createdId, setCreatedId] = createSignal<string | null>(null)
  const [scheduleUnsaved, setScheduleUnsaved] = createSignal(false)
  // Any change to "When it runs" makes the next press a fresh attempt.
  createEffect(
    () => [f.runMode, f.cronExpr, f.runAt, f.timezone],
    () => {
      setScheduleUnsaved(false)
      setSaveFailure(null)
    },
    { defer: true }
  )
  const openCreated = () => {
    const recipeId = createdId()
    if (!recipeId) return
    submitted = true
    props.onSaved?.({ recipeId, ...(asNew() ? { open: true } : {}) })
    props.onDone()
  }

  // The live workflow, in place of this page's older draft of it.
  const openCreatedElsewhere = () => {
    const recipeId = draft.draftId()
    if (!recipeId) return
    runAfterSurfaceLeave(() => {
      submitted = true
      props.onSaved?.({ recipeId, open: true })
      props.onDone()
    })
  }
  // A Create that never got an answer may have worked. The next one must then
  // go through, or its schedule would never be saved.
  let createUnanswered = false
  // The typed changes the person agreed to leave out, so a retry doesn't ask
  // about the same words again. All of them are asked about at once.
  let leftOut: string | undefined
  let askingToLeaveOut = false
  const textsOf = (changes: UnsentEdit[]) =>
    JSON.stringify(changes.map((change) => change.text))
  const askToLeaveOut = async (changes: UnsentEdit[], event: Event) => {
    if (askingToLeaveOut) return
    askingToLeaveOut = true
    const asked = textsOf(changes)
    // The dialog gives focus back to where it was: "Keep editing" then lands
    // in the words it is about.
    changes[0].focus()
    try {
      const ok = await requestConfirmation({
        title: t(msg("Leave out what you typed?")),
        content: t(
          msg(
            "It isn't in the workflow yet, because Ditto hasn't made the change."
          )
        ),
        confirmLabel:
          savedWorkflow() || createdId()
            ? t(msg("Save without it"))
            : t(msg("Create without it")),
        cancelLabel: t(msg("Keep editing")),
        variant: "destructive",
      })
      // Made while this was asked: the workflow is not the one agreed to.
      if (!ok || disposed || textsOf(unmadeChanges()) !== asked) return
      leftOut = asked
    } finally {
      askingToLeaveOut = false
    }
    await save(event)
  }

  const partName = (part: WorkflowPart): string => {
    switch (part) {
      case "name":
        return t(msg("its name"))
      case "description":
        return t(msg("its description"))
      case "steps":
        return t(msg("its steps"))
      case "owner":
        return t(msg("its owner"))
      case "report":
        return t(msg("where it reports"))
      case "schedule":
        return t(msg("when it runs"))
    }
  }

  // What to write so that this page's changes go in and nobody else's go out:
  // the workflow is read again, and only what was changed here is taken from
  // this page. Undefined when something was changed in both places and the
  // person chose to keep editing.
  const mergeWithLatest = async (mine: RecipeWriteSpec, opened: Recipe) => {
    const uid = editorUserID
    if (!uid) return
    const changed = changedParts(pageParts(mine.description))
    const { automationId, keepAutomation } = props.existing ?? {}
    // A schedule this save removed on an earlier press is not news.
    const scheduleId =
      keepAutomation && automationId !== preDeletedAutomationId
        ? automationId
        : undefined
    const [read, readSchedule] = await Promise.all([
      apiGetRecipe(uid, opened.id),
      scheduleId ? apiGetAutomation(uid, scheduleId) : undefined,
    ])
    if (!read.ok) throw read.err
    if (readSchedule?.err && !hasErrorStatus(readSchedule.err, 404))
      throw readSchedule.err
    const latest = read.ok
    const { spec, conflicts } =
      latest.updatedAt === opened.updatedAt
        ? { spec: mine, conflicts: [] }
        : mergeWorkflowSave({
            mine,
            changed,
            descriptionDropped: !advanced() && !mine.description?.trim(),
            opened,
            latest,
          })
    const theirs = readSchedule?.ok
      ? automationToSpec(readSchedule.ok)
      : undefined
    const schedule =
      scheduleId && keepAutomation
        ? mergeScheduleSave(keepAutomation, theirs)
        : undefined
    const newTiming = changed.has("schedule")
    // Removed in both places is no disagreement.
    if (newTiming && schedule?.changedElsewhere && (theirs || scheduled()))
      conflicts.push("schedule")
    if (conflicts.length > 0) {
      const replace = await requestConfirmation({
        title: t(msg("This workflow was changed elsewhere")),
        content: t(
          msg(
            "Since you opened it here, this was also changed somewhere else: {{parts}}. Saving replaces that with your version."
          ),
          { parts: conflicts.map(partName).join(", ") }
        ),
        confirmLabel: t(msg("Replace with mine")),
        cancelLabel: t(msg("Keep editing")),
        variant: "destructive",
      })
      if (!replace) return
    }
    return {
      spec: { ...spec, ifUnchangedSince: latest.updatedAt },
      // Removed elsewhere, and maybe set again here.
      scheduleGone: !!schedule && !theirs,
      newTiming,
      // Not changed here: the row goes back as it is now.
      theirSchedule:
        theirs && !newTiming
          ? { ...theirs, name: changed.has("name") ? mine.name : theirs.name }
          : undefined,
      keep: schedule?.keep,
    }
  }

  // Save was disabled while something was asked, so it lost focus.
  const focusSave = () =>
    requestAnimationFrame(() => {
      if (!disposed)
        formEl
          ?.querySelector<HTMLButtonElement>("button[type=submit]")
          ?.focus({ preventScroll: true })
    })

  // The workflow being saved was deleted elsewhere. True when the save goes
  // on, as a new workflow.
  const offerToSaveAsNew = async (): Promise<boolean> => {
    const ok = await requestConfirmation({
      title: t(msg("This workflow was deleted")),
      content: t(
        msg(
          "It was deleted somewhere else after you opened it here. You can keep your version by saving it as a new workflow."
        )
      ),
      confirmLabel: t(msg("Save as new workflow")),
      cancelLabel: t(msg("Keep editing")),
    })
    if (disposed || user()?.uid !== editorUserID) return false
    if (!ok) {
      focusSave()
      return false
    }
    setAsNew(true)
    flush()
    // A time that has passed could stay on the old schedule, not on a new one.
    return !createError()
  }

  const save = async (e: Event) => {
    e.preventDefault()
    if (createdElsewhere()) {
      if (!submitting() && !leaving()) openCreatedElsewhere()
      return
    }
    // The picked time may have passed while the computer slept.
    setClock(Date.now())
    if (
      submitting() ||
      leaving() ||
      createError() ||
      user()?.uid !== editorUserID
    )
      return
    const base = recipeSpec()
    if (!base) return
    const unmade = unmadeChanges()
    if (unmade.length > 0 && textsOf(unmade) !== leftOut) {
      await askToLeaveOut(unmade, e)
      return
    }
    // Saved inputs keep the names they were saved with.
    for (const i of f.inputs) fixInputName(i.id)
    setServerError("")
    setScheduleUnsaved(false)
    setSaveFailure(null)
    const spec: RecipeWriteSpec = {
      ...base,
      name: f.name.trim(),
      status: "active",
      // For the backend's created event only; never stored.
      scheduled: scheduled(),
      ...(props.entry && !isEdit() ? { entry: props.entry } : {}),
    }
    setSubmitting(true)
    try {
      // Another save can land between reading the workflow and writing it. The
      // server refuses this one then, and it starts over from a new read.
      let tries = 3
      while (await writeWorkflow(spec, --tries > 0));
    } finally {
      if (!disposed) {
        setSubmitting(false)
        setSavePhase(null)
        setSaveSlow(false)
      }
    }
  }

  // One attempt at the writes of a save. True when it has to start over.
  const writeWorkflow = async (
    wanted: RecipeWriteSpec,
    canStartOver: boolean
  ): Promise<boolean> => {
    let spec = wanted
    let merged: Awaited<ReturnType<typeof mergeWithLatest>>
    let onWritten: ((saved: Recipe) => void) | undefined
    const existingAutomationId = backing()?.automationId
    const scheduleAlreadyDeleted =
      !!existingAutomationId && preDeletedAutomationId === existingAutomationId
    let scheduleDeletedBeforeUpdate = scheduleAlreadyDeleted
    let slowTimer: ReturnType<typeof setTimeout> | undefined
    try {
      if (openedFrom && savedWorkflow()) {
        const written = pageParts(wanted.description)
        setSaveSteps([
          { phase: "workflow", label: t(msg("Saving the workflow")) },
        ])
        setSavePhase("workflow")
        merged = await mergeWithLatest(wanted, openedFrom)
        if (disposed || user()?.uid !== editorUserID) return false
        if (!merged) {
          focusSave()
          return false
        }
        spec = merged.spec
        onWritten = (saved) => {
          openedFrom = saved
          Object.assign(partsAtOpen, written)
        }
      }
      const effectiveExisting =
        scheduleAlreadyDeleted || merged?.scheduleGone
          ? { ...backing(), automationId: undefined }
          : (backing() ?? {})
      const plan = planWorkflowSave(effectiveExisting, scheduled())
      // Removed elsewhere, and nothing here asked for it back.
      if (merged?.scheduleGone && !merged.newTiming) {
        plan.automation = "none"
        spec = { ...spec, scheduled: false }
      }
      const specKey = JSON.stringify(spec)
      const deletesScheduleBeforeUpdate =
        plan.automation === "delete" &&
        !!existingAutomationId &&
        !scheduleAlreadyDeleted &&
        missingUsualValues(spec.inputSchema).length > 0
      // The writes this press will make, in order, for the progress list.
      const waitsForDraft =
        !savedWorkflow() && !created && (draft.saving() || draft.pending())
      const writesWorkflow = !(created && created.specKey === specKey)
      const steps: SaveStep[] = []
      if (waitsForDraft)
        steps.push({ phase: "draft", label: t(msg("Saving your last edits")) })
      if (deletesScheduleBeforeUpdate)
        steps.push({
          phase: "schedule",
          label: t(msg("Removing its schedule")),
        })
      if (writesWorkflow)
        steps.push({
          phase: "workflow",
          label: isEdit()
            ? t(msg("Saving the workflow"))
            : t(msg("Creating the workflow")),
        })
      if (plan.automation !== "none" && !deletesScheduleBeforeUpdate)
        steps.push({
          phase: "schedule",
          label:
            plan.automation === "delete"
              ? t(msg("Removing its schedule"))
              : t(msg("Saving its schedule")),
        })
      setSaveSteps(steps)
      setSavePhase(steps[0]?.phase ?? null)
      setSaveSlow(false)
      slowTimer = setTimeout(() => {
        if (!disposed) setSaveSlow(true)
      }, SLOW_SAVE_MS)
      // 1. The steps always live in a recipe. Reuse the workflow this review
      // already created, the autosaved draft row, or the existing recipe, and
      // promote/update it; otherwise create fresh.
      // When switching an existing scheduled workflow to manual while removing
      // defaults on required inputs, clear the schedule first so the backend
      // required-input validation on active schedules accepts the update.
      if (deletesScheduleBeforeUpdate && existingAutomationId) {
        setSavePhase("schedule")
        try {
          await deleteAutomation.mutate(existingAutomationId)
        } catch (delErr) {
          if (!hasErrorStatus(delErr, 404)) throw delErr
        }
        preDeletedAutomationId = existingAutomationId
        scheduleDeletedBeforeUpdate = true
        if (disposed || user()?.uid !== editorUserID) return false
      }
      // A draft stops saving itself first: a write landing after this one
      // would turn the workflow back into a draft.
      const draftId =
        savedWorkflow() || created ? undefined : await draft.stop()
      const existingId = backing()?.recipeId ?? created?.recipeId ?? draftId
      if (disposed || user()?.uid !== editorUserID) return false
      // The last autosave found the workflow created already.
      const refusal = draftId ? draft.lastRefusal() : null
      if (isWorkflowAlreadyCreated(refusal)) throw refusal
      let recipeId = existingId ?? ""
      let recipeKgId = props.existing?.kgId ?? created?.kgId
      if (writesWorkflow) setSavePhase("workflow")
      if (created && created.specKey === specKey) {
        // Already written exactly like this: only the schedule is left.
      } else if (recipeId) {
        const finishesDraft = !savedWorkflow() && !created && !createUnanswered
        const saved = await updateRecipe.mutate({
          id: recipeId,
          spec: finishesDraft ? { ...spec, onlyIfDraft: true } : spec,
        })
        if (saved) onWritten?.(saved)
        if (typeof saved?.kgId === "string") recipeKgId = saved.kgId
        warnIfSteerable(saved?.warnings)
      } else {
        const saved = await createRecipe.mutate({ ...spec, idempotencyKey })
        recipeId = saved.id
        if (typeof saved?.kgId === "string") recipeKgId = saved.kgId
        warnIfSteerable(saved?.warnings)
      }
      // The workflow is kept, whatever becomes of its schedule below.
      if (!disposed) setUnsaved(false)
      if (!savedWorkflow()) {
        const first = !created
        created = { recipeId, specKey, kgId: recipeKgId }
        setCreatedId(recipeId)
        if (first) {
          trackWorkflow({
            action: "workflow_created",
            entry: props.entry ?? "manual",
            scheduled: scheduled(),
          })
          // The workflow exists now: this is when the chip or the suggested
          // workflow it came from is accepted.
          props.onCreated?.(recipeId)
        }
      }
      // 2. Reconcile the schedule (an automation that triggers the recipe).
      if (disposed || user()?.uid !== editorUserID) return false
      if (plan.automation !== "none" && !scheduleDeletedBeforeUpdate)
        setSavePhase("schedule")
      let automationId = scheduleDeletedBeforeUpdate
        ? undefined
        : effectiveExisting.automationId
      try {
        if (
          (plan.automation === "create" || plan.automation === "update") &&
          props.existing?.keepAutomation?.kgId === undefined &&
          recipeKgId === undefined &&
          !activeGraph().ready
        ) {
          throw new Error(t(msg("This space is still loading. Try again.")))
        }
        switch (plan.automation) {
          case "create":
            automationId = (
              await createAutomation.mutate({
                ...scheduleSpec(recipeId, recipeKgId, merged?.keep),
                // The same schedule asked for twice is one schedule.
                ...(savedWorkflow()
                  ? {}
                  : { idempotencyKey: scheduleKey(idempotencyKey) }),
              })
            ).id
            break
          case "update":
            await updateAutomation.mutate({
              id: props.existing!.automationId!,
              spec:
                merged?.theirSchedule ??
                scheduleSpec(recipeId, recipeKgId, merged?.keep),
            })
            break
          case "delete":
            if (!scheduleDeletedBeforeUpdate) {
              await deleteAutomation.mutate(props.existing!.automationId!)
            }
            automationId = undefined
            break
        }
      } catch (err) {
        // The workflow was created and its schedule wasn't: say exactly that,
        // keep the editor open, and let the next press write only the
        // schedule.
        if (savedWorkflow()) throw err
        if (!disposed) {
          setScheduleUnsaved(true)
          setSaveFailure({
            error: toUserFacingError(err, t, {
              operation: t(msg("Couldn't schedule the workflow")),
            }),
            where: "Workflows › schedule",
          })
        }
        // The editor is gone, and the mutation stayed quiet for it: the toast
        // is the only place left to say the workflow has no schedule.
        else
          notifyError(err, t, {
            operation: t(msg("Couldn't schedule the workflow")),
            where: "Workflows › schedule",
          })
        return false
      }
      if (disposed || user()?.uid !== editorUserID) return false
      submitted = true
      props.onSaved?.({
        recipeId,
        automationId,
        ...(asNew() ? { open: true } : {}),
      })
      props.onDone()
    } catch (err) {
      if (isWorkflowAlreadyCreated(err)) {
        if (disposed) return false
        setCreatedElsewhere(true)
        queueMicrotask(showDraftAlert)
        return false
      }
      const editedId = savedWorkflow() ? backing()?.recipeId : undefined
      if (
        editedId &&
        editorUserID &&
        !disposed &&
        (await isWorkflowGone(editorUserID, editedId, err)) &&
        !disposed
      ) {
        if (user()?.uid !== editorUserID) return false
        deletedId = editedId
        return await offerToSaveAsNew()
      }
      // Refused as it stands, or because the workflow was saved elsewhere
      // just now? Only the workflow itself can tell.
      const savedId = props.existing?.recipeId
      if (
        merged &&
        savedId &&
        editorUserID &&
        canStartOver &&
        workflowInvalidReason(err)
      ) {
        const now = await apiGetRecipe(editorUserID, savedId)
        if (disposed || user()?.uid !== editorUserID) return false
        if (now.ok && now.ok.updatedAt !== merged.spec.ifUnchangedSince)
          return true
      }
      if ((getErrorStatus(err) ?? 500) >= 500) createUnanswered = true
      // A workflow the backend won't save as written: say why, in the
      // person's words, where it can be fixed. Anything else was raised as a
      // toast by the mutation. Either way keep the editor open and re-enable
      // autosave so the draft is kept. Once the workflow exists it is no
      // longer a draft, so autosave stays off: it would turn it back into one.
      // Anything else is said here too, with its reference. (Retrying is
      // safe: the create carries this review's idempotency key.) Once the
      // editor is gone, a toast is the only place left to say it.
      if (!workflowInvalidReason(err)) {
        const operation = scheduleDeletedBeforeUpdate
          ? t(
              msg(
                "The schedule was removed, but the workflow edits couldn't be saved"
              )
            )
          : isEdit()
            ? t(msg("Couldn't save the workflow"))
            : t(msg("Couldn't create the workflow"))
        const where = isEdit() ? "Workflows › update" : "Workflows › create"
        if (disposed) notifyError(err, t, { operation, where })
        else {
          // A plan limit's own title says which limit it is.
          const reason = toUserFacingError(err, t)
          const ue =
            reason.action === "upgrade"
              ? reason
              : toUserFacingError(err, t, { operation })
          console.warn("[workflow save]", ue.referenceId ?? "", ue.technical)
          setSaveFailure({ error: ue, where })
        }
      }
      if (!disposed) {
        const ask = showRefusal(err)
        if (ask)
          requestAnimationFrame(() => {
            if (disposed) return
            const allowButton = document.getElementById(
              `wf-allow-${ask.stepId}`
            )
            allowButton?.scrollIntoView?.({
              block: "center",
              behavior: "smooth",
            })
            allowButton?.focus({ preventScroll: true })
          })
      }
      if (!created) draft.resume()
    } finally {
      clearTimeout(slowTimer)
    }
    return false
  }
  const copySaveFailure = async () => {
    const failure = saveFailure()
    if (!failure) return
    if (
      await copyTextToClipboard(
        formatErrorDetails(failure.error, { where: failure.where })
      )
    )
      toast.success(t(msg("Error details copied")))
  }

  // The zone a schedule's times are in, as people read it ("America/New
  // York"): a 9:00 that is someone else's 9:00 is a different schedule.
  const zoneName = (zone = f.timezone) => zone.replace(/_/g, " ")
  const runSummary = createMemo(() => {
    if (f.runMode === "manual") return t(msg("Runs only when you start it."))
    if (f.runMode === "event")
      return t(
        msg(
          "Runs whenever a signed webhook or GitHub event arrives. Add and test triggers on the workflow's page after saving."
        )
      )
    // The date field is always in the browser's zone, whichever zone the
    // workflow was saved with.
    if (f.runMode === "once")
      return t(msg("Runs once at the time you pick. Times are in {{zone}}."), {
        zone: zoneName(browserTimezone()),
      })
    return t(msg("Runs on a repeating schedule. Times are in {{zone}}."), {
      zone: zoneName(),
    })
  })

  // The "When it runs" controls, shared by the simple and advanced views.
  const scheduleFieldset = () => (
    <fieldset class={sectionStack}>
      <legend class={cn(sectionHeading, "mb-3")}>
        <T>When it runs</T>
      </legend>
      <div class="flex flex-wrap gap-x-4 text-sm">
        <For
          each={
            [
              ["manual", msg("Only when I start it")],
              ["once", msg("Once, at a time")],
              ["cron", msg("On a schedule")],
              ["event", msg("When an event arrives")],
            ] as [RunMode, string][]
          }
        >
          {([mode, label]) => (
            <label class="flex min-h-11 items-center gap-2 md:min-h-8">
              <input
                type="radio"
                name="runmode"
                checked={f.runMode === mode && !(mode === "manual" && inChat())}
                onChange={() => {
                  setWantsChat(false)
                  set((s) => {
                    s.runMode = mode
                  })
                }}
              />
              {t(label)}
            </label>
          )}
        </For>
        <Show when={canRunInChat()}>
          <label class="flex min-h-11 items-center gap-2 md:min-h-8">
            <input
              type="radio"
              name="runmode"
              data-run-in-chat
              checked={inChat()}
              onChange={() => {
                set((s) => {
                  s.runMode = "manual"
                })
                setWantsChat(true)
              }}
            />
            <T>In a chat, as a conversation</T>
          </label>
        </Show>
      </div>
      <Show
        when={scheduleSuggested()}
        fallback={
          <p class={helperText}>
            <Show when={inChat()} fallback={runSummary()}>
              <T>
                Ditto follows this step's instructions with you in a chat,
                asking as it goes. Start it from any chat by typing @ and its
                name.
              </T>
            </Show>
          </p>
        }
      >
        {(s) => (
          <p class="text-sm" data-suggested-schedule>
            <Show when={s().note}>
              <span class="font-medium text-foreground">{s().note}</span>
              <span class="text-muted-foreground" aria-hidden="true">
                {" · "}
              </span>
            </Show>
            {/* The zone, unless the note already names it. */}
            <Show when={!s().note.includes(f.timezone)}>
              <span class="text-muted-foreground" data-schedule-timezone>
                {zoneName()}
              </span>
              <span class="text-muted-foreground" aria-hidden="true">
                {" · "}
              </span>
            </Show>
            <span class="text-muted-foreground">
              <T>Suggested from your chat</T>
            </span>
            <Show when={!cronOpen()}>
              {" "}
              <TextAction
                class="ml-2"
                aria-expanded="false"
                aria-label={t(msg("Edit when it runs"))}
                onClick={() => setCronOpen(true)}
              >
                <T>Edit</T>
              </TextAction>
            </Show>
          </p>
        )}
      </Show>
      <Show when={f.runMode === "once"}>
        <Input
          type="datetime-local"
          value={f.runAt}
          onInput={(e) => {
            const value = e.currentTarget.value
            set((s) => {
              s.runAt = value
            })
          }}
          class="max-w-xs"
          aria-label={t(msg("When it runs"))}
          aria-invalid={needsLaterTime() ? "true" : undefined}
          aria-describedby={runAtPassed() ? "wf-run-at-passed" : undefined}
        />
        <Show when={runAtPassed()}>
          <p
            id="wf-run-at-passed"
            class={needsLaterTime() ? "text-xs text-destructive" : helperText}
          >
            {needsLaterTime() ? (
              <T>Pick a time in the future.</T>
            ) : (
              <T>This time has passed. Pick a later one to run it again.</T>
            )}
          </p>
        </Show>
      </Show>
      <Show when={f.runMode === "cron" && (cronOpen() || !scheduleSuggested())}>
        <CronBuilder
          value={f.cronExpr}
          onChange={(c) =>
            set((s) => {
              s.cronExpr = c
            })
          }
        />
      </Show>
      <Show when={f.runMode === "cron"}>
        <div class="mt-2 flex flex-col gap-2">
          <div class="flex flex-wrap items-end gap-3">
            <label class="flex flex-col gap-1">
              <span class={fieldLabel}>
                <T>Stop after N runs (optional)</T>
              </span>
              <Input
                type="number"
                min="1"
                step="1"
                placeholder={t(msg("Unlimited"))}
                value={f.maxRuns}
                onInput={(e) => {
                  const value = e.currentTarget.value
                  set((s) => {
                    s.maxRuns = value
                  })
                }}
                class="w-36"
                aria-invalid={runLimitInvalid() ? "true" : undefined}
                aria-describedby={
                  runLimitInvalid() ? "wf-max-runs-invalid" : undefined
                }
              />
            </label>
            <label class="flex flex-col gap-1">
              <span class={fieldLabel}>
                <T>End time (optional)</T>
              </span>
              <Input
                type="datetime-local"
                value={f.expiresAt}
                onInput={(e) => {
                  const value = e.currentTarget.value
                  set((s) => {
                    s.expiresAt = value
                  })
                }}
                class="max-w-xs"
                aria-invalid={needsLaterEnd() ? "true" : undefined}
                aria-describedby={endPassed() ? "wf-end-passed" : undefined}
              />
            </label>
            <Show when={Boolean(f.maxRuns || f.expiresAt)}>
              <TextAction
                onClick={() =>
                  set((s) => {
                    s.maxRuns = ""
                    s.expiresAt = ""
                  })
                }
              >
                <T>Clear limit</T>
              </TextAction>
            </Show>
          </div>
          <Show when={runLimitInvalid()}>
            <p id="wf-max-runs-invalid" class="text-xs text-destructive">
              {runLimitMessage()}
            </p>
          </Show>
          <Show when={endPassed()}>
            <p
              id="wf-end-passed"
              class={needsLaterEnd() ? "text-xs text-destructive" : helperText}
            >
              {needsLaterEnd() ? (
                <T>Pick an end time in the future.</T>
              ) : (
                <T>
                  This end time has passed. Pick a later one to start the
                  schedule again.
                </T>
              )}
            </p>
          </Show>
          <p class={helperText}>
            <T>
              Leave blank to run indefinitely. Failed scheduled runs count
              toward the limit; manual Run now runs do not.
            </T>
          </p>
        </div>
      </Show>
    </fieldset>
  )

  // ---- Apps a step needs ----------------------------------------------------
  // The person's tool catalog says which apps are connected. A step that
  // uses an app with no tools in it would stop every run there, so it is
  // said on the step, with a way to connect it right here. Read without
  // suspending the surface. Nothing is claimed until the catalog has loaded.
  const toolCatalog = useAutomationTools()
  const availableTools = createMemo((): string[] | null => {
    const tools = queryData(toolCatalog)?.tools ?? []
    return tools.length ? tools.map((tool) => tool.name) : null
  })
  const missingAppsFor = (step: {
    allowedTools?: string[]
    autoApproveTools?: string[]
    script?: string
  }) => {
    const available = availableTools()
    return available ? missingApps(stepToolNames(step), available) : []
  }
  // Every app the workflow needs that isn't connected, once each.
  const notConnected = createMemo(() => {
    const steps: {
      allowedTools?: string[]
      autoApproveTools?: string[]
      script?: string
    }[] = advanced() ? (advHandle()?.spec().steps ?? []) : f.steps
    const seen = new Set<string>()
    return steps.flatMap(missingAppsFor).filter((r) => {
      if (seen.has(r.app)) return false
      seen.add(r.app)
      return true
    })
  })

  // ---- Review: things that change each time, one line each ---------------
  // With no usual value: you are asked when you start a run. A scheduled
  // run has nobody to ask, so it says what that run gets instead.
  const noUsualValueText = () =>
    scheduled() ? t(msg("no usual value")) : t(msg("asked each run"))
  const inputValueText = (input: EditorInput): string => {
    const value = input.defaultText.trim()
    switch (inputKind(input.type)) {
      case "yesno":
        return value === "true"
          ? t(msg("Yes"))
          : value === "false"
            ? t(msg("No"))
            : noUsualValueText()
      case "structured":
        return t(msg("set in the graph editor"))
      default:
        return value || noUsualValueText()
    }
  }
  const inputsSummary = () => (
    <section
      aria-labelledby="wf-inputs-summary"
      class={sectionStack}
      data-inputs-summary
    >
      {/* Edit sits by the heading it edits, not across the page. */}
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h4 id="wf-inputs-summary" class={sectionHeading}>
          <T>Things that change each time</T>
        </h4>
        <Show when={f.inputs.length}>
          <TextAction
            aria-expanded="false"
            aria-label={t(msg("Edit the things that change each time"))}
            onClick={() => setInputsOpen(true)}
          >
            <T>Edit</T>
          </TextAction>
        </Show>
      </div>
      <Show
        when={f.inputs.length}
        fallback={
          <ActionRow>
            <TextAction
              onClick={() => {
                setInputsOpen(true)
                addInput()
              }}
            >
              <T>Add one</T>
            </TextAction>
          </ActionRow>
        }
      >
        <ul class="flex flex-col gap-1 text-sm" role="list">
          <For each={f.inputs}>
            {(input) => (
              <li class="min-w-0 break-words">
                <span class="font-medium">
                  {input.label.trim() || humanizeInputName(input.name)}
                </span>
                <span class="text-muted-foreground">
                  {" · "}
                  {inputValueText(input)}
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )

  // ---- One step ------------------------------------------------------------
  // One side of the AI goal / Code toggle. In Customize the shell draws a
  // pressed button as its choice chip, the same as the schedule's day picker.
  const segmentClass =
    "min-h-11 rounded-md border border-border px-3 text-sm! transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 md:min-h-8"
  const goalNamesInput = (s: WFStep) =>
    goalPieces(s.goal, f.inputs).some((p) => "input" in p)
  // What a step's body shows: its goal or code to edit, or (reviewing a
  // draft, or a goal that names an input) a plain version with Edit.
  // A step Ditto assembled ends with a standing note to the model (the
  // backend's reasonSuffix: it has no tools and must say when something is
  // missing). It is not part of what the person asked for, so the plain
  // reading leaves it off; Edit still shows the goal whole.
  const goalAsRead = (goal: string) => {
    const at = goal.indexOf(
      " Everything you need is in the data gathered above."
    )
    return at > 0 ? goal.slice(0, at) : goal
  }
  // A step done in code reads as a plain sentence when a draft from a chat is
  // being reviewed and whenever the person has not asked for the technical
  // details: its code, and which engine runs a step, are not theirs to
  // manage. A step told what to do in words stays words they can edit.
  const technical = showTechnicalDetails
  const plainSteps = () => fromChat() || !technical()
  const stepEditing = (s: WFStep) => {
    // A question is shown as it will be asked; it has no body to edit here.
    if (s.type === "ask") return false
    if (s.open) return true
    if (s.type === "script") return !plainSteps() || !s.script.trim()
    if (!s.goal.trim()) return true
    return !fromChat() && !goalNamesInput(s)
  }
  // Whether an open step can be closed again to its plain version.
  const stepClosable = (s: WFStep) =>
    !!s.open &&
    (s.type === "script"
      ? plainSteps() && !!s.script.trim()
      : !!s.goal.trim() && (fromChat() || goalNamesInput(s)))
  const openStep = (s: WFStep) => {
    setStep(s.id, { open: true })
    queueMicrotask(() => goalFields.get(s.id)?.focus())
  }
  const closeStep = (s: WFStep) => {
    setStep(s.id, { open: undefined })
    setInsertOpen((open) => (open === s.id ? null : open))
    queueMicrotask(() =>
      document.getElementById(`wf-step-toggle-${s.id}`)?.focus()
    )
  }

  const stepCard = (step: WFStep, i: () => number) => {
    const n = () => i() + 1
    const named = () => !!stepName(step)?.trim()
    const title = () =>
      stepName(step)?.trim() || t(msg("Step {{n}}"), { n: n() })
    const titleId = `wf-step-title-${step.id}`
    const bodyId = `wf-step-body-${step.id}`
    const quietTools = () =>
      (step.autoApproveTools ?? []).filter((tool) => !toolActsOutward(tool))
    const loudTools = () =>
      (step.autoApproveTools ?? []).filter((tool) => toolActsOutward(tool))
    const extraOutward = () =>
      extraToolsFor(step).filter(
        (tool) => toolActsOutward(tool) && !loudTools().includes(tool)
      )
    const extraOther = () =>
      extraToolsFor(step).filter((tool) => !toolActsOutward(tool))
    onCleanup(() => goalFields.delete(step.id))
    const ask = () => {
      const current = needsOk()
      return current && current.stepId === step.id ? current : null
    }
    // A step's type never changes to or from a question, so this card is
    // chosen once.
    if (step.type === "ask")
      return (
        <QuestionStepCard
          number={n()}
          title={title()}
          titleId={titleId}
          control={step.control ?? null}
          showsResult={!!step.control?.showKey}
          removeId={`wf-step-remove-${step.id}`}
          onRemove={
            f.steps.length > 1
              ? (event) => removeStep(step.id, title(), event)
              : undefined
          }
        />
      )
    return (
      <section aria-labelledby={titleId} data-step-card={n()} class={cardBox}>
        {/* A step that does not always run says so, and says what happens
            when it does not: it is skipped, or the workflow ends there. What
            it waits on was set when the workflow was drafted and is kept as
            it is here; the outline says the condition in words. */}
        <Show when={step.condition}>
          {(condition) => (
            <p class={cn("mb-2", helperText)} data-step-condition>
              <Switch
                fallback={
                  <T>
                    Only runs when its condition is met. Otherwise it is
                    skipped.
                  </T>
                }
              >
                <Match when={condition().otherwise === "stop"}>
                  <T>
                    Only runs when its condition is met. Otherwise the workflow
                    stops here.
                  </T>
                </Match>
                <Match when={condition().otherwise === "skip_run"}>
                  <T>
                    Only runs when its condition is met. Otherwise the whole run
                    is skipped quietly, with nothing sent.
                  </T>
                </Match>
              </Switch>
            </p>
          )}
        </Show>
        <div class="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h5
            id={titleId}
            class={cn("flex min-w-0 flex-1 items-baseline gap-2", itemTitle)}
          >
            <Show when={named()}>
              <span
                class="shrink-0 tabular-nums text-muted-foreground"
                aria-hidden="true"
              >
                {n()}
              </span>
            </Show>
            <span class="min-w-0 break-words">{title()}</span>
            <Show when={stepChanged(i())}>
              <span
                data-step-changed
                class="shrink-0 rounded-full border border-border px-1.5 text-xs font-normal text-muted-foreground"
              >
                <T>Changed</T>
              </span>
            </Show>
          </h5>
          <ActionRow class="shrink-0 gap-x-3">
            <Show
              when={stepEditing(step)}
              fallback={
                // A step done in code has nothing here to edit in words: its
                // code is one of the technical details.
                <Show when={step.type !== "script" || technical()}>
                  <TextAction
                    id={`wf-step-toggle-${step.id}`}
                    disclosure={step.type === "script"}
                    aria-expanded="false"
                    aria-controls={bodyId}
                    aria-label={
                      step.type === "script"
                        ? t(msg("Show the code for step {{n}}"), { n: n() })
                        : t(msg("Edit step {{n}}"), { n: n() })
                    }
                    onClick={() => openStep(step)}
                  >
                    <Show when={step.type === "script"} fallback={<T>Edit</T>}>
                      <T>Show code</T>
                    </Show>
                  </TextAction>
                </Show>
              }
            >
              <Show when={stepClosable(step)}>
                <TextAction
                  id={`wf-step-toggle-${step.id}`}
                  disclosure={step.type === "script"}
                  open
                  aria-expanded="true"
                  aria-controls={bodyId}
                  onClick={() => closeStep(step)}
                >
                  <Show when={step.type === "script"} fallback={<T>Done</T>}>
                    <T>Hide code</T>
                  </Show>
                </TextAction>
              </Show>
              {/* AI step vs code step — a two-way toggle, for people who have
                asked for the technical details. The chosen side is marked,
                not filled: the filled button on this page is Create. */}
              <Show when={technical()}>
                <div
                  role="group"
                  aria-label={t(msg("How step {{n}} runs"), { n: n() })}
                  class="inline-flex gap-1"
                >
                  <button
                    type="button"
                    class={[
                      segmentClass,
                      {
                        "bg-muted text-foreground": step.type === "agentic",
                        "text-muted-foreground hover:bg-muted/50":
                          step.type !== "agentic",
                      },
                    ]}
                    aria-pressed={step.type === "agentic" ? "true" : "false"}
                    onClick={() => setStep(step.id, { type: "agentic" })}
                  >
                    <T>AI</T>
                  </button>
                  <button
                    type="button"
                    class={[
                      segmentClass,
                      {
                        "bg-muted text-foreground": step.type === "script",
                        "text-muted-foreground hover:bg-muted/50":
                          step.type !== "script",
                      },
                    ]}
                    aria-pressed={step.type === "script" ? "true" : "false"}
                    onClick={() => setStep(step.id, { type: "script" })}
                  >
                    <T>Code</T>
                  </button>
                </div>
              </Show>
              <Show when={f.steps.length > 1}>
                <DeleteAction
                  ref={removesListItem}
                  id={`wf-step-remove-${step.id}`}
                  aria-label={t(msg("Remove step {{n}}"), {
                    n: n(),
                  })}
                  title={t(msg("Remove step"))}
                  onClick={(event) => removeStep(step.id, title(), event)}
                />
              </Show>
            </Show>
          </ActionRow>
        </div>
        <div id={bodyId}>
          <Show
            when={stepEditing(step)}
            fallback={
              <p class="whitespace-pre-wrap break-words text-sm">
                <Show
                  when={step.type === "script"}
                  fallback={
                    <GoalText
                      text={goalAsRead(step.goal)}
                      inputs={f.inputs}
                      earlier={f.steps.slice(0, i()).map((e, k) => ({
                        outputKey: e.outputKey,
                        name:
                          stepName(e)?.trim() ||
                          t(msg("Step {{n}}"), { n: k + 1 }),
                      }))}
                    />
                  }
                >
                  {scriptDescription(step.script, t)}
                </Show>
              </p>
            }
          >
            <Show
              when={step.type === "agentic"}
              fallback={
                <Textarea
                  ref={(el: HTMLTextAreaElement) => {
                    goalFields.set(step.id, el)
                    // A removed step leaves no textarea behind.
                  }}
                  aria-label={t(msg("Code for step {{n}}"), {
                    n: n(),
                  })}
                  value={step.script}
                  onInput={(e) =>
                    setStep(step.id, { script: e.currentTarget.value })
                  }
                  rows={4}
                  class="font-mono text-xs"
                  placeholder={t(
                    msg(
                      'Code that calls tools, e.g.\nconst r = tools.search_web({ queries: ["..."] })\nreturn r'
                    )
                  )}
                />
              }
            >
              <Textarea
                ref={(el: HTMLTextAreaElement) => {
                  goalFields.set(step.id, el)
                  // A removed step leaves no textarea behind.
                }}
                aria-label={t(msg("Goal for step {{n}}"), { n: n() })}
                value={step.goal}
                onInput={(e) =>
                  setStep(step.id, { goal: e.currentTarget.value })
                }
                rows={2}
                placeholder={t(
                  msg(
                    "What should this step do? e.g. Search my memories from the past week and summarize the themes."
                  )
                )}
              />
            </Show>
            {/* Which things that change each time this step reads, in
              their own names; and a way to add one where the caret is. */}
            <Show
              when={
                inputLabelsFor(step).length ||
                missingInputsFor(step).length ||
                namedInputs().length
              }
            >
              <div class="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <div class="flex min-w-0 flex-1 flex-col gap-1 text-xs">
                  <Show when={inputLabelsFor(step).length}>
                    <p class="text-muted-foreground">
                      {t(msg("Uses: {{inputs}}"), {
                        inputs: inputLabelsFor(step).join(", "),
                      })}
                    </p>
                  </Show>
                  <Show when={missingInputsFor(step).length}>
                    <p class="text-amber-700 dark:text-amber-400">
                      {t(
                        msg(
                          "Mentions an input that no longer exists: {{names}}"
                        ),
                        { names: missingInputsFor(step).join(", ") }
                      )}
                    </p>
                  </Show>
                </div>
                <Show when={namedInputs().length}>
                  <ActionRow>
                    <TextAction
                      disclosure
                      open={insertOpen() === step.id}
                      aria-expanded={
                        insertOpen() === step.id ? "true" : "false"
                      }
                      aria-controls={`wf-insert-${step.id}`}
                      onClick={() =>
                        setInsertOpen((open) =>
                          open === step.id ? null : step.id
                        )
                      }
                    >
                      <T>Insert an input</T>
                    </TextAction>
                  </ActionRow>
                </Show>
              </div>
            </Show>
            <Show when={insertOpen() === step.id && namedInputs().length}>
              <div
                id={`wf-insert-${step.id}`}
                role="group"
                aria-label={t(msg("Insert an input into step {{n}}"), {
                  n: n(),
                })}
                class="mt-2 flex flex-wrap gap-2"
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return
                  e.preventDefault()
                  setInsertOpen(null)
                  goalFields.get(step.id)?.focus()
                }}
              >
                <For each={namedInputs()}>
                  {(input, k) => (
                    <button
                      type="button"
                      ref={(el) => {
                        if (k() === 0) queueMicrotask(() => el.focus())
                      }}
                      class="min-h-11 rounded-full border border-border px-3 text-sm! hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
                      onClick={() => insertInput(step, input)}
                    >
                      {input.label.trim()}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </div>
        <Show when={!stepEditing(step) && missingInputsFor(step).length}>
          <p class="mt-2 text-xs text-amber-700 dark:text-amber-400">
            {t(msg("Mentions an input that no longer exists: {{names}}"), {
              names: missingInputsFor(step).join(", "),
            })}
          </p>
        </Show>
        {/* An app this step uses isn't connected: connect it right here. */}
        <For each={missingAppsFor(step)}>
          {(requirement) => (
            <p class="mt-2 text-sm" data-connect-app={requirement.app}>
              <ConnectAppButton requirement={requirement} look="text" />{" "}
              <span class="text-muted-foreground">
                <T>to use this.</T>
              </span>
            </p>
          )}
        </For>
        {/* What this step does without stopping to ask, each with a way to
          take it back. Sending or posting is said as a sentence of its own,
          since it reaches other people on every run. */}
        <Show when={quietTools().length}>
          <div class="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            <span>
              <T>Runs on its own:</T>
            </span>
            <For each={quietTools()}>
              {(tool) => (
                <span class="inline-flex items-center rounded-full border border-border pl-2 text-foreground">
                  {toolAction(tool, t)}
                  <button
                    type="button"
                    class="-my-3 inline-flex size-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:my-0 md:size-6"
                    aria-label={t(msg("Ask before step {{n}} {{action}}"), {
                      n: n(),
                      action: toolAction(tool, t),
                    })}
                    onClick={() => askBefore(step, tool)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              )}
            </For>
          </div>
        </Show>
        <For each={loudTools()}>
          {(tool) => (
            <p class="mt-2 text-sm font-medium text-foreground">
              {t(msg("{{action}} every time it runs, without asking."), {
                action: toolActionTitle(tool, t),
              })}{" "}
              <TextAction
                class="ml-1"
                aria-label={t(msg("Ask before step {{n}} {{action}}"), {
                  n: n(),
                  action: toolAction(tool, t),
                })}
                onClick={() => askBefore(step, tool)}
              >
                <T>Ask first</T>
              </TextAction>
            </p>
          )}
        </For>
        {/* Beyond the chat: what this step also does. */}
        <For each={extraOutward()}>
          {(tool) => (
            <p class="mt-2 text-sm font-medium text-foreground">
              {t(
                msg("{{action}} every time it runs. Your chat didn't do this."),
                {
                  action: toolActionTitle(tool, t),
                }
              )}
            </p>
          )}
        </For>
        <Show when={extraOther().length}>
          <p class="mt-2 text-xs text-muted-foreground">
            {t(msg("Your chat didn't do this: {{tools}}"), {
              tools: toolPhrases(extraOther()),
            })}
          </p>
        </Show>
        {/* A tool taken back. An AI step stops and asks; a code step can't,
          so it says what it can no longer do (and Create waits). */}
        <Show
          when={
            step.type === "script"
              ? cantAsk(step).length
              : step.askFirst?.length
          }
        >
          <p
            role="status"
            class="mt-2 text-sm text-[var(--app-warning,var(--foreground))]"
          >
            {step.type === "script"
              ? cantAskSentence(step, n(), true)
              : t(
                  msg(
                    "This step will stop and wait for you each time it {{actions}}."
                  ),
                  { actions: toolPhrases(step.askFirst ?? []) }
                )}{" "}
            <TextAction class="ml-1" onClick={() => undoAskBefore(step)}>
              <T>Undo</T>
            </TextAction>
          </p>
        </Show>
        {/* The backend's refusal, as a question on this step. */}
        <Show when={ask()}>
          {(current) => (
            <div
              data-needs-ok
              class={cn(
                "mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between",
                insetBox
              )}
            >
              <p
                id={`wf-needs-ok-${step.id}`}
                class="text-sm font-medium text-foreground"
              >
                {needsOkSentence(n(), current().tools)}
              </p>
              <ActionRow class="shrink-0 gap-x-3">
                <PrimaryAction
                  id={`wf-allow-${step.id}`}
                  aria-describedby={`wf-needs-ok-${step.id}`}
                  onClick={() => allow(step, current().tools)}
                >
                  <T>Allow</T>
                </PrimaryAction>
                <TextAction
                  onClick={() =>
                    void copyRefusalDetails(current().error, current().raw)
                  }
                >
                  <T>Copy details</T>
                </TextAction>
              </ActionRow>
            </div>
          )}
        </Show>
      </section>
    )
  }

  return (
    <form
      ref={(el: HTMLFormElement) => {
        formEl = el
      }}
      onSubmit={save}
      onKeyDown={holdEnterWhileTryLeads}
      class={cn(
        viewStack,
        // Room for the notice that stays at the top, so moving focus back up
        // doesn't stop with the control behind it.
        createdElsewhere() &&
          "[&_:is(a,button,input,select,textarea)]:scroll-mt-40"
      )}
    >
      <fieldset disabled={leaving() || submitting()} class="contents">
        <BackAction onClick={requestClose}>
          <LeaveLabel />
        </BackAction>

        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <Show
              when={fromChat()}
              fallback={
                <h3
                  ref={(el: HTMLHeadingElement) => {
                    viewHeading = el
                  }}
                  tabindex={-1}
                  class={cn(viewTitle, "focus:outline-none")}
                >
                  {isEdit() && !continuing() ? (
                    <T>Edit workflow</T>
                  ) : (
                    <T>New workflow</T>
                  )}
                </h3>
              }
            >
              {/* The draft's name is the title; click it to rename. */}
              <span id="wf-title-hint" class="sr-only">
                <T>Rename</T>
              </span>
              <Show
                when={renaming()}
                fallback={
                  <h3 class={viewTitle}>
                    <button
                      id="wf-title-button"
                      type="button"
                      class="group -mx-1 inline-flex min-h-11 items-center gap-2 rounded-md px-1 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
                      aria-describedby="wf-title-hint"
                      onKeyDown={ignoreHeldEnter}
                      onClick={startRename}
                    >
                      <span>{f.name.trim() || <T>New workflow</T>}</span>
                      <Pencil
                        size={14}
                        aria-hidden="true"
                        class="shrink-0 text-muted-foreground group-hover:text-foreground"
                      />
                    </button>
                  </h3>
                }
              >
                <Input
                  ref={(el: HTMLInputElement) =>
                    queueMicrotask(() => {
                      el.focus()
                      el.select()
                    })
                  }
                  aria-label={t(msg("Workflow name"))}
                  value={f.name}
                  class="text-xl! font-semibold"
                  onInput={(e) => {
                    const value = e.currentTarget.value
                    set((s) => {
                      s.name = value
                    })
                  }}
                  onKeyDown={(e) => {
                    if (isComposingKey(e)) {
                      // Settings would blur the field on Escape and commit the draft.
                      if (e.key === "Escape") e.stopPropagation()
                      return
                    }
                    if (e.key === "Enter" || e.key === "Escape") {
                      e.preventDefault()
                      if (e.key === "Enter" && e.repeat) return
                      finishRename(e.key)
                    }
                  }}
                  onBlur={() => renaming() && finishRename("blur")}
                />
              </Show>
            </Show>
            {/* Only a blank page needs telling what to do: once there is a
                workflow, what it does is the next thing on the page. */}
            <Show when={fromChat() || bare()}>
              <p class="mt-1 text-sm text-muted-foreground">
                {fromChat() ? (
                  <T>From your chat · review and create</T>
                ) : (
                  <T>
                    Say what you want done and when. Ditto drafts it, shows you
                    what it will do, and you can try it before it runs for real.
                  </T>
                )}
              </p>
            </Show>
            <Show when={toolsNotInTraceLine()}>
              <p class="mt-1 text-sm text-muted-foreground">
                {toolsNotInTraceLine()}
              </p>
            </Show>
          </div>
          <Show when={isEdit() && props.onViewRuns}>
            <ActionRow class="shrink-0">
              <TextAction
                onClick={() => runAfterSurfaceLeave(() => props.onViewRuns?.())}
              >
                <T>View runs</T>
              </TextAction>
            </ActionRow>
          </Show>
        </div>

        {/* Trying it once: only ever on a tap. One line; Create never waits
          for it. */}
        <Show when={tryAvailable()}>
          <div
            ref={(el) => (tryStatusEl = el)}
            // Focusable from code only: where focus lands when a try starts
            // from the action row.
            tabindex={-1}
            role="group"
            aria-label={t(msg("Trying it once"))}
            // Empty until a try (or what one needs) has something to say.
            // Out of the flow while empty so it adds no gap under the title,
            // but still rendered: a try started from the action row focuses
            // it before its first line paints.
            class="rounded-md empty:absolute focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <RehearsalStatus
              phase={rehearsal.phase()}
              view={tryView()}
              held={shownTry()?.held}
              limits={shownTry()?.limits}
              stale={tryStale()}
              fix={
                offeredFix()
                  ? {
                      note: offeredFix()!.note,
                      changes: offeredFix()!.changes,
                    }
                  : undefined
              }
              fixUsed={usedFix() ? { note: usedFix()!.note } : undefined}
              fixNote={
                rehearsal.result()?.repairedSpec
                  ? undefined
                  : rehearsal.result()?.repairNote || undefined
              }
              firstTry={
                usedFix() && rehearsal.result()?.firstTry?.summary
                  ? {
                      summary: rehearsal.result()!.firstTry!.summary,
                      steps: rehearsal.result()!.firstTry!.steps,
                    }
                  : undefined
              }
              fixTry={fixTry()}
              onUseFix={useFix}
              onUndoFix={undoFix}
              canTry={canTry()}
              // In the plain editor a try is started from the buttons at the
              // bottom, once: this line reports it, and offers it here only
              // for what it needs first (a value to try with). A draft from a
              // chat keeps its one quiet line up here.
              // A guide has nothing to try, here as at the bottom.
              offerTry={
                !inChat() &&
                !validationError() &&
                (fromChat() || tryNeeds().length > 0)
              }
              needs={tryNeeds()}
              onNeed={(name, value) =>
                setTryValues((values) => ({ ...values, [name]: value }))
              }
              onTry={tryNow}
              onCancel={rehearsal.cancel}
            />
          </div>
        </Show>

        {/* Draft autosave notice (drafts only; a chat draft skips the
          reassurance to keep the page to the draft itself) + failure warning. */}
        <Show when={!savedWorkflow() && !fromChat()}>
          {/* The live region stays mounted so the first "Saving draft…" is
              announced; while it is empty it sits out of the flow. */}
          <p
            class={cn(helperText, "empty:absolute")}
            role="status"
            aria-live="polite"
          >
            {draft.lastError() ||
            createdElsewhere() ? null : draft.pending() ? (
              <T>Saving draft…</T>
            ) : draft.draftId() ? (
              <T>Draft saved.</T>
            ) : null}
          </p>
        </Show>
        <Show when={createdElsewhere()}>
          <div
            ref={(el) => {
              draftAlertEl = el
            }}
            tabindex={-1}
            role="alert"
            data-testid="workflow-created-elsewhere"
            // Stays in view while typing further down: nothing else there says
            // that the text is no longer saved.
            class="sticky top-0 z-20 flex flex-col gap-1 rounded-lg border border-border bg-muted p-3 text-sm shadow-md"
          >
            <p class="font-medium">
              <T>This workflow was already created</T>
            </p>
            <p>
              <T>
                It was created in another tab or on another device, so changes
                made here aren't saved. Copy anything you want to keep, then
                open the workflow.
              </T>
            </p>
          </div>
        </Show>
        <Show
          when={!savedWorkflow() && !createdElsewhere() && draft.lastError()}
        >
          <div
            ref={(el) => {
              draftAlertEl = el
            }}
            tabindex={-1}
            role="alert"
            class="flex flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-[var(--app-danger,var(--destructive))]"
          >
            <Show
              when={draftLimit()}
              fallback={
                <p>
                  <T>
                    Couldn't save your draft. Your recent changes aren't stored
                    yet. Stay here and retry before leaving.
                  </T>
                </p>
              }
            >
              {(limit) => (
                <>
                  <p class="font-medium">{limit().title}</p>
                  <p>{limit().message}</p>
                </>
              )}
            </Show>
            <ActionRow>
              <Show when={draftLimit() && canOpenPlansBeside()}>
                <SecondaryAction onClick={() => void seePlans()}>
                  <T>See plans</T>
                </SecondaryAction>
              </Show>
              <SecondaryAction onClick={() => void saveDraftBeforeLeave()}>
                <T>Retry saving draft</T>
              </SecondaryAction>
              {/* A save already on its way can't be called back, and would keep
                  the draft after "without saving". */}
              <TextAction
                disabled={draft.saving()}
                onClick={leaveWithoutSaving}
              >
                <T>Leave without saving</T>
              </TextAction>
            </ActionRow>
          </div>
        </Show>

        {/* What the workflow does comes first, as soon as there is one; the
          box to describe a change sits right under it. */}
        <Show when={outline.blocks().length > 0}>
          <section aria-labelledby="wf-outline-heading" class={sectionStack}>
            <h4 id="wf-outline-heading" class={sectionHeading}>
              <T>What it does</T>
            </h4>
            <Show when={!generating() && taskSentence()}>
              <p class="text-sm text-pretty" data-testid="workflow-task">
                {taskSentence()}
              </p>
            </Show>
            {/* Only a workflow with a plan can be changed here: the change is
                made to the plan, and the steps are assembled again from it. */}
            <WorkflowOutline
              blocks={outline.blocks()}
              aria-labelledby="wf-outline-heading"
              onEdit={
                outlineEditable() ? (edit) => void runGenerate(edit) : undefined
              }
              busy={generating()}
              pending={pendingBlock() ?? undefined}
              changed={changedBlock() ?? undefined}
              resultFor={triedResult()}
              unsent={unsentOnOutline}
            />
            <Show when={outlineEditable() && !generating()}>
              <p class={helperText} data-testid="workflow-outline-hint">
                <T>Tap an underlined part to change it.</T>
              </p>
            </Show>
            {/* A change made on the outline that did not go through is said
                here, where it was made, as well as in the box below. */}
            <Show when={outlineError()}>
              <p class="text-xs text-destructive" role="alert">
                {outlineError()}
              </p>
            </Show>
            <Show when={handEdited()}>
              <p class={helperText} data-testid="workflow-outline-hand-edited">
                <T>
                  You changed the steps yourself, so this is read from them and
                  its parts can't be tapped. Describe a change below instead.
                </T>
              </p>
            </Show>
          </section>
        </Show>

        {/* The outline's place while it is read: what is below it, and may be
          in use already, stays where it is when the outline arrives. */}
        <Show when={outline.pending() && !generating()}>
          <section
            aria-labelledby="wf-outline-pending-heading"
            aria-busy="true"
            class={sectionStack}
            data-testid="workflow-outline-pending"
          >
            <h4 id="wf-outline-pending-heading" class={sectionHeading}>
              <T>What it does</T>
            </h4>
            <div aria-hidden="true" class="flex flex-col gap-2">
              <For each={recipeSpec()?.steps ?? []} keyed={false}>
                {(step) => (
                  // An AI step's row also has "What Ditto is told".
                  <Skeleton
                    class={cn(
                      "rounded-lg",
                      step().kind === "agentic" ? "h-[70px]" : "h-[42px]"
                    )}
                  />
                )}
              </For>
            </div>
          </section>
        </Show>

        {/* Describe it, Ditto drafts it. Always available — for a new or
          existing workflow, in the simple list or the graph editor. Rich goals
          ("until X", "at the same time", "if Y then Z") become branches, bounded
          loops, and parallel steps in the graph editor. A draft from a chat
          already has its steps, so there it waits behind "Change something…"
          and redrafts from the same chat. */}
        <Show
          when={!fromChat() || reviseOpen()}
          fallback={
            <ActionRow>
              <TextAction
                aria-expanded="false"
                onClick={() => setReviseOpen(true)}
              >
                <T>Change something…</T>
              </TextAction>
            </ActionRow>
          }
        >
          <div class="rounded-xl border border-primary/30 bg-primary/5 p-4">
            <label
              for="wf-describe"
              class={cn("flex items-center gap-1.5", fieldLabel)}
            >
              <Sparkles size={14} class="text-primary" aria-hidden="true" />
              <Switch>
                <Match when={pendingQuestion()}>
                  <T>Ditto needs one thing first</T>
                </Match>
                <Match when={fromChat() || props.revisePrompt}>
                  <T>What should change?</T>
                </Match>
                <Match when={describingChange()}>
                  <T>Describe a change, and Ditto makes it</T>
                </Match>
                <Match when={true}>
                  <T>Describe it, and Ditto drafts it</T>
                </Match>
              </Switch>
            </label>
            <Show when={pendingQuestion()}>
              {(q) => (
                <div class="mt-1" role="status" aria-live="polite">
                  <p class="text-sm" data-testid="workflow-question">
                    {q().question}
                  </p>
                  <button
                    type="button"
                    class="mt-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                    onClick={askSomethingElse}
                  >
                    <T>Change my request instead</T>
                  </button>
                </div>
              )}
            </Show>
            <div class="mt-1 flex flex-col gap-3">
              <Textarea
                id="wf-describe"
                ref={(el: HTMLTextAreaElement) => {
                  if (fromChat() || props.revisePrompt)
                    queueMicrotask(() => el.focus())
                }}
                value={prompt()}
                onInput={(e) => setPrompt(e.currentTarget.value)}
                rows={2}
                // The visible label names the box, except while it holds the
                // answer to Ditto's question.
                aria-label={
                  pendingQuestion() ? t(msg("Your answer")) : undefined
                }
                placeholder={
                  pendingQuestion()
                    ? t(msg("Type your answer"))
                    : fromChat()
                      ? t(msg("e.g. also email me the result"))
                      : describingChange()
                        ? t(
                            msg(
                              "e.g. also post the summary to Slack, and keep revising the draft until it's approved"
                            )
                          )
                        : t(
                            msg(
                              "e.g. Every Monday, gather my open PRs and email me a summary"
                            )
                          )
                }
              />
              <ActionRow>
                <PrimaryAction
                  onClick={generate}
                  disabled={generating() || !prompt().trim()}
                >
                  <Show
                    when={generating()}
                    fallback={
                      <Switch>
                        <Match when={pendingQuestion()}>
                          <T>Answer</T>
                        </Match>
                        <Match when={fromChat()}>
                          <T>Redraft</T>
                        </Match>
                        <Match when={describingChange()}>
                          <T>Change it</T>
                        </Match>
                        <Match when={true}>
                          <T>Draft it</T>
                        </Match>
                      </Switch>
                    }
                  >
                    <Loader2
                      size={14}
                      class="animate-spin motion-reduce:animate-none"
                    />{" "}
                    <T>Drafting…</T>
                  </Show>
                </PrimaryAction>
                {/* While it drafts, Cancel stops the draft; otherwise (a
                    draft from a chat) it folds "Change something…" away. */}
                <Show when={fromChat() || generating()}>
                  <SecondaryAction
                    data-cancel-drafting={generating() ? "" : undefined}
                    onClick={() => {
                      if (generating()) {
                        cancelGenerate()
                        return
                      }
                      // Given up, like Cancel on the outline: kept out of
                      // sight, it would still be left out of the workflow.
                      setPendingQuestion(null)
                      setPrompt("")
                      setReviseOpen(false)
                      setGenError("")
                      setGenRefusal(null)
                    }}
                  >
                    <T>Cancel</T>
                  </SecondaryAction>
                </Show>
              </ActionRow>
              <Show when={!generating()}>
                <p class={helperText} data-testid="workflow-draft-cost">
                  <Show
                    when={draftCredits() > 0}
                    fallback={<T>Drafting can use credits.</T>}
                  >
                    {t(msg("Ditto used {{credits}} to draft this."), {
                      credits: fmtCost(draftCredits() / CREDITS_PER_MILLICENT),
                    })}
                  </Show>
                </p>
                {/* A refused draft says it is out of credits itself. */}
                <Show when={!genRefusal() && lowDraftCredits()}>
                  {(left) => (
                    <p class={helperText} data-testid="workflow-draft-low">
                      {left().credits > 0
                        ? t(
                            msg(
                              "You have {{credits}} left. A draft can cost more than that and take your balance below zero."
                            ),
                            {
                              credits: fmtCost(
                                left().credits / CREDITS_PER_MILLICENT
                              ),
                            }
                          )
                        : t(
                            msg(
                              "You're out of credits, so Ditto may not be able to draft this until you add some."
                            )
                          )}
                    </p>
                  )}
                </Show>
              </Show>
            </div>
            <Show when={genError()}>
              {/* A change made on the outline is announced there instead. */}
              <p
                class="mt-2 text-xs text-destructive"
                role={onOutline() ? undefined : "alert"}
              >
                {genError()}
              </p>
            </Show>
            <Show when={genRefusal()}>
              {(refusal) => (
                <Show when={errorActionLabel(refusal().action!, t)}>
                  {(label) => (
                    <TextAction
                      class="mt-2"
                      onClick={() =>
                        errorActionHandler(refusal().action)?.(refusal())
                      }
                    >
                      {label()}
                    </TextAction>
                  )}
                </Show>
              )}
            </Show>
            <Show when={generating() && stage()}>
              {(at) => (
                <WorkflowBuildProgress stage={at()} change={changing()} />
              )}
            </Show>
            {/* Once there is an outline, it says what the workflow does (with
                this sentence above it); the card is for while Ditto builds. */}
            <Show
              when={
                generating() ||
                (outline.blocks().length === 0 &&
                  (!plan()?.task || taskSentence()))
                  ? plan()
                  : undefined
              }
            >
              {(p) => (
                <div
                  class="mt-2 rounded-md border border-border bg-background p-2.5 text-sm"
                  role="status"
                  aria-live="polite"
                  data-testid="workflow-plan"
                >
                  <p class="font-medium">
                    {generating() ? (
                      <T>The plan</T>
                    ) : (
                      <T>Here's what it does</T>
                    )}
                  </p>
                  <Show when={p().task}>
                    <p class="mt-1">{p().task}</p>
                  </Show>
                  {/* The outline below says the same in full once known. */}
                  <Show
                    when={
                      planSteps(p()).length > 0 && outline.blocks().length === 0
                    }
                  >
                    <ol class="mt-1 flex list-decimal flex-col gap-0.5 pl-5">
                      <For each={planSteps(p())}>{(s) => <li>{s}</li>}</For>
                    </ol>
                  </Show>
                </div>
              )}
            </Show>
            <Show when={fixedNotes().length > 0}>
              <div
                class="mt-2 rounded-md border border-border bg-background p-2.5 text-sm"
                role="status"
                data-testid="workflow-fixed"
              >
                <p class="font-medium">
                  <T>Ditto checked this and fixed it before showing you</T>
                </p>
                <ul class="mt-1 flex list-disc flex-col gap-0.5 pl-5 text-muted-foreground">
                  <For each={fixedNotes()}>{(n) => <li>{n}</li>}</For>
                </ul>
              </div>
            </Show>
            <Show when={unfinished()}>
              <p
                class="mt-2 text-xs text-destructive"
                role="status"
                data-testid="workflow-unfinished"
              >
                <T>
                  Ditto couldn't finish this draft. Check each step before you
                  save, or describe it differently.
                </T>
              </p>
            </Show>
            <Show when={unmet().length > 0}>
              <div
                class="mt-2 rounded-md border border-border bg-background p-2.5 text-sm"
                role="status"
                aria-live="polite"
                data-testid="workflow-unmet"
              >
                <p class="font-medium">
                  {declined() ? (
                    <T>Ditto can't build this yet</T>
                  ) : (
                    <T>Good to know</T>
                  )}
                </p>
                <ul class="mt-1 flex list-disc flex-col gap-1 pl-5">
                  <For each={unmet()}>
                    {(u) => (
                      <li>
                        <Switch>
                          <Match when={u.instead}>
                            {t(msg("It can't {{need}}, so it {{instead}}."), {
                              need: u.need,
                              instead: u.instead,
                            })}
                          </Match>
                          <Match when={u.kind === "connect_app" && u.app}>
                            <span>
                              {t(msg("To {{need}}, connect {{app}} first."), {
                                need: u.need,
                                app: u.app,
                              })}
                            </span>
                            {/* An app from Ditto's catalog connects right here. */}
                            <Show
                              when={u.appSlug && u.appProvider === "composio"}
                            >
                              <span class="ml-2 inline-block align-middle">
                                <ConnectAppButton
                                  size="xs"
                                  requirement={{
                                    app: u.app,
                                    tools: [],
                                    connect: {
                                      kind: "composio",
                                      toolkit: u.appSlug,
                                    },
                                  }}
                                />
                              </span>
                            </Show>
                          </Match>
                          <Match when={u.kind === "connect_app"}>
                            {t(
                              msg(
                                "To {{need}}, connect an app that can do it first."
                              ),
                              { need: u.need }
                            )}
                          </Match>
                          <Match when={true}>
                            {t(msg("A workflow can't {{need}}."), {
                              need: u.need,
                            })}
                          </Match>
                        </Switch>
                      </li>
                    )}
                  </For>
                </ul>
                <Show when={declined()}>
                  <div class="mt-2 flex flex-wrap items-center gap-2">
                    <Show when={unmet().some((u) => u.kind === "connect_app")}>
                      <SecondaryAction
                        onClick={() =>
                          runAfterSurfaceLeave(() => requestSettings("apps"))
                        }
                      >
                        <T>Open Connectors</T>
                      </SecondaryAction>
                    </Show>
                    <span class="text-xs text-muted-foreground">
                      <T>
                        Once it is connected, try again. You can also change the
                        request above.
                      </T>
                    </span>
                  </div>
                </Show>
              </div>
            </Show>
          </div>
        </Show>

        <Show when={bare() && props.starters}>
          {(starters) => starters()()}
        </Show>

        <Show when={!fromChat()}>
          <label class={[fieldStack, { hidden: bare() }]}>
            <span class={fieldLabel}>
              <T>Name</T>
            </span>
            <Input
              value={f.name}
              onInput={(e) => {
                const value = e.currentTarget.value
                set((s) => {
                  s.name = value
                })
              }}
              placeholder={t(msg("e.g. Weekly research digest"))}
            />
          </label>
        </Show>

        {/* Simple step list. Stays mounted (hidden) under the graph editor. */}
        <div class={[viewStack, { hidden: advanced() }]}>
          {/* The detail behind the outline, one tap away: the things that
              change each time (when there are none yet) and the steps. */}
          <Show when={stepsFoldable()}>
            <ActionRow>
              <TextAction
                disclosure
                open={!stepsFolded()}
                aria-expanded={!stepsFolded() ? "true" : "false"}
                aria-controls="wf-steps-body"
                id="wf-steps-toggle"
                data-testid="workflow-edit-steps"
                onClick={() => setStepsOpen(stepsFolded())}
              >
                <Show when={blank()} fallback={<T>More options</T>}>
                  <T>Or build the steps yourself</T>
                </Show>
              </TextAction>
            </ActionRow>
          </Show>
          {/* Nothing varies between runs of a workflow that does not exist
              yet: inputs appear once there is something to give them to.
              With none set, the way to add one waits with the steps. */}
          <Show
            when={
              (!blank() || f.inputs.length > 0) &&
              (inputsShown() || !stepsFolded())
            }
          >
            {/* A problem on an input opens the form, so it is said on the
              input it is about. */}
            <Show
              when={
                inputsOpen() ||
                inputIssues().length > 0 ||
                unanswerable().length > 0
              }
              fallback={inputsSummary()}
            >
              <WorkflowInputsSection
                inputs={f.inputs}
                problems={inputIssues()}
                usedBy={stepsUsing}
                scheduled={scheduled()}
                onAdd={addInput}
                onLabel={renameInput}
                onLabelDone={settleInputNames}
                onShape={setInputShape}
                onOptions={setInputOptions}
                onAllowOther={setInputAllowOther}
                onDefault={setInputDefault}
                onRequired={(id, required) => setInput(id, { required })}
                onRemove={removeInput}
              />
            </Show>
          </Show>
          <section aria-labelledby="wf-steps-heading" class={sectionStack}>
            <h4
              id="wf-steps-heading"
              class={[sectionHeading, { "sr-only": blank() || stepsFolded() }]}
            >
              <T>Steps</T>
            </h4>
            {/* Folded, not unmounted: what is typed in a step stays, and a
                step's Allow button can still be found and scrolled to. */}
            <div
              id="wf-steps-body"
              ref={(el: HTMLDivElement) => {
                stepsBodyEl = el
              }}
              // Remove hands focus to Undo and Undo hands it back.
              onKeyDown={ignoreHeldEnter}
              onFocusIn={keepStepsOpen}
              class={[sectionStack, { hidden: stepsFolded() }]}
            >
              <For each={f.steps}>
                {(step, i) => (
                  <>
                    <Show when={lastRemoved() && removedAt() === i()}>
                      {removedStepNotice()}
                    </Show>
                    {stepCard(step, i)}
                  </>
                )}
              </For>
              <Show when={lastRemoved() && removedAt() >= f.steps.length}>
                {removedStepNotice()}
              </Show>
              {/* Two rows on a phone, so each link keeps its own 44px. */}
              <div class="flex flex-col sm:flex-row sm:flex-wrap sm:justify-between sm:gap-x-4">
                <ActionRow>
                  <TextAction
                    ref={(el: HTMLButtonElement) => {
                      addStepEl = el
                    }}
                    onClick={addStep}
                  >
                    <T>Add step</T>
                  </TextAction>
                </ActionRow>
                {/* Branches/loops/parallel — the same page, inline, no navigation. */}
                <Show when={technical()}>
                  <ActionRow>
                    <TextAction
                      ref={(el: HTMLButtonElement) => {
                        openGraphEl = el
                      }}
                      onClick={openGraph}
                    >
                      <T>Need branches or loops? Open the graph editor</T>
                    </TextAction>
                  </ActionRow>
                </Show>
              </div>
              {/* How it is built, for the people who want it: whether each
                  step is run by AI or by code, the code, and the graph
                  editor. Remembered on this device. */}
              <ActionRow>
                <TextAction
                  aria-pressed={technical() ? "true" : "false"}
                  data-testid="workflow-technical-details"
                  onClick={() => setShowTechnicalDetails(!technical())}
                >
                  <Show
                    when={technical()}
                    fallback={<T>Show technical details</T>}
                  >
                    <T>Hide technical details</T>
                  </Show>
                </TextAction>
              </ActionRow>
            </div>
          </section>
        </div>

        {/* Graph editor: an in-place expansion of this same page. Its work goes
          into the simple steps on the way back (see backToSimple). */}
        <Show when={advanced()}>
          <div class={sectionStack}>
            <div class="flex items-center justify-between gap-2">
              <BackAction
                ref={(el: HTMLButtonElement) => {
                  backToSimpleEl = el
                }}
                onClick={(event) => void backToSimple(event)}
              >
                <T>Back to simple steps</T>
              </BackAction>
              <span class={cn("flex items-center gap-1.5", helperText)}>
                <Network size={13} aria-hidden="true" /> <T>Graph editor</T>
              </span>
            </div>
            <div class={cardBox}>
              <RecipeForm
                embedded
                ownRecipeId={
                  props.existing?.recipeId ?? createdId() ?? undefined
                }
                initialSpec={advSpec() ?? undefined}
                onReady={setAdvHandle}
                onDone={requestClose}
              />
            </div>
          </div>
        </Show>

        <div class={{ hidden: bare(), contents: !bare() }}>
          {scheduleFieldset()}
          <Show when={!inChat()}>
            <WorkflowOwnershipFields
              owner={owner()}
              outputRouting={outputRouting()}
              notifyWhenUnset={savedWorkflow() ? "every" : "matters"}
              notifyReplay={
                // The runs were judged by the saved note, so a new one has
                // no history to show.
                <Show
                  when={
                    savedWorkflow() &&
                    (outputRouting()?.notify?.about ?? "") === savedNotifyAbout
                      ? props.existing?.recipeId
                      : undefined
                  }
                >
                  {(recipeId) => (
                    <InterruptReplay
                      recipeId={recipeId()}
                      when={outputRouting()?.notify?.when ?? "every"}
                    />
                  )}
                </Show>
              }
              onChangeOwner={(next) => {
                setOwner(next)
                if (savedWorkflow()) setUnsaved(true)
              }}
              onChangeRouting={(next) => {
                setOutputRouting(next)
                if (savedWorkflow()) setUnsaved(true)
              }}
            />
          </Show>
        </div>

        {/* The consent for what runs without asking: pressing Create (or
          Save) is the agreement, so it sits right above that button. */}
        <Show when={autoRunTools().length}>
          <p
            id="wf-auto-run"
            class="flex items-start gap-2 text-sm text-foreground"
          >
            <ShieldCheck
              size={16}
              class="mt-0.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span>
              {t(msg("Runs on its own without asking: {{tools}}."), {
                tools: toolPhrases(autoRunTools()),
              })}{" "}
              {isEdit() ? (
                <T>Saving the workflow allows this.</T>
              ) : (
                <T>Creating the workflow allows this.</T>
              )}
            </span>
          </p>
        </Show>

        {/* An app a step needs isn't connected: said, never a silent block.
          Create still works; runs stop where the app is needed. */}
        <Show when={notConnected().length}>
          <p
            id="wf-missing-apps"
            class="text-sm text-muted-foreground"
            data-missing-apps
          >
            {t(
              msg(
                "{{apps}} isn't connected yet. You can create this now; runs will stop where it's needed until you connect it."
              ),
              {
                apps: andList(
                  notConnected().map((r) => r.app),
                  t
                ),
              }
            )}
            <Show when={advanced()}>
              <For each={notConnected()}>
                {(requirement) => (
                  <>
                    {" "}
                    <ConnectAppButton requirement={requirement} look="text" />
                  </>
                )}
              </For>
            </Show>
          </p>
        </Show>

        <Show when={createError() && !bare()}>
          <p id="wf-create-error" class="text-sm text-destructive">
            {createError()}
          </p>
        </Show>
        <Show when={!createError() && serverError()}>
          <p id="wf-save-error" role="alert" class="text-sm text-destructive">
            {serverError()}
          </p>
        </Show>
        {/* The workflow exists; only its schedule is missing. */}
        <Show when={scheduleUnsaved()}>
          <p
            id="wf-schedule-unsaved"
            role="alert"
            class="text-sm text-destructive"
          >
            <T>
              The workflow was created, but its schedule wasn't saved. Try
              again.
            </T>
          </p>
        </Show>

        <Show when={tryFirst() || tryBeside()}>
          <p id="wf-try-first-note" class="text-sm text-muted-foreground">
            <T>
              Trying it runs it once now, without posting or sending anything.
              Free.
            </T>
            <Show when={tryMissing().length}>
              {" "}
              <span class="text-foreground">
                {t(msg("It needs a value for {{inputs}} first."), {
                  inputs: andList(tryMissing().map(inputLabel), t),
                })}
              </span>
            </Show>
          </p>
        </Show>

        <Show when={triedShort() && !createdId()}>
          <p id="wf-tried-short" class="text-sm text-muted-foreground">
            <Show
              when={isEdit() && !continuing()}
              fallback={
                <T>
                  It didn't work fully when tried. You can still create it, or
                  change something first.
                </T>
              }
            >
              <T>
                It didn't work fully when tried. You can still save it, or
                change something first.
              </T>
            </Show>
          </p>
        </Show>

        {/* Ditto changed a saved workflow here: it is not kept until saved. */}
        <Show when={unsaved() && !saving()}>
          <p
            id="wf-unsaved"
            class="text-sm text-muted-foreground"
            role="status"
            data-testid="workflow-unsaved"
          >
            <T>Your changes aren't saved yet.</T>
          </p>
        </Show>

        {/* Why the last save failed, with its reference (FB-77). The
          button below keeps its name: "Try again" beside "Try it" didn't
          say which of the two it would do. */}
        <Show when={saveFailure()}>
          {(failure) => (
            <div
              id="wf-save-failure"
              role={scheduleUnsaved() ? undefined : "alert"}
              class="flex flex-col gap-1 text-sm"
              data-testid="workflow-save-failure"
            >
              <Show when={!scheduleUnsaved()}>
                <p class="font-medium text-destructive">
                  {failure().error.title}
                </p>
              </Show>
              <p class="text-destructive">{failure().error.message}</p>
              <p class="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                <Show when={failure().error.referenceId}>
                  {(ref) => (
                    <span data-testid="workflow-save-ref">
                      {t(msg("Reference: {{ref}}"), { ref: ref() })}
                    </span>
                  )}
                </Show>
                <Show
                  when={
                    failure().error.action === "upgrade" && canOpenPlansBeside()
                  }
                >
                  <TextAction onClick={() => void seePlans()}>
                    <T>See plans</T>
                  </TextAction>
                </Show>
                <TextAction onClick={() => void copySaveFailure()}>
                  <T>Copy details</T>
                </TextAction>
              </p>
            </div>
          )}
        </Show>

        {/* What Create/Save is doing right now, step by step (FB-77). */}
        <Show when={submitting() && savePhase()}>
          {(phase) => (
            <WorkflowSaveProgress
              steps={saveSteps()}
              phase={phase()}
              slow={saveSlow()}
              edit={isEdit()}
            />
          )}
        </Show>

        <ActionRow class={bare() ? "hidden" : undefined}>
          {/* A new workflow nobody has tried yet: trying it is the main thing
            to do next. Creating it untried stays one tap away. */}
          <Show when={tryFirst()}>
            <PrimaryAction
              type="button"
              disabled={!canTry() && !(tryMissing().length && !saving())}
              aria-describedby="wf-try-first-note"
              // It scrolls to the report at the top of the page.
              ref={movesWhatIsUnderPointer}
              onClick={tryFromActions}
            >
              {tryStale() ? <T>Try it again</T> : <T>Try it</T>}
            </PrimaryAction>
          </Show>
          {/* One button, so focus and state survive the switch: it only
            goes quiet while Try leads. */}
          <PrimaryAction
            quiet={tryFirst()}
            type="submit"
            disabled={saving() || (!createdElsewhere() && !!createError())}
            aria-describedby={
              [
                autoRunTools().length ? "wf-auto-run" : "",
                notConnected().length ? "wf-missing-apps" : "",
                createError() ? "wf-create-error" : "",
                serverError() ? "wf-save-error" : "",
                scheduleUnsaved() ? "wf-schedule-unsaved" : "",
                saveFailure() ? "wf-save-failure" : "",
                triedShort() && !createdId() ? "wf-tried-short" : "",
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
          >
            {saving() ? (
              <T>Saving…</T>
            ) : createdElsewhere() ? (
              <T>Open workflow</T>
            ) : savedWorkflow() ? (
              <T>Save workflow</T>
            ) : createdId() ? (
              // Created already: what is left is its schedule.
              scheduled() ? (
                <T>Save schedule</T>
              ) : (
                <T>Open workflow</T>
              )
            ) : (
              <T>Create workflow</T>
            )}
          </PrimaryAction>
          {/* A saved workflow can be tried from here too: saving leads. */}
          <Show when={tryBeside()}>
            <SecondaryAction
              disabled={!canTry() && !(tryMissing().length && !saving())}
              aria-describedby="wf-try-first-note"
              // It scrolls to the report at the top of the page.
              ref={movesWhatIsUnderPointer}
              onClick={tryFromActions}
            >
              {tryStale() ? <T>Try it again</T> : <T>Try it</T>}
            </SecondaryAction>
          </Show>
          <Show
            when={createdId()}
            fallback={
              <SecondaryAction onClick={requestClose}>
                <LeaveLabel />
              </SecondaryAction>
            }
          >
            {/* "Cancel" would be untrue: the workflow is there. */}
            <Show when={scheduled()}>
              <SecondaryAction onClick={openCreated}>
                <T>Open it without a schedule</T>
              </SecondaryAction>
            </Show>
          </Show>
        </ActionRow>
      </fieldset>
    </form>
  )
}

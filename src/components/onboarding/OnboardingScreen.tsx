import { useNavigate, useSearchParams } from "@solidjs/router"
import { ArrowLeft, Check, Coins, Minus, Sparkles } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Loading,
  Match,
  Show,
  Switch,
} from "solid-js"
import { isCrossToolIntent } from "@/api/crossTool"
import { OnboardingTemplateSchema } from "@/api/onboarding"
import type {
  OnboardingProfilePatch,
  OnboardingRole,
} from "@/api/onboardingProfile"
import DittoLogo from "@/components/brand/DittoLogo"
import DittoStepDots from "@/components/brand/DittoStepDots"
import AgentStep from "@/components/onboarding/steps/AgentStep"
import AppsStep from "@/components/onboarding/steps/AppsStep"
import DoneStep, {
  type DoneSummaryItem,
} from "@/components/onboarding/steps/DoneStep"
import HandleStep from "@/components/onboarding/steps/HandleStep"
import NotificationsStep from "@/components/onboarding/steps/NotificationsStep"
import RoleStep from "@/components/onboarding/steps/RoleStep"
import TermsStep from "@/components/onboarding/steps/TermsStep"
import BriefStep from "@/components/onboarding/crosstool/BriefStep"
import ConnectStep from "@/components/onboarding/crosstool/ConnectStep"
import CrossToolDone from "@/components/onboarding/crosstool/CrossToolDone"
import CrossToolSample from "@/components/onboarding/crosstool/CrossToolSample"
import ToolsStep from "@/components/onboarding/crosstool/ToolsStep"
import VerifyStep from "@/components/onboarding/crosstool/VerifyStep"
import {
  crossToolIntentFrom,
  type CrossToolStepID,
  crossToolStepResolved,
} from "@/components/onboarding/crossToolModel"
import {
  buildOnboardingSteps,
  type OnboardingStepID,
  ROLE_OPTIONS,
  safeReturnPath,
  stepProgress,
  wantsCodingAgentStep,
} from "@/components/onboarding/onboardingModel"
import {
  FLAG_CHAT_ONBOARDING,
  FLAG_CONVERSATIONAL_ONBOARDING,
} from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { reportCrossToolEvent, useCrossTool } from "@/hooks/useCrossTool"
import { useFeature, useFeaturesAnswer } from "@/hooks/useFeatures"
import { useOnboardingJourney } from "@/hooks/useOnboarding"
import {
  useOnboardingProfile,
  usePatchOnboardingProfile,
} from "@/hooks/useOnboardingProfile"
import {
  hasAcceptedCurrentTOS,
  useTermsOfService,
} from "@/hooks/useTermsOfService"
import { useUser } from "@/hooks/useUser"
import { msg, T, useT } from "@/i18n"
import {
  effectiveOnboardingProfile,
  onboardingLocalRevision,
} from "@/lib/onboardingLocalState"
import {
  inConversationalOnboarding,
  setupStale,
} from "@/lib/conversationalOnboarding"
import { rememberLanding } from "@/lib/landingNote"
import { parseOnboardingAcquisition } from "@/lib/onboardingIntent"
import {
  forgetCrossToolIntent,
  readCrossToolIntent,
  readCrossToolLanding,
  rememberCrossToolIntent,
} from "@/lib/crossToolIntent"
import { clearOnboardingReturn } from "@/lib/onboardingReturn"
import { isNativePlatform } from "@/lib/platform"
import { isWebPushSupported } from "@/lib/webPush"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"
import { formatDollarBalance } from "@/lib/billingFormat"
import TemplateOnboarding, {
  useTemplateAgentOpener,
} from "@/screens/TemplateOnboarding"
import "./onboarding.css"

const TEMPLATE_ID = "google-docs-notion"

/** A heyditto.ai page that sent this visitor, recorded as first touch. */
function referrerHost(): string {
  try {
    if (!document.referrer) return ""
    const host = new URL(document.referrer).hostname.toLowerCase()
    if (host === window.location.hostname) return ""
    return host === "heyditto.ai" || host.endsWith(".heyditto.ai") ? host : ""
  } catch {
    return ""
  }
}

/**
 * `/onboarding` — the one place a new account is set up.
 *
 * It replaces four separate surfaces that used to compete for a first-time
 * visitor: the Terms of Service modal, the "claim your handle" modal, the setup
 * card injected into the chat feed, and the stand-alone template setup page.
 * Everything is now a step in one full-screen flow, and a visitor who arrived
 * from a template landing page walks the same flow with the template's setup
 * in place of the generic "connect your apps" step.
 *
 * Entry points: the HomeScreen gate (new or not-yet-consented accounts),
 * landing-page links (`?template=…&utm_…`), saved journeys (`?journey=…`),
 * "Finish setting up" (`?resume=1`), and a Terms re-acceptance for an
 * established account (`?return=<path>`, terms only). With conversational
 * onboarding on, a new account that arrives for none of these in particular is
 * handed to Ditto's chat (see belongsInChat).
 */
export default function OnboardingScreen() {
  const t = useT()
  const [params] = useSearchParams<{
    template?: string
    journey?: string
    view?: string
    return?: string
    resume?: string
  }>()
  const navigate = useNavigate()
  const { user, signOut } = useAuth()
  const uid = () => user()?.uid ?? ""
  const tos = useTermsOfService()
  const profileQuery = useOnboardingProfile()
  const patch = usePatchOnboardingProfile()
  const userQuery = useUser()

  const mode = () => (params.return !== undefined ? "terms-only" : "full")
  const journeyId = () => params.journey?.trim() ?? ""
  const templateMode = () =>
    mode() === "full" && (!!journeyId() || params.template === TEMPLATE_ID)
  const savedView = () => params.view === "saved"

  const templateQuery = useDittoQuery({
    queryKey: ["onboarding-template", TEMPLATE_ID, 1],
    url: `/api/v5/templates/${TEMPLATE_ID}`,
    schema: OnboardingTemplateSchema,
    requiresAuth: false,
    staleTime: 5 * 60_000,
    enabled: templateMode,
  })
  const templateData = () =>
    templateQuery.isSuccess ? untrackedQueryData(templateQuery) : undefined
  const journey = useOnboardingJourney(journeyId)
  const journeyData = () =>
    journeyId() && journey.isSuccess ? untrackedQueryData(journey) : undefined
  const templateReady = () =>
    ["ready", "completed"].includes(journeyData()?.stage ?? "")

  const effective = createMemo(() => {
    onboardingLocalRevision()
    return effectiveOnboardingProfile(
      uid(),
      profileQuery.profile(),
      profileQuery.unavailable()
    )
  })

  // The landing context this visit carries. It is sent once, as first touch:
  // the server ignores it if the account already has one.
  const urlLanding = parseOnboardingAcquisition(
    new URLSearchParams(window.location.search)
  )
  const urlAcquisition = (() => {
    const parsed = urlLanding as Record<string, string>
    const referrer = referrerHost()
    return referrer ? { ...parsed, referrer } : parsed
  })()

  const tosAccepted = () => hasAcceptedCurrentTOS(tos.status, tos.tos, uid())
  // The signup email choices belong to an account's first acceptance, wherever
  // it happens: a new account also reaches the terms-only flow, from a deep
  // link or an app sign-in. The backend refuses them from an account that
  // accepted an earlier version, so that account only re-accepts. A backend
  // that predates ever_accepted keeps the old rule.
  const termsUpdateOnly = () =>
    tos.status?.ever_accepted ?? mode() === "terms-only"
  const handle = () =>
    userQuery.isPending
      ? ""
      : (untrackedQueryData(userQuery)?.handle?.trim() ?? "")

  // Chat-first onboarding drops the role question: it never changed what
  // Ditto did next, and connecting apps does.
  const flagsAnswer = useFeaturesAnswer()
  const chatOnboarding = useFeature(FLAG_CHAT_ONBOARDING)
  const conversational = useFeature(FLAG_CONVERSATIONAL_ONBOARDING)
  // The step list depends on chat_onboarding, so the flow waits for a current
  // answer (not one restored from last session's cache, nor a failed
  // request's empty map while it is re-read) and then decides once whether
  // to ask for a role: a flag that changes mid-flow must neither pull a step
  // out from under someone nor shift the step counter, and the recap lists
  // exactly the questions this visit asked. Unlike the gate, it goes ahead
  // once every re-read has failed (`unreadable`, read as every flag off):
  // this screen also carries the Terms, and at worst it asks for a role.
  // The decision belongs to one account: a different signed-in account
  // starts over and waits for its own answer.
  const [flagsSettled, setFlagsSettled] = createSignal(false)
  const [askRole, setAskRole] = createSignal(true)
  const [current, setCurrent] = createSignal<OnboardingStepID | null>(null)
  let flagsLatchedFor: string | null = null
  createEffect(
    () => ({
      uid: uid(),
      answered: flagsAnswer() !== "waiting",
      chat: chatOnboarding(),
    }),
    (next) => {
      if (flagsLatchedFor !== null && flagsLatchedFor !== next.uid) {
        // The new account starts at its own first step, once its flags land.
        flagsLatchedFor = null
        setFlagsSettled(false)
        setAskRole(true)
        setCurrent(null)
      }
      if (!next.answered || flagsLatchedFor !== null) return
      flagsLatchedFor = next.uid
      setAskRole(!next.chat)
      setFlagsSettled(true)
    }
  )
  const codingAgent = () =>
    wantsCodingAgentStep(effective().role, {
      ...effective().acquisition,
      ...urlAcquisition,
    })

  // A paid-ad visitor's promise (DITTO-2748): this visit's landing link, else
  // what the server recorded, else this browser's note from before the Terms.
  const crossTool = createMemo(() =>
    mode() === "full" && !templateMode()
      ? crossToolIntentFrom({
          url: urlAcquisition.intent,
          lastTouch: profileQuery.profile().lastTouch.intent,
          firstTouch: profileQuery.profile().acquisition.intent,
          local: readCrossToolIntent(uid()) ?? undefined,
        })
      : null
  )
  createEffect(
    () => ({ uid: uid(), intent: crossTool() }),
    ({ uid, intent }) => {
      if (!uid || !intent) return
      rememberCrossToolIntent(
        uid,
        intent,
        urlAcquisition.intent === intent ? urlLanding : undefined
      )
    }
  )
  // The landing context to record for this visit. A noted ad intent the
  // server has never recorded (the account left before the Terms and came
  // back without the ad's link) is sent with it: the server only knows the
  // setup from a landing context, and refuses its tool plan otherwise.
  const landingContext = (): Record<string, string> => {
    if (isCrossToolIntent(urlAcquisition.intent)) return urlAcquisition
    const recorded = profileQuery.profile()
    if (
      isCrossToolIntent(recorded.lastTouch.intent) ||
      isCrossToolIntent(recorded.acquisition.intent)
    )
      return urlAcquisition
    const noted = readCrossToolLanding(uid())
    // Only for the setup this visit is actually showing; this visit's own
    // landing values win, and the noted intent is what the server needs.
    if (!noted?.intent || noted.intent !== crossTool()) return urlAcquisition
    return { ...noted, ...urlAcquisition, intent: noted.intent }
  }
  const crossToolStep = (id: OnboardingStepID | null): id is CrossToolStepID =>
    !!id && id.startsWith("ct-")
  const crossToolQuery = useCrossTool({
    enabled: () => !!crossTool() && tosAccepted(),
    // Connections and readbacks happen in another tool; watch for them.
    poll: () => crossToolStep(current()),
  })
  const crossToolState = () => crossToolQuery.state()
  const [sample, setSample] = createSignal(false)

  const steps = createMemo(() =>
    buildOnboardingSteps({
      mode: mode(),
      template: templateMode(),
      codingAgent: codingAgent(),
      // Device notifications: the native apps or an installed web app.
      native: isNativePlatform() || isWebPushSupported(),
      askRole: askRole(),
      crossTool: crossTool(),
    })
  )

  const resolution = (id: OnboardingStepID) => effective().steps[id]
  const isResolved = (id: OnboardingStepID): boolean => {
    switch (id) {
      case "terms":
        return tosAccepted()
      case "role":
        return !!effective().role || resolution("role") !== undefined
      case "handle":
        return !!handle() || resolution("handle") !== undefined
      case "template":
        return templateReady() || resolution("template") !== undefined
      case "done":
        return false
      case "ct-tools":
      case "ct-brief":
      case "ct-connect":
      case "ct-verify":
        return crossToolStepResolved(
          id,
          crossToolState(),
          resolution(id) === "skipped"
        )
      default:
        return resolution(id) !== undefined
    }
  }
  const isDone = (id: OnboardingStepID): boolean => {
    switch (id) {
      case "terms":
        return tosAccepted()
      case "role":
        return !!effective().role
      case "handle":
        return !!handle()
      case "template":
        return templateReady()
      case "ct-tools":
      case "ct-brief":
      case "ct-connect":
      case "ct-verify":
        return crossToolStepResolved(id, crossToolState(), false)
      default:
        return resolution(id) === "completed"
    }
  }

  const ready = () =>
    profileQuery.settled() &&
    !tos.statusLoading &&
    !tos.tosLoading &&
    !userQuery.isPending &&
    flagsSettled() &&
    // Until a step is on screen, a flags re-read is waited out: it must not
    // look like "not in chat setup" for a moment and start the steps.
    (current() !== null || flagsAnswer() !== "waiting") &&
    // A cross-tool setup resumes at its first unanswered step, which only
    // the server knows (a brief, a live connection, a readback).
    (!crossTool() ||
      !tosAccepted() ||
      crossToolQuery.query.isSuccess ||
      crossToolQuery.query.isError)

  const [finishing, setFinishing] = createSignal(false)
  const [connectedApps, setConnectedApps] = createSignal(0)

  const resuming = () => params.resume === "1"

  // A plain visit (a sign-up button on heyditto.ai) by an account that belongs
  // in conversational onboarding is set up in Ditto's chat, like any other
  // sign-up, not in these steps (DITTO-3132). Anything this page alone does
  // stays here: a template, a saved journey, a paid ad's setup, a coding-agent
  // visit, resuming, and a Terms re-acceptance. Same membership rule as
  // OnboardingGate, so the gate never sends the account back. Needs a real
  // flags answer; unreadable flags keep the steps, which carry the Terms.
  const belongsInChat = () =>
    mode() === "full" &&
    !templateMode() &&
    !savedView() &&
    !resuming() &&
    !crossTool() &&
    !codingAgent() &&
    flagsAnswer() === "current" &&
    conversational() &&
    inConversationalOnboarding({
      everAcceptedTerms: tos.status?.ever_accepted,
      profile: effective(),
      finished: effective().finished,
      stale: setupStale({
        startedAt: effective().startedAt,
        termsAcceptedAt: tos.status?.accepted_at,
        now: Date.now(),
      }),
    })
  let sentToChat: string | null = null
  createEffect(
    () => (current() === null && ready() && belongsInChat() ? uid() : null),
    (owner) => {
      if (!owner || sentToChat === owner) return
      sentToChat = owner
      // Sent once the account has consented, by the chat's controller.
      rememberLanding(owner, urlAcquisition)
      leave("/")
    }
  )

  // Start on the first step the account has not answered — or, when resuming
  // from "Finish setting up", the first one it has not actually done. After
  // that the person drives: answering a step never yanks them elsewhere.
  createEffect(
    () => {
      if (current() !== null || !ready() || belongsInChat()) return null
      const pending = (id: OnboardingStepID) =>
        resuming() ? !isDone(id) : !isResolved(id)
      const first = steps().find(
        (step) => step.id !== "done" && pending(step.id)
      )
      return first?.id ?? steps()[steps().length - 1]?.id ?? "done"
    },
    (first) => {
      if (first) setCurrent(first)
    }
  )

  // Resuming re-opens a dismissed or finished setup on the server too, so the
  // gate and the reminder emails treat it as in progress again.
  let resumed = false
  createEffect(
    () => resuming() && ready() && tosAccepted(),
    (resume) => {
      if (resumed || !resume) return
      resumed = true
      patch.mutate({ completed: false, dismissed: false })
    }
  )

  // Record this visit's landing context for an account that consented
  // earlier. The server keeps the first touch and dates this one as the last,
  // so a returning account that came back through an ad is counted as such.
  let acquisitionSent = false
  // Settles once this visit's landing context has reached the server: the
  // cross-tool plan is checked against it.
  let touchWrite: Promise<unknown> = Promise.resolve()
  createEffect(
    () => ready() && tosAccepted() && !(current() === null && belongsInChat()),
    (accepted) => {
      if (acquisitionSent || !accepted) return
      const landing = landingContext()
      if (Object.keys(landing).length === 0) return
      acquisitionSent = true
      touchWrite = patch.mutate({ acquisition: landing }).catch(() => undefined)
    }
  )

  // Arriving from an ad reopens a finished setup, so leaving midway and
  // opening the app later resumes it (the gate sends unfinished cross-tool
  // accounts back here).
  let crossToolReopened = false
  createEffect(
    () =>
      ready() &&
      tosAccepted() &&
      !!urlAcquisition.intent &&
      crossTool() === urlAcquisition.intent &&
      effective().finished,
    (reopen) => {
      if (crossToolReopened || !reopen) return
      crossToolReopened = true
      patch.mutate({ completed: false, dismissed: false })
    }
  )

  // One setup_started per account and intent; the server ignores repeats.
  let crossToolStarted = false
  createEffect(
    () => (crossToolStep(current()) ? crossTool() : null),
    (intent) => {
      if (crossToolStarted || !intent) return
      crossToolStarted = true
      reportCrossToolEvent(intent, { event: "setup_started" })
    }
  )

  const index = () => steps().findIndex((step) => step.id === current())
  const progress = () => stepProgress(steps(), current())
  const eyebrow = () => {
    if (current() === "done" || mode() === "terms-only") return undefined
    // A step an earlier answer added is not numbered, so the total holds.
    if (progress().extra) return t(msg("Extra step"))
    return t(msg("Step {{step}} of {{total}}"), {
      step: progress().index + 1,
      total: progress().total,
    })
  }

  let mainRef: HTMLElement | undefined
  createEffect(current, (step, previous) => {
    if (!step || previous === undefined || previous === null) return
    // New step: start at its top and move focus to its heading, so keyboard
    // and screen-reader users land where sighted users look.
    mainRef?.scrollTo?.({ top: 0 })
    queueMicrotask(() =>
      document
        .getElementById("onboarding-step-title")
        ?.focus({ preventScroll: true })
    )
  })

  const goNext = () => {
    const list = steps()
    const at = list.findIndex((step) => step.id === current())
    const next = list[at + 1]
    if (next) setCurrent(next.id)
    else finish()
  }
  const goBack = () => {
    const list = steps()
    const at = list.findIndex((step) => step.id === current())
    const previous = list[at - 1]
    if (previous && (previous.id !== "terms" || tosAccepted())) {
      setCurrent(previous.id)
    }
  }
  const record = (id: OnboardingStepID, value: "completed" | "skipped") => {
    patch.mutate({ steps: { [id]: value } })
  }
  const answer = (id: OnboardingStepID, value: "completed" | "skipped") => {
    record(id, value)
    goNext()
  }

  const leave = (path = "/") => {
    clearOnboardingReturn()
    navigate(path, { replace: true })
  }
  /**
   * Write the final answer before leaving: the app the person lands in reads
   * the same record, and a write still in flight when it loads is how a
   * finished setup was offered again. The local mirror already holds the
   * answer, so a slow or failing server never traps anyone here — after a
   * short wait the person leaves regardless.
   */
  const saveThenLeave = async (
    answer: OnboardingProfilePatch,
    path: string
  ) => {
    setFinishing(true)
    await Promise.race([
      patch.mutate(answer).catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 4_000)),
    ])
    leave(path)
  }
  const finish = () => {
    forgetCrossToolIntent(uid())
    void saveThenLeave({ completed: true, steps: { done: "completed" } }, "/")
  }
  const skipSetup = () => {
    forgetCrossToolIntent(uid())
    void saveThenLeave({ dismissed: true }, "/")
  }
  // "Finish later" in the cross-tool setup: what is saved stays, the remaining
  // steps are recorded as skipped, and the close says nothing was connected.
  const finishCrossToolLater = () => {
    const intent = crossTool()
    if (intent) reportCrossToolEvent(intent, { event: "connection_skipped" })
    setSample(false)
    patch.mutate({ steps: { "ct-connect": "skipped", "ct-verify": "skipped" } })
    setCurrent("done")
  }
  const showSample = () => {
    const intent = crossTool()
    if (intent) reportCrossToolEvent(intent, { event: "sample_viewed" })
    setSample(true)
  }

  const onTermsAccepted = () => {
    if (mode() === "terms-only") {
      leave(safeReturnPath(params.return))
      return
    }
    patch.mutate({ steps: { terms: "completed" } })
    // Separate write: a landing parameter the server refuses must never cost
    // the record that the terms were accepted.
    const landing = landingContext()
    if (Object.keys(landing).length) {
      touchWrite = patch.mutate({ acquisition: landing }).catch(() => undefined)
    }
    acquisitionSent = true
    goNext()
  }

  // What the About you step shows, owned here because the step unmounts on
  // Back/forward and its own signals go with it: an answer changed but not
  // sent was gone on return (DITTO-1767).
  const [roleDraft, setRoleDraft] = createSignal<{
    uid: string
    role: OnboardingRole
    detail: string
  } | null>(null)
  const draftFor = () => {
    const draft = roleDraft()
    return draft && draft.uid === uid() ? draft : null
  }

  const submitRole = (role: OnboardingRole, detail: string) => {
    patch.mutate({ role, roleDetail: detail, steps: { role: "completed" } })
    goNext()
  }

  const opener = useTemplateAgentOpener({
    agentId: () => journeyData()?.agentId ?? "",
    firstPrompt: () => templateData()?.firstPrompt ?? "",
    scope: journeyId,
  })
  const openTemplateAgent = async () => {
    setFinishing(true)
    await Promise.race([
      patch
        .mutate({ completed: true, steps: { done: "completed" } })
        .catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 4_000)),
    ])
    clearOnboardingReturn()
    await opener.open()
    setFinishing(false)
  }

  const roleLabel = () =>
    ROLE_OPTIONS.find((role) => role.id === effective().role)?.label ?? ""
  const credits = () => effective().credits

  const summary = createMemo<DoneSummaryItem[]>(() => {
    const items: DoneSummaryItem[] = [
      ...(!askRole()
        ? []
        : [
            {
              id: "role",
              done: !!roleLabel(),
              label: roleLabel()
                ? t(msg("Role: {{role}}"), { role: roleLabel() })
                : t(msg("Role not set")),
            },
          ]),
      {
        id: "handle",
        done: !!handle(),
        label: handle()
          ? t(msg("@{{handle}} is yours"), { handle: handle() })
          : t(msg("Handle not claimed yet")),
      },
    ]
    if (templateMode()) {
      items.push({
        id: "template",
        done: templateReady(),
        label: templateReady()
          ? t(msg("{{name}} is set up"), {
              name: templateData()?.agentName ?? "Docs to Notion",
            })
          : t(msg("Template agent still needs its apps")),
      })
    } else {
      items.push({
        id: "apps",
        done: connectedApps() > 0 || resolution("apps") === "completed",
        label:
          connectedApps() > 0
            ? t(msg("{{count}} apps connected"), { count: connectedApps() })
            : resolution("apps") === "completed"
              ? t(msg("Apps connected"))
              : t(msg("No apps connected yet")),
      })
    }
    if (codingAgent()) {
      items.push({
        id: "agent",
        done: resolution("agent") === "completed",
        label:
          resolution("agent") === "completed"
            ? t(msg("Coding agent connected"))
            : t(msg("Coding agent not connected yet")),
      })
    }
    return items
  })

  const StepState = (stateProps: { id: OnboardingStepID }) => {
    const state = () =>
      current() === stateProps.id
        ? "current"
        : isDone(stateProps.id)
          ? "done"
          : isResolved(stateProps.id)
            ? "skipped"
            : "todo"
    return (
      <span
        class={cn(
          "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs",
          state() === "done" && "bg-foreground text-background",
          state() === "current" && "border-2 border-foreground text-foreground",
          (state() === "todo" || state() === "skipped") &&
            "border border-muted-foreground/40 text-muted-foreground"
        )}
        data-state={state()}
        aria-hidden="true"
      >
        <Switch>
          <Match when={state() === "done"}>
            <Check class="h-3.5 w-3.5" />
          </Match>
          <Match when={state() === "skipped"}>
            <Minus class="h-3 w-3" />
          </Match>
          <Match when={state() === "current"}>
            <span class="h-2 w-2 rounded-full bg-foreground" />
          </Match>
        </Switch>
      </span>
    )
  }

  const canRevisit = (id: OnboardingStepID) =>
    tosAccepted() && id !== current() && isResolved(id) && id !== "done"

  return (
    <div
      class="onboarding-root portal-scope fixed inset-0 z-10 flex flex-col bg-background text-foreground"
      data-onboarding-step={current() ?? "loading"}
      data-onboarding-mode={mode()}
    >
      <header class="flex h-16 shrink-0 items-center gap-4 border-b border-border px-4 sm:px-6">
        <DittoLogo size="sm" />
        <Show when={mode() === "full" && current() && current() !== "done"}>
          {/* The brand dots set their own display, so hide the wrapper. */}
          <span class="lg:hidden">
            <DittoStepDots count={progress().total} active={progress().index} />
          </span>
        </Show>
        <div class="ml-auto flex items-center gap-2">
          <Show
            when={tosAccepted() && mode() === "full" && current() !== "done"}
            fallback={
              <Show when={!tosAccepted()}>
                <button
                  type="button"
                  class="min-h-10 rounded-md px-3 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    void signOut().then(() => navigate("/login"))
                  }}
                >
                  <T>Sign out</T>
                </button>
              </Show>
            }
          >
            <button
              type="button"
              class="min-h-10 rounded-md px-3 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={skipSetup}
              disabled={finishing()}
              data-testid="onboarding-skip-setup"
            >
              <T>Skip setup</T>
            </button>
          </Show>
        </div>
      </header>

      <div class="flex min-h-0 flex-1">
        <Show when={mode() === "full" && !savedView()}>
          <aside
            class="hidden w-80 shrink-0 flex-col border-r border-border px-6 py-8 lg:flex"
            aria-label={t(msg("Setup progress"))}
          >
            <Show when={templateMode()}>
              <div class="mb-8 rounded-2xl border border-border p-4">
                <p class="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <Sparkles class="h-3.5 w-3.5" aria-hidden="true" />
                  <T>You're setting up</T>
                </p>
                <p class="mt-2 font-semibold">
                  {templateData()?.name ?? "Google Docs to Notion"}
                </p>
                <p class="mt-1 text-sm leading-6 text-muted-foreground">
                  {templateData()?.description ??
                    t(
                      msg(
                        "An agent that turns selected Google Docs into organized Notion pages."
                      )
                    )}
                </p>
              </div>
            </Show>
            <p class="mb-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <T>Set up Ditto</T>
            </p>
            <ol class="space-y-1">
              <For each={steps()}>
                {(step) => (
                  <li>
                    <button
                      type="button"
                      class={cn(
                        // Disabled here only means "not clickable yet"; it
                        // must not dim the step the person is on.
                        "flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left text-sm disabled:cursor-default disabled:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        current() === step.id
                          ? "font-semibold text-foreground"
                          : isResolved(step.id)
                            ? "text-foreground/80"
                            : "text-muted-foreground",
                        canRevisit(step.id) && "hover:bg-muted/40"
                      )}
                      // Only steps not reached yet are inert. The current
                      // step stays enabled so no disabled-button styling can
                      // grey out the one the person is on.
                      disabled={current() !== step.id && !canRevisit(step.id)}
                      aria-current={current() === step.id ? "step" : undefined}
                      onClick={() => setCurrent(step.id)}
                    >
                      <StepState id={step.id} />
                      {t(msg(step.label))}
                    </button>
                  </li>
                )}
              </For>
            </ol>
            <Show when={credits()?.eligible}>
              <div class="mt-auto rounded-2xl border border-border p-4">
                <p class="flex items-center gap-2 text-sm font-semibold">
                  <Coins class="h-4 w-4" aria-hidden="true" />
                  <T>Free credits</T>
                </p>
                <p class="mt-1 text-sm text-muted-foreground">
                  {t(msg("{{have}} of {{cap}} — connect apps to earn more."), {
                    have: formatDollarBalance(
                      (credits()?.signupGrant ?? 0) + (credits()?.earned ?? 0)
                    ),
                    cap: formatDollarBalance(credits()?.cap ?? 0),
                  })}
                </p>
              </div>
            </Show>
          </aside>
        </Show>

        <main
          ref={(element) => (mainRef = element)}
          class="min-h-0 flex-1 overflow-y-auto"
          data-onboarding-scroll
        >
          <div class="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 pb-6 pt-8 sm:px-10 sm:pb-12 sm:pt-14">
            <Show
              when={
                index() > 0 &&
                mode() === "full" &&
                current() !== "done" &&
                !savedView()
              }
            >
              <button
                type="button"
                class="mb-6 inline-flex min-h-10 items-center gap-1.5 self-start rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={goBack}
              >
                <ArrowLeft class="h-4 w-4" aria-hidden="true" />
                <T>Back</T>
              </button>
            </Show>
            <Loading fallback={<StepSkeleton />}>
              <Show
                when={!savedView()}
                fallback={<TemplateOnboarding embedded />}
              >
                <Show when={current()} fallback={<StepSkeleton />}>
                  {(step) => (
                    <Switch>
                      <Match when={sample() && crossTool()}>
                        <CrossToolSample
                          eyebrow={eyebrow()}
                          onConnect={() => {
                            setSample(false)
                            setCurrent("ct-connect")
                          }}
                          onLater={finishCrossToolLater}
                        />
                      </Match>
                      <Match when={step() === "ct-tools" && crossTool()}>
                        {(intent) => (
                          <ToolsStep
                            eyebrow={eyebrow()}
                            intent={intent()}
                            state={crossToolState()}
                            beforeSave={() => touchWrite}
                            onDone={() => answer("ct-tools", "completed")}
                          />
                        )}
                      </Match>
                      <Match when={step() === "ct-brief" && crossTool()}>
                        {(intent) => (
                          <BriefStep
                            eyebrow={eyebrow()}
                            uid={uid()}
                            intent={intent()}
                            state={crossToolState()}
                            onDone={() => answer("ct-brief", "completed")}
                          />
                        )}
                      </Match>
                      <Match when={step() === "ct-connect" && crossTool()}>
                        {(intent) => (
                          <ConnectStep
                            eyebrow={eyebrow()}
                            intent={intent()}
                            state={crossToolState()}
                            onDone={() => answer("ct-connect", "completed")}
                            onChangeTools={() => setCurrent("ct-tools")}
                            onSample={showSample}
                            onSkip={finishCrossToolLater}
                          />
                        )}
                      </Match>
                      <Match when={step() === "ct-verify" && crossTool()}>
                        {(intent) => (
                          <VerifyStep
                            eyebrow={eyebrow()}
                            intent={intent()}
                            state={crossToolState()}
                            onDone={() => answer("ct-verify", "completed")}
                            onSample={showSample}
                            onSkip={finishCrossToolLater}
                          />
                        )}
                      </Match>
                      <Match when={step() === "done" && crossTool()}>
                        <CrossToolDone
                          eyebrow={eyebrow()}
                          state={crossToolState()}
                          sample={crossToolState()?.sampleViewed ?? false}
                          finishing={finishing()}
                          onFinish={finish}
                        />
                      </Match>
                      <Match when={step() === "terms"}>
                        <TermsStep
                          eyebrow={eyebrow()}
                          updateOnly={termsUpdateOnly()}
                          accepted={tosAccepted()}
                          onAccepted={onTermsAccepted}
                        />
                      </Match>
                      <Match when={step() === "role"}>
                        <RoleStep
                          eyebrow={eyebrow()}
                          role={draftFor()?.role ?? effective().role}
                          roleDetail={
                            draftFor()?.detail ?? effective().roleDetail
                          }
                          onChange={(role, detail) =>
                            setRoleDraft({ uid: uid(), role, detail })
                          }
                          saving={false}
                          onSubmit={submitRole}
                          onSkip={() => {
                            // Skipping drops the unsent choice with it.
                            setRoleDraft(null)
                            answer("role", "skipped")
                          }}
                        />
                      </Match>
                      <Match when={step() === "handle"}>
                        <HandleStep
                          eyebrow={eyebrow()}
                          currentHandle={handle()}
                          onClaimed={() => answer("handle", "completed")}
                          onSkip={() => answer("handle", "skipped")}
                        />
                      </Match>
                      <Match when={step() === "apps"}>
                        <AppsStep
                          eyebrow={eyebrow()}
                          role={effective().role}
                          credits={credits()}
                          onContinue={(count) => {
                            setConnectedApps(count)
                            answer("apps", count > 0 ? "completed" : "skipped")
                          }}
                          onSkip={() => answer("apps", "skipped")}
                        />
                      </Match>
                      <Match when={step() === "template"}>
                        <div>
                          <Show when={eyebrow()}>
                            <p class="mb-3 text-sm font-medium text-muted-foreground">
                              {eyebrow()}
                            </p>
                          </Show>
                          <TemplateOnboarding
                            embedded
                            onActivated={() => answer("template", "completed")}
                            onFinishLater={() => answer("template", "skipped")}
                          />
                          <Show when={templateReady()}>
                            <div class="mt-8 flex justify-end">
                              <button
                                type="button"
                                class="min-h-11 rounded-md px-4 text-sm font-medium underline-offset-4 underline hover:decoration-2"
                                onClick={() => answer("template", "completed")}
                              >
                                <T>Continue</T>
                              </button>
                            </div>
                          </Show>
                        </div>
                      </Match>
                      <Match when={step() === "agent"}>
                        <AgentStep
                          eyebrow={eyebrow()}
                          onDone={(connected) =>
                            answer("agent", connected ? "completed" : "skipped")
                          }
                          onSkip={() => answer("agent", "skipped")}
                        />
                      </Match>
                      <Match when={step() === "notifications"}>
                        <NotificationsStep
                          eyebrow={eyebrow()}
                          onDone={(granted) =>
                            answer(
                              "notifications",
                              granted ? "completed" : "skipped"
                            )
                          }
                          onSkip={() => answer("notifications", "skipped")}
                        />
                      </Match>
                      <Match when={step() === "done"}>
                        <DoneStep
                          eyebrow={eyebrow()}
                          items={summary()}
                          credits={credits()}
                          finishing={finishing()}
                          onFinish={finish}
                          template={
                            templateMode() && templateReady()
                              ? {
                                  agentName:
                                    templateData()?.agentName ??
                                    "Docs to Notion",
                                  opening: opener.opening(),
                                  open: () => void openTemplateAgent(),
                                }
                              : undefined
                          }
                        />
                      </Match>
                    </Switch>
                  )}
                </Show>
              </Show>
            </Loading>
          </div>
        </main>
      </div>
    </div>
  )
}

function StepSkeleton() {
  return (
    <div class="space-y-4" aria-hidden="true">
      <div class="h-4 w-24 animate-skeleton-pulse rounded bg-muted/60" />
      <div class="h-10 w-2/3 animate-skeleton-pulse rounded bg-muted/60" />
      <div class="h-5 w-full max-w-lg animate-skeleton-pulse rounded bg-muted/50" />
      <div class="mt-8 grid gap-3 sm:grid-cols-2">
        <div class="h-20 animate-skeleton-pulse rounded-xl bg-muted/40" />
        <div class="h-20 animate-skeleton-pulse rounded-xl bg-muted/40" />
        <div class="h-20 animate-skeleton-pulse rounded-xl bg-muted/40" />
        <div class="h-20 animate-skeleton-pulse rounded-xl bg-muted/40" />
      </div>
    </div>
  )
}

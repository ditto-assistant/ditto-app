import { useNavigate, useSearchParams } from "@solidjs/router"
import { ArrowLeft, Check, Coins, Minus, Sparkles, X } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  on,
  Show,
  Suspense,
  Switch,
  untrack,
} from "solid-js"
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
import {
  buildOnboardingSteps,
  formatTokens,
  type OnboardingStepID,
  ROLE_OPTIONS,
  safeReturnPath,
  wantsCodingAgentStep,
} from "@/components/onboarding/onboardingModel"
import { useAuth } from "@/hooks/useAuth"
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
import { parseOnboardingAcquisition } from "@/lib/onboardingIntent"
import { clearOnboardingReturn } from "@/lib/onboardingReturn"
import { isNativePlatform } from "@/lib/platform"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { cn } from "@/lib/utils"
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
 * established account (`?return=<path>`, terms only).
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
  const urlAcquisition = (() => {
    const parsed = parseOnboardingAcquisition(
      new URLSearchParams(window.location.search)
    ) as Record<string, string>
    const referrer = referrerHost()
    return referrer ? { ...parsed, referrer } : parsed
  })()

  const tosAccepted = () => hasAcceptedCurrentTOS(tos.status, tos.tos, uid())
  const handle = () =>
    userQuery.isPending
      ? ""
      : (untrackedQueryData(userQuery)?.handle?.trim() ?? "")

  const codingAgent = () =>
    wantsCodingAgentStep(effective().role, {
      ...effective().acquisition,
      ...urlAcquisition,
    })

  const steps = createMemo(() =>
    buildOnboardingSteps({
      mode: mode(),
      template: templateMode(),
      codingAgent: codingAgent(),
      native: isNativePlatform(),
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
      default:
        return resolution(id) === "completed"
    }
  }

  const ready = () =>
    profileQuery.settled() &&
    !tos.statusLoading &&
    !tos.tosLoading &&
    !userQuery.isPending

  const [current, setCurrent] = createSignal<OnboardingStepID | null>(null)
  const [finishing, setFinishing] = createSignal(false)
  const [connectedApps, setConnectedApps] = createSignal(0)

  const resuming = () => params.resume === "1"

  // Start on the first step the account has not answered — or, when resuming
  // from "Finish setting up", the first one it has not actually done. After
  // that the person drives: answering a step never yanks them elsewhere.
  createEffect(() => {
    if (current() !== null || !ready()) return
    const pending = (id: OnboardingStepID) =>
      resuming() ? !isDone(id) : !isResolved(id)
    const first = steps().find((step) => step.id !== "done" && pending(step.id))
    setCurrent(first?.id ?? steps()[steps().length - 1]?.id ?? "done")
  })

  // Resuming re-opens a dismissed or finished setup on the server too, so the
  // gate and the reminder emails treat it as in progress again.
  let resumed = false
  createEffect(() => {
    if (resumed || !resuming() || !ready() || !tosAccepted()) return
    resumed = true
    patch.mutate({ completed: false, dismissed: false })
  })

  // Record first-touch acquisition for an account that consented earlier.
  let acquisitionSent = false
  createEffect(() => {
    if (acquisitionSent || !ready() || !tosAccepted()) return
    if (Object.keys(urlAcquisition).length === 0) return
    acquisitionSent = true
    if (Object.keys(untrack(effective).acquisition).length > 0) return
    patch.mutate({ acquisition: urlAcquisition })
  })

  const index = () => steps().findIndex((step) => step.id === current())
  // Optional extras (the coding agent, notifications) are left out of the
  // count: which ones apply is only known after the role answer, and a total
  // that grows mid-flow ("2 of 4", then "3 of 5") reads as broken.
  const isOptionalStep = (id: OnboardingStepID) =>
    id === "agent" || id === "notifications"
  const progressSteps = () =>
    steps().filter((step) => step.id !== "done" && !isOptionalStep(step.id))
  const progressIndex = () => {
    const id = current()
    // Optional extras come after every numbered step.
    if (id && isOptionalStep(id)) return progressSteps().length - 1
    return Math.max(
      0,
      Math.min(
        progressSteps().length - 1,
        progressSteps().findIndex((step) => step.id === id)
      )
    )
  }
  const stepLabel = () => {
    const id = current()
    if (!id || id === "done" || mode() === "terms-only") return undefined
    if (isOptionalStep(id)) return t(msg("Optional"))
    return t(msg("Step {{step}} of {{total}}"), {
      step: progressIndex() + 1,
      total: progressSteps().length,
    })
  }
  const canGoBack = () =>
    index() > 0 && mode() === "full" && current() !== "done" && !savedView()
  // Back shares the step label's row instead of taking one of its own, which
  // on a small phone was a whole line of chrome above every heading.
  const eyebrow = (): JSX.Element => {
    const label = stepLabel()
    if (!label && !canGoBack()) return undefined
    return (
      <span class="flex items-center gap-3">
        <Show when={canGoBack()}>
          <button
            type="button"
            class="-ml-1 inline-flex min-h-10 items-center gap-1.5 rounded-md px-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={goBack}
            data-testid="onboarding-back"
          >
            <ArrowLeft class="h-4 w-4" aria-hidden="true" />
            <T>Back</T>
          </button>
          <Show when={label}>
            <span class="text-muted-foreground/50" aria-hidden="true">
              ·
            </span>
          </Show>
        </Show>
        <span>{label}</span>
      </span>
    )
  }

  let mainRef: HTMLElement | undefined
  createEffect(
    on(current, (step, previous) => {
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
  )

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
      patch.mutateAsync(answer).catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 4_000)),
    ])
    leave(path)
  }
  const finish = () =>
    void saveThenLeave({ completed: true, steps: { done: "completed" } }, "/")
  const skipSetup = () => void saveThenLeave({ dismissed: true }, "/")

  const onTermsAccepted = () => {
    if (mode() === "terms-only") {
      leave(safeReturnPath(params.return))
      return
    }
    patch.mutate({ steps: { terms: "completed" } })
    // Separate write: a landing parameter the server refuses must never cost
    // the record that the terms were accepted.
    if (Object.keys(urlAcquisition).length) {
      patch.mutate({ acquisition: urlAcquisition })
    }
    acquisitionSent = true
    goNext()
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
        .mutateAsync({ completed: true, steps: { done: "completed" } })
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
      {
        id: "role",
        done: !!roleLabel(),
        label: roleLabel()
          ? t(msg("Role: {{role}}"), { role: roleLabel() })
          : t(msg("Role not set")),
      },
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
      class="onboarding-root v2-portal-scope fixed inset-0 z-10 flex flex-col bg-background text-foreground"
      data-onboarding-step={current() ?? "loading"}
      data-onboarding-mode={mode()}
    >
      <header class="flex h-16 shrink-0 items-center gap-4 border-b border-border px-4 sm:px-6">
        <DittoLogo size="sm" />
        <Show when={mode() === "full" && current() && current() !== "done"}>
          {/* The brand dots set their own display, so hide the wrapper. */}
          <span class="lg:hidden">
            <DittoStepDots
              count={progressSteps().length}
              active={progressIndex()}
            />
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
              // On a phone every step already has "Skip for now" in its action
              // bar, so leaving setup altogether is a close (×) here rather
              // than a second, differently worded skip.
              class="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:px-3"
              onClick={skipSetup}
              disabled={finishing()}
              aria-label={t(msg("Skip setup"))}
              data-testid="onboarding-skip-setup"
            >
              <X class="h-5 w-5 lg:hidden" aria-hidden="true" />
              <span class="hidden lg:inline" aria-hidden="true">
                <T>Skip setup</T>
              </span>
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
                          : isDone(step.id)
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
                      <span class="flex min-w-0 flex-1 items-baseline justify-between gap-2">
                        <span>{t(msg(step.label))}</span>
                        <Show when={isOptionalStep(step.id)}>
                          <span class="text-xs font-normal text-muted-foreground">
                            <T>Optional</T>
                          </span>
                        </Show>
                      </span>
                    </button>
                  </li>
                )}
              </For>
            </ol>
            <Show when={credits()?.eligible}>
              <div class="mt-auto rounded-2xl border border-border p-4">
                <p class="flex items-center gap-2 text-sm font-semibold">
                  <Coins class="h-4 w-4" aria-hidden="true" />
                  <T>Free tokens</T>
                </p>
                <p class="mt-1 text-sm text-muted-foreground">
                  {t(msg("{{have}} of {{cap}} — connect apps to earn more."), {
                    have: formatTokens(
                      (credits()?.signupGrant ?? 0) + (credits()?.earned ?? 0)
                    ),
                    cap: formatTokens(credits()?.cap ?? 0),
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
          <div class="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 pt-8 sm:px-10 sm:pt-14">
            <Suspense fallback={<StepSkeleton />}>
              <Show
                when={!savedView()}
                fallback={<TemplateOnboarding embedded />}
              >
                <Show when={current()} fallback={<StepSkeleton />}>
                  {(step) => (
                    <Switch>
                      <Match when={step() === "terms"}>
                        <TermsStep
                          eyebrow={eyebrow()}
                          updateOnly={mode() === "terms-only"}
                          accepted={tosAccepted()}
                          onAccepted={onTermsAccepted}
                        />
                      </Match>
                      <Match when={step() === "role"}>
                        <RoleStep
                          eyebrow={eyebrow()}
                          role={effective().role}
                          roleDetail={effective().roleDetail}
                          saving={false}
                          onSubmit={submitRole}
                          onSkip={() => answer("role", "skipped")}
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
                                class="min-h-11 rounded-md px-4 text-sm font-medium underline-offset-4 hover:underline"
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
            </Suspense>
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

import PendingOnboardingSetups from "@/components/PendingOnboardingSetups"
import { useOnboardingEditor } from "@/hooks/useOnboardingEditor"
import {
  isComposioConnectionPending,
  markComposioAuthorizationReturned,
  releaseComposioAuthorization,
} from "@/hooks/useComposioConnectionCompletion"
import ConnectionAccountIdentity from "@/components/apps/ConnectionAccountIdentity"
import { useNavigate, useSearchParams } from "@solidjs/router"
import {
  AlertCircle,
  ArrowRight,
  Check,
  ExternalLink,
  FileText,
  Loader2,
  RotateCw,
} from "lucide-solid"
import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import { Dynamic } from "@solidjs/web"
import { toast } from "@/lib/toast"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import { OnboardingTemplateSchema } from "@/api/onboarding"
import { Button } from "@/components/ui/button"
import { useConnectComposioApp } from "@/hooks/useComposioApps"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import {
  useOnboardingJourney,
  useOnboardingMutations,
} from "@/hooks/useOnboarding"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  parseOnboardingAcquisition,
  stableOnboardingCreateKey,
} from "@/lib/onboardingIntent"
import { getErrorMessage } from "@/types/errors"
import { openComposioConnectPopup } from "@/lib/composioConnectFlow"
import { bindDesktopComposioConnection } from "@/lib/desktopComposioConnect"
import { queueComposerPrefill } from "@/lib/pendingComposerPrefill"

const templatePath = "/api/v5/templates/google-docs-notion"

export type TemplateOnboardingProps = {
  /**
   * Rendered inside the unified onboarding shell rather than as its own page:
   * no full-height page chrome, and leaving is the shell's decision.
   */
  embedded?: boolean
  /** Called after the backend confirms activation, instead of opening chat. */
  onActivated?: (agentId?: string) => void
  /** Called once "finish later" is saved, instead of navigating home. */
  onFinishLater?: () => void
}

/**
 * Open a template agent's real main thread with its first prompt queued in the
 * composer. Never substitutes the agent id for a missing thread: if the chat is
 * not known yet the agent list is refetched, and a still-missing thread is an
 * error rather than a guess.
 */
export function useTemplateAgentOpener(options: {
  agentId: () => string
  firstPrompt: () => string
  /** Identity the navigation belongs to; a change mid-flight cancels it. */
  scope: () => string
}) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [opening, setOpening] = createSignal(false)
  const agents = useChatAgents({ enabled: () => !!options.agentId() })
  const cachedThreadId = (agentId: string) => {
    const rows = agents.isSuccess ? (agents.data?.agents ?? []) : []
    return rows.find((agent) => agent.id === agentId)?.mainThreadId || ""
  }
  const open = async (agentId = options.agentId()) => {
    if (!agentId || opening()) return
    const uid = user()?.uid
    const scope = options.scope()
    setOpening(true)
    try {
      let threadId = cachedThreadId(agentId)
      if (!threadId) {
        const fresh = await agents.refetch()
        if (fresh.error) throw fresh.error
        threadId =
          fresh.data?.agents.find((agent) => agent.id === agentId)
            ?.mainThreadId ?? ""
      }
      if (!threadId)
        throw new Error(
          "Your agent is saved, but its chat could not be opened. Please try again."
        )
      if (user()?.uid !== uid || options.scope() !== scope) return
      queueComposerPrefill(uid ?? "", threadId, options.firstPrompt())
      navigate(`/chat/${encodeURIComponent(threadId)}`)
    } catch (error) {
      toast.error(getErrorMessage(error))
    } finally {
      setOpening(false)
    }
  }
  return { open, opening }
}

export default function TemplateOnboarding(
  props: TemplateOnboardingProps = {}
) {
  const [params, setParams] = useSearchParams<{
    journey?: string
    template?: string
    view?: string
  }>()
  const navigate = useNavigate()
  const { user } = useAuth()
  const journeyId = () => params.journey?.trim() ?? ""
  const template = useDittoQuery({
    queryKey: ["onboarding-template", "google-docs-notion", 1],
    url: templatePath,
    schema: OnboardingTemplateSchema,
    requiresAuth: false,
    staleTime: 5 * 60_000,
  })
  const journey = useOnboardingJourney(journeyId)
  const mutations = useOnboardingMutations()
  const connect = useConnectComposioApp()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const oauthTimers = new Set<number>()

  // Guard empty queries while tracking the reconciled data fields directly.
  const templateData = () => {
    return template.isSuccess ? template.data : undefined
  }
  const serverJourney = () => {
    return journeyId() && journey.isSuccess ? journey.data : undefined
  }
  const editor = useOnboardingEditor(serverJourney)
  const currentJourney = editor.view
  const opener = useTemplateAgentOpener({
    agentId: () => currentJourney()?.agentId ?? "",
    firstPrompt: () => templateData()?.firstPrompt ?? "",
    scope: journeyId,
  })
  const opening = opener.opening
  const refreshJourney = () => {
    if (journeyId()) void journey.refetch()
  }
  onSettled(() => {
    window.addEventListener("focus", refreshJourney)
  })
  onCleanup(() => {
    window.removeEventListener("focus", refreshJourney)
    for (const timer of oauthTimers) window.clearInterval(timer)
  })
  const requirements = () => currentJourney()?.requirements ?? []
  const canChooseAccount = (slot: string, status: string) =>
    status !== "connected" || (!!editor.error() && editor.pending(slot))
  const allConnected = createMemo(
    () =>
      requirements().length > 0 &&
      requirements().every((requirement) => requirement.status === "connected")
  )
  const busy = () =>
    mutations.create.isPending || !!editor.terminal() || opening()

  const createAgent = () => {
    if (params.template && params.template !== "google-docs-notion") return
    const acquisition = parseOnboardingAcquisition(
      new URLSearchParams(window.location.search)
    )
    void mutations.create
      .mutate({
        acquisition,
        idempotencyKey: stableOnboardingCreateKey(
          user()?.uid ?? "signed-out",
          "google-docs-notion",
          acquisition
        ),
      })
      .then((created) => {
        setParams({ journey: created.id }, { replace: true })
      })
      .catch((error) => toast.error(getErrorMessage(error)))
  }

  const finishLater = () => {
    const current = currentJourney()
    if (!current) {
      if (props.onFinishLater) props.onFinishLater()
      else navigate("/")
      return
    }
    const uid = user()?.uid
    void editor
      .enqueue({ kind: "dismiss", dismissed: true })
      .then(() => {
        if (user()?.uid === uid && journeyId() === current.id) {
          toast.success(
            "Setup saved. Find your unfinished agent under Finish setting up."
          )
          if (props.onFinishLater) props.onFinishLater()
          else navigate("/")
        }
      })
      .catch(() => {})
  }

  const resume = () => {
    void editor.enqueue({ kind: "dismiss", dismissed: false }).catch(() => {})
  }

  const startConnection = (slug: string, label: string) => {
    const uid = user()?.uid
    let connectionId = ""
    const popup = openComposioConnectPopup(slug, {
      // The packaged desktop and native windows catch Ditto's callback without
      // loading it here, so no storage event says this attempt came back.
      onReturn: (reason) => {
        if (reason === "callback" && uid)
          markComposioAuthorizationReturned(uid, connectionId)
      },
      useDesktopSystemBrowser: desktopSystemBrowserOAuth(),
      onDesktopOpenFailed: () => {
        toast.error(
          `Couldn't open your browser to connect ${label}. Try again.`
        )
      },
    })
    if (!popup) {
      toast.error(`Allow pop-ups to connect ${label}.`)
      return
    }
    void connect
      .mutate({ slug })
      .then(({ redirectUrl, connectedAccountId }) => {
        connectionId = connectedAccountId
        bindDesktopComposioConnection(popup, connectedAccountId)
        popup.location.href = redirectUrl
        const timer = window.setInterval(() => {
          if (!popup.closed) return
          window.clearInterval(timer)
          oauthTimers.delete(timer)
          releaseComposioAuthorization(user()?.uid ?? "", connectedAccountId)
          void journey.refetch()
        }, 300)
        oauthTimers.add(timer)
      })
      .catch((error) => {
        popup.close()
        toast.error(getErrorMessage(error))
      })
  }

  const bindAccount = (slot: string, connectionId: string) => {
    const current = untrack(currentJourney)
    if (!current || !connectionId) return
    void editor.enqueue({ kind: "select", slot, connectionId }).catch(() => {})
  }

  const activate = () => {
    const current = untrack(currentJourney)
    const uid = user()?.uid
    if (!current || busy()) return
    void editor
      .enqueue({ kind: "activate" })
      .then((saved) => {
        if (user()?.uid !== uid || journeyId() !== current.id) return
        if (props.onActivated) props.onActivated(saved.agentId)
        else return openAgent(saved.agentId)
      })
      .catch(() => {})
  }

  const openAgent = (agentId = currentJourney()?.agentId) =>
    opener.open(agentId ?? "")

  return (
    <Dynamic
      component={props.embedded ? "div" : "main"}
      class={
        props.embedded
          ? "text-foreground"
          : "min-h-dvh bg-background px-4 py-6 text-foreground sm:px-6 sm:py-10"
      }
    >
      <div class={props.embedded ? "w-full" : "mx-auto max-w-3xl"}>
        <Show
          when={params.view === "saved"}
          fallback={
            <>
              <header class="mb-8 flex items-start justify-between gap-4">
                <div class="max-w-2xl">
                  <p class="mb-2 text-sm font-medium text-primary">
                    Agent template
                  </p>
                  <h1 class="text-2xl font-semibold tracking-tight sm:text-3xl">
                    {templateData()?.name ?? "Google Docs to Notion"}
                  </h1>
                  <p class="mt-3 max-w-[65ch] text-sm leading-6 text-muted-foreground sm:text-base">
                    {templateData()?.description ??
                      "Create an assistant that turns selected Google Docs into organized Notion pages."}
                  </p>
                </div>
                <FileText
                  class="mt-1 size-9 shrink-0 text-primary"
                  aria-hidden="true"
                />
              </header>

              <Show
                when={
                  (params.template &&
                    params.template !== "google-docs-notion") ||
                  template.isError ||
                  (journeyId() && journey.isError)
                }
              >
                <div
                  role="alert"
                  class="mb-6 flex items-start gap-3 rounded-lg bg-destructive/10 p-4 text-sm text-destructive"
                >
                  <AlertCircle
                    class="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <div class="flex-1">
                    <p class="font-medium">
                      {params.template &&
                      params.template !== "google-docs-notion"
                        ? "This template isn't available."
                        : "We couldn't load this setup."}
                    </p>
                    <p class="mt-1">
                      Your agent and connections have not been changed.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void (journeyId()
                        ? journey.refetch()
                        : template.refetch())
                    }
                  >
                    <RotateCw class="mr-2 size-4" /> Retry
                  </Button>
                </div>
              </Show>

              <Show
                when={
                  !currentJourney() &&
                  !journeyId() &&
                  (!params.template || params.template === "google-docs-notion")
                }
                fallback={
                  currentJourney() ? (
                    <section aria-label="Agent setup" class="space-y-8">
                      <Show when={currentJourney()?.dismissed}>
                        <div class="flex flex-col gap-3 rounded-lg bg-muted p-4 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <p class="font-medium">Your setup was saved.</p>
                            <p class="mt-1 text-sm text-muted-foreground">
                              Resume where you left off with the same agent and
                              account choices.
                            </p>
                          </div>
                          <Button onClick={resume} disabled={busy()}>
                            Resume setup
                          </Button>
                        </div>
                      </Show>
                      <div class="border-y border-border py-6">
                        <div class="flex items-start justify-between gap-4">
                          <div>
                            <h2 class="font-semibold">
                              {templateData()?.agentName ??
                                "Docs to Notion assistant"}
                            </h2>
                            <p class="mt-1 text-sm text-muted-foreground">
                              A real personal agent, held in Needs setup until
                              all required accounts are verified.
                            </p>
                          </div>
                          <span class="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
                            {["ready", "completed"].includes(
                              currentJourney()?.stage ?? ""
                            )
                              ? "Ready"
                              : "Needs setup"}
                          </span>
                        </div>
                        <details class="mt-4 text-sm">
                          <summary class="cursor-pointer font-medium text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            Review instructions and tool scope
                          </summary>
                          <p class="mt-3 whitespace-pre-wrap leading-6 text-muted-foreground">
                            {templateData()?.instructions}
                          </p>
                        </details>
                      </div>

                      <div>
                        <h2 class="text-lg font-semibold">
                          Connect the accounts this agent will use
                        </h2>
                        <p class="mt-1 text-sm text-muted-foreground">
                          Choose each account explicitly. Creating the agent
                          does not write to any connected app.
                        </p>
                        <div class="mt-5 divide-y divide-border border-y border-border">
                          <For each={requirements()}>
                            {(requirement) => (
                              <div class="py-5">
                                <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                  <div>
                                    <div class="flex items-center gap-2">
                                      <h3 class="font-medium">
                                        {requirement.label}
                                      </h3>
                                      <Show
                                        when={
                                          requirement.status === "connected"
                                        }
                                      >
                                        <Check
                                          class="size-4 text-status-positive"
                                          aria-label="Connected"
                                        />
                                      </Show>
                                    </div>
                                    <p class="mt-1 text-sm text-muted-foreground">
                                      {requirement.status === "connected"
                                        ? editor.pending(requirement.id)
                                          ? editor.error()
                                            ? "Account selected. Not saved yet."
                                            : "Account selected. Saving…"
                                          : "This exact account is bound to the agent."
                                        : "Connect or select an active account."}
                                    </p>
                                  </div>
                                  <Show
                                    when={requirement.status !== "connected"}
                                  >
                                    <Button
                                      variant="outline"
                                      onClick={() =>
                                        startConnection(
                                          requirement.toolkitSlug,
                                          requirement.label
                                        )
                                      }
                                      disabled={connect.isPending}
                                    >
                                      Connect{" "}
                                      <ExternalLink class="ml-2 size-4" />
                                    </Button>
                                  </Show>
                                </div>
                                <Show when={requirement.accounts.length > 0}>
                                  <div
                                    class="mt-4 space-y-2"
                                    role="group"
                                    aria-label={`${requirement.label} accounts`}
                                  >
                                    <For
                                      each={requirement.accounts.filter(
                                        (account) =>
                                          canChooseAccount(
                                            requirement.id,
                                            requirement.status
                                          ) ||
                                          account.id ===
                                            requirement.connectionId
                                      )}
                                    >
                                      {(account, index) => (
                                        <div
                                          class="flex flex-col gap-3 rounded-md border border-border p-3 sm:flex-row sm:items-center"
                                          data-testid="onboarding-account"
                                        >
                                          <ConnectionAccountIdentity
                                            connection={account}
                                            fallbackLabel={`${requirement.label} account ${index() + 1}`}
                                          />
                                          <Show
                                            when={canChooseAccount(
                                              requirement.id,
                                              requirement.status
                                            )}
                                            fallback={
                                              <span class="text-sm text-status-positive">
                                                Selected account
                                              </span>
                                            }
                                          >
                                            <Button
                                              class="shrink-0"
                                              onClick={() =>
                                                bindAccount(
                                                  requirement.id,
                                                  account.id
                                                )
                                              }
                                              disabled={
                                                account.status !== "ACTIVE" ||
                                                busy() ||
                                                isComposioConnectionPending(
                                                  user()?.uid ?? "",
                                                  account.id
                                                )
                                              }
                                            >
                                              {isComposioConnectionPending(
                                                user()?.uid ?? "",
                                                account.id
                                              )
                                                ? "Verifying account…"
                                                : "Use this account"}
                                            </Button>
                                          </Show>
                                        </div>
                                      )}
                                    </For>
                                  </div>
                                </Show>
                              </div>
                            )}
                          </For>
                        </div>
                      </div>

                      <Show when={editor.error()}>
                        <div role="alert" class="mt-4 text-sm text-destructive">
                          <p>
                            Your latest changes could not be saved. Your
                            selections are kept here.
                          </p>
                          <p>{getErrorMessage(editor.error())}</p>
                          <Show
                            when={requirements().some((r) =>
                              editor.pending(r.id)
                            )}
                          >
                            <Button
                              variant="outline"
                              onClick={editor.retry}
                              class="mt-2"
                            >
                              Retry saving
                            </Button>
                          </Show>
                        </div>
                      </Show>
                      <div class="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
                        <Button
                          variant="ghost"
                          onClick={finishLater}
                          disabled={busy()}
                        >
                          {editor.terminal() === "dismiss"
                            ? "Saving setup…"
                            : "I'll finish later"}
                        </Button>
                        <Show
                          when={["ready", "completed"].includes(
                            currentJourney()?.stage ?? ""
                          )}
                          fallback={
                            <Button
                              onClick={activate}
                              disabled={!allConnected() || busy()}
                            >
                              {(editor.terminal() === "activate" ||
                                opening()) && (
                                <Loader2 class="mr-2 size-4 animate-spin" />
                              )}
                              Activate agent
                            </Button>
                          }
                        >
                          <Button
                            onClick={() => void openAgent()}
                            disabled={busy()}
                          >
                            Open agent <ArrowRight class="ml-2 size-4" />
                          </Button>
                        </Show>
                      </div>
                    </section>
                  ) : journey.isPending ? (
                    <div
                      class="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"
                      aria-live="polite"
                    >
                      <Loader2 class="size-4 animate-spin" aria-hidden="true" />
                      Loading your saved setup…
                    </div>
                  ) : null
                }
              >
                <section class="border-y border-border py-7">
                  <h2 class="text-lg font-semibold">What you'll get</h2>
                  <ul class="mt-4 space-y-3 text-sm leading-6 text-muted-foreground">
                    <li class="flex gap-3">
                      <Check class="mt-1 size-4 shrink-0 text-status-positive" />
                      One preconfigured personal agent with tools limited to its
                      connected apps.
                    </li>
                    <li class="flex gap-3">
                      <Check class="mt-1 size-4 shrink-0 text-status-positive" />
                      Explicit account selection before the agent can use an
                      app.
                    </li>
                    <li class="flex gap-3">
                      <Check class="mt-1 size-4 shrink-0 text-status-positive" />
                      A starting prompt to help you plan the work before
                      anything is written.
                    </li>
                  </ul>
                  <div class="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
                    <Button
                      variant="ghost"
                      onClick={() =>
                        props.onFinishLater
                          ? props.onFinishLater()
                          : navigate("/")
                      }
                    >
                      Not now
                    </Button>
                    <Button
                      onClick={createAgent}
                      disabled={
                        mutations.create.isPending || template.isLoading
                      }
                    >
                      {mutations.create.isPending && (
                        <Loader2 class="mr-2 size-4 animate-spin" />
                      )}
                      Create agent <ArrowRight class="ml-2 size-4" />
                    </Button>
                  </div>
                </section>
              </Show>
            </>
          }
        >
          <h1 class="text-2xl font-semibold">Your unfinished agents</h1>
          <p class="mt-2 text-sm text-muted-foreground">
            Pick up where you left off. Your agent and connected accounts are
            saved.
          </p>
          <PendingOnboardingSetups all />
          <Button variant="ghost" onClick={() => navigate("/")}>
            Back to Ditto
          </Button>
        </Show>
      </div>
    </Dynamic>
  )
}

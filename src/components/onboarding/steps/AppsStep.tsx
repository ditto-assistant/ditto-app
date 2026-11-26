import { useQueryClient } from "@tanstack/solid-query"
import { Check, ChevronDown, Coins, Loader2 } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { toast } from "@/lib/toast"
import type { ComposioApp } from "@/api/composio"
import type { OnboardingCredits } from "@/api/onboardingProfile"
import AppIcon from "@/components/apps/AppIcon"
import {
  GoogleWorkspaceBundleDialog,
  useGoogleWorkspaceBundle,
} from "@/components/apps/GoogleWorkspaceBundle"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { ChatAppDialog } from "@/components/modals/Settings/ChatAppDialog"
import { useChatApps } from "@/components/modals/Settings/useChatApps"
import StepFrame from "@/components/onboarding/StepFrame"
import {
  type OnboardingAppOption,
  orderAppsForRole,
  rewardFor,
  ROLE_OPTIONS,
} from "@/components/onboarding/onboardingModel"
import { useAuth } from "@/hooks/useAuth"
import { useComposioApps, useConnectComposioApp } from "@/hooks/useComposioApps"
import {
  isComposioAppConnectionPending,
  releaseComposioAuthorization,
} from "@/hooks/useComposioConnectionCompletion"
import { useGitHubOAuth, useGitHubStatus } from "@/hooks/useGitHub"
import { onboardingProfileBaseKey } from "@/hooks/useOnboardingProfile"
import { msg, T, useT } from "@/i18n"
import { SiGoogleColor } from "@/lib/brand-icons"
import {
  onComposioConnectionComplete,
  openComposioConnectPopup,
} from "@/lib/composioConnectFlow"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { setOnboardingReturn } from "@/lib/onboardingReturn"
import { isDesktopApp } from "@/lib/platform"
import { cn } from "@/lib/utils"
import { getErrorMessage } from "@/types/errors"
import { formatDollarBalance } from "@/lib/billingFormat"
import type { JSX } from "@solidjs/web"

const SINGLE_COMPOSIO_SLUGS = ["notion", "linear", "hubspot"]

type AppState = "connected" | "connecting" | "failed" | "idle"

/**
 * Connect your apps — the step that decides whether Ditto is useful on day one.
 *
 * Every connection goes through the flow Settings → Apps already owns (the
 * Composio Google Workspace bundle, native GitHub, the chat-app connector
 * dialog, single Composio toolkits). The legacy Google OAuth integration is
 * deliberately NOT reachable from here: its redirect URI is built from the
 * page origin and fails on any host Google has not registered.
 */
export default function AppsStep(props: {
  eyebrow: JSX.Element
  role: string
  credits: OnboardingCredits | null | undefined
  onContinue: (connectedCount: number) => void
  onSkip: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // --- Google Workspace (Composio bundle) --------------------------------
  const google = useGoogleWorkspaceBundle()
  const [googleDialogOpen, setGoogleDialogOpen] = createSignal(false)

  // --- GitHub (native OAuth) ----------------------------------------------
  const githubStatus = useGitHubStatus()
  const githubOAuth = useGitHubOAuth()

  // --- Chat apps (connector catalog + bot installs) -------------------------
  const chat = useChatApps({ where: "Onboarding › Apps" })
  const [openChatAppId, setOpenChatAppId] = createSignal<string | null>(null)
  const openChatApp = createMemo(
    () => chat.apps().find((app) => app.id === openChatAppId()) ?? null
  )

  // --- Single Composio toolkits ---------------------------------------------
  const singles = useComposioApps(() => ({
    slugs: SINGLE_COMPOSIO_SLUGS,
    limit: SINGLE_COMPOSIO_SLUGS.length,
  }))
  const connectComposio = useConnectComposioApp()
  // Read in an effect, never a memo: a memo read can register the step's
  // Suspense boundary and tear the whole screen down on a background refetch.
  const [singleApps, setSingleApps] = createSignal<ComposioApp[]>([])
  createEffect(
    (): ComposioApp[] =>
      singles.isSuccess
        ? (singles.data?.pages.flatMap((page) => page.apps) ?? [])
        : [],
    (apps) => {
      setSingleApps(apps)
    }
  )
  // The link being minted. Once minted, the attempt lives in the durable
  // pending queue the completion hook verifies, which is what "connecting"
  // reads: popup.closed cannot say, because the provider's sign-in page severs
  // the popup and the opener then reads it as closed while it is on screen.
  type AttemptState = "minting" | "failed"
  const [attemptStates, setAttemptStates] = createSignal<
    Record<string, AttemptState | undefined>
  >({})
  const setAttemptState = (slug: string, state?: AttemptState) =>
    setAttemptStates((previous) => ({ ...previous, [slug]: state }))
  const awaitingSlugs = new Map<string, string>()
  const pendingFor = (slug: string) =>
    isComposioAppConnectionPending(user()?.uid ?? "", slug)
  createEffect(
    () => user()?.uid,
    (uid, previousUid) => {
      if (uid === previousUid) return
      awaitingSlugs.clear()
      setAttemptStates({})
    }
  )
  // An attempt leaves the queue when its verification settles. Ask the catalog
  // whether it connected; anything else is a failure the person can retry, so
  // one app that did not finish never strands the rest of the step.
  createEffect(
    () => SINGLE_COMPOSIO_SLUGS.filter((slug) => pendingFor(slug)),
    (pending, previous) => {
      const uid = user()?.uid
      for (const slug of previous ?? []) {
        if (!uid || pending.includes(slug) || awaitingSlugs.get(slug) !== uid)
          continue
        awaitingSlugs.delete(slug)
        void singles.refetch().then((result) => {
          const entry = result.data?.pages
            .flatMap((page) => page.apps)
            .find((candidate) => candidate.slug === slug)
          if (
            mounted &&
            user()?.uid === uid &&
            !pendingFor(slug) &&
            attemptStates()[slug] !== "minting" &&
            entry?.connectionStatus !== "connected"
          )
            setAttemptState(slug, "failed")
        })
      }
    }
  )
  let mounted = true
  const popupTimers = new Set<number>()
  onCleanup(() => {
    mounted = false
    for (const timer of popupTimers) window.clearInterval(timer)
  })
  onCleanup(
    onComposioConnectionComplete(() => {
      void singles.refetch()
      google.refetch()
    })
  )

  const githubConnected = () =>
    githubStatus.isSuccess && !!githubStatus.data?.connected

  const chatApp = (id: string) => chat.apps().find((app) => app.id === id)

  const available = (app: OnboardingAppOption): boolean => {
    switch (app.kind) {
      case "google":
        return !google.isError()
      case "github":
        return true
      case "chat": {
        // Flag-gated connectors (Telegram, Discord…) are simply absent from
        // the catalog for accounts without the flag, so this is the gate.
        const entry = chatApp(app.ref)
        return !!entry && !entry.comingSoon
      }
      case "composio":
        return singleApps().some((candidate) => candidate.slug === app.ref)
    }
  }

  const stateOf = (app: OnboardingAppOption): AppState => {
    switch (app.kind) {
      case "google":
        return google.summary().connectedSlugs.length > 0 ? "connected" : "idle"
      case "github":
        if (githubConnected()) return "connected"
        return githubOAuth.isConnecting() ? "connecting" : "idle"
      case "chat":
        return chatApp(app.ref)?.connected ? "connected" : "idle"
      case "composio": {
        const entry = singleApps().find((c) => c.slug === app.ref)
        if (entry?.connectionStatus === "connected") return "connected"
        if (attemptStates()[app.ref] === "minting") return "connecting"
        if (attemptStates()[app.ref] === "failed") return "failed"
        if (pendingFor(app.ref) || entry?.connectionStatus === "connecting")
          return "connecting"
        return "idle"
      }
    }
  }

  const connectSingle = async (slug: string, name: string) => {
    const uid = user()?.uid
    if (!uid || attemptStates()[slug] === "minting") return
    const desktop = isDesktopApp()
    // Web needs to reserve its popup inside the click.
    const popup = desktop
      ? null
      : openComposioConnectPopup(slug, {
          closeButtonText: t(msg("Cancel")),
        })
    if (!desktop && !popup) {
      toast.error(t(msg("Allow pop-ups to connect {{name}}."), { name }))
      return
    }
    const isCurrent = () => mounted && user()?.uid === uid
    setAttemptState(slug, "minting")
    let attemptId: string | undefined
    let handoffFailed = false
    try {
      const { redirectUrl, connectedAccountId } = await connectComposio.mutate({
        slug,
      })
      attemptId = connectedAccountId
      if (!isCurrent() || popup?.closed) {
        popup?.close()
        releaseComposioAuthorization(uid, connectedAccountId)
        return
      }
      awaitingSlugs.set(slug, uid)
      if (!popup) {
        await openURLForCurrentPlatform(redirectUrl)
        return
      }
      popup.location.href = redirectUrl
      // Closing only frees the slot for another attempt. The pending queue
      // continues to verify the account.
      const timer = window.setInterval(() => {
        if (!popup.closed) return
        window.clearInterval(timer)
        popupTimers.delete(timer)
        releaseComposioAuthorization(uid, connectedAccountId)
        if (isCurrent()) void singles.refetch()
      }, 400)
      popupTimers.add(timer)
    } catch (error) {
      popup?.close()
      if (attemptId) releaseComposioAuthorization(uid, attemptId)
      if (!isCurrent()) return
      if (attemptId) {
        awaitingSlugs.delete(slug)
        handoffFailed = true
      }
      toast.error(getErrorMessage(error))
    } finally {
      if (isCurrent())
        setAttemptState(slug, handoffFailed ? "failed" : undefined)
    }
  }

  const connect = (app: OnboardingAppOption) => {
    switch (app.kind) {
      case "google":
        setGoogleDialogOpen(true)
        return
      case "github":
        void githubOAuth.connect().catch((error: unknown) => {
          toast.error(getErrorMessage(error))
        })
        return
      case "chat":
        setOpenChatAppId(app.ref)
        return
      case "composio":
        void connectSingle(app.ref, app.name)
        return
    }
  }

  const ordered = createMemo(() => orderAppsForRole(props.role, available))
  const connectedCount = createMemo(
    () =>
      [...ordered().suggested, ...ordered().more].filter(
        (app) => stateOf(app) === "connected"
      ).length
  )
  const [showMore, setShowMore] = createSignal(false)

  // A new connection may have earned credits server-side. Refresh the profile
  // so the meter tells the truth, and say so once when it moves.
  createEffect(connectedCount, (count, previous) => {
    if (previous === undefined || count <= previous) return
    void queryClient.invalidateQueries({ queryKey: onboardingProfileBaseKey })
  })
  createEffect(
    () => props.credits?.earned ?? 0,
    (earned, previous) => {
      if (previous === undefined || earned <= previous) return
      toast.success(
        t(msg("{{amount}} free credits added to your balance."), {
          amount: formatDollarBalance(earned - previous),
        })
      )
    }
  )

  const roleLabel = () =>
    ROLE_OPTIONS.find((role) => role.id === props.role)?.label ?? ""
  const remainingReward = () => {
    const credits = props.credits
    if (!credits?.eligible) return 0
    return Math.max(0, credits.cap - credits.signupGrant - credits.earned)
  }

  const Tile = (tileProps: { app: OnboardingAppOption; large?: boolean }) => {
    const state = () => stateOf(tileProps.app)
    // Only a link being minted blocks the button. A sign-in that is waiting in
    // another window can always be started again, so an abandoned window never
    // leaves the tile stuck.
    const minting = () =>
      tileProps.app.kind === "composio"
        ? attemptStates()[tileProps.app.ref] === "minting"
        : state() === "connecting"
    const retryable = () =>
      tileProps.app.kind === "composio" &&
      (state() === "failed" || (state() === "connecting" && !minting()))
    const reward = () => rewardFor(props.credits, tileProps.app.rewardGroup)
    return (
      <div
        class={cn(
          // min-w-0: a grid item's automatic minimum is its content width,
          // which would let the truncated blurb push the tile off-screen.
          "flex min-w-0 items-center gap-4 rounded-xl border border-border p-4 transition-colors",
          state() === "connected" && "border-status-positive/40 bg-muted/25"
        )}
        data-onboarding-app={tileProps.app.id}
        data-state={state()}
      >
        <span
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-background"
          aria-hidden="true"
        >
          <AppMark app={tileProps.app} icon={iconFor(tileProps.app)} />
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex flex-wrap items-center gap-2">
            <span class="text-sm font-semibold">{tileProps.app.name}</span>
            <Show when={reward() > 0 && state() !== "connected"}>
              <span class="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                <Coins class="h-3 w-3" aria-hidden="true" />+
                {formatDollarBalance(reward())}
              </span>
            </Show>
          </span>
          <Switch
            fallback={
              <span class="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                {t(msg(tileProps.app.blurb))}
              </span>
            }
          >
            <Match when={state() === "connecting" && !minting()}>
              <span
                class="mt-0.5 block text-xs text-muted-foreground"
                role="status"
              >
                {t(msg("Finish signing in to {{name}} in the other window."), {
                  name: tileProps.app.name,
                })}
              </span>
            </Match>
            <Match when={state() === "failed"}>
              <span
                class="mt-0.5 block text-xs text-status-negative"
                role="status"
              >
                {t(msg("{{name}} didn't connect."), {
                  name: tileProps.app.name,
                })}
              </span>
            </Match>
          </Switch>
        </span>
        <Show
          when={state() !== "connected"}
          fallback={
            <span class="inline-flex items-center gap-1.5 text-sm font-medium text-status-positive">
              <Check class="h-4 w-4" aria-hidden="true" />
              <T>Connected</T>
            </span>
          }
        >
          <button
            type="button"
            class="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            disabled={minting()}
            onClick={() => connect(tileProps.app)}
            aria-label={
              retryable()
                ? t(msg("Try connecting {{name}} again"), {
                    name: tileProps.app.name,
                  })
                : t(msg("Connect {{name}}"), {
                    name: tileProps.app.name,
                  })
            }
          >
            <Show when={minting()}>
              <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            </Show>
            <Show when={retryable()} fallback={<T>Connect</T>}>
              <T>Try again</T>
            </Show>
          </button>
        </Show>
      </div>
    )
  }

  const iconFor = (app: OnboardingAppOption): string =>
    singleApps().find((candidate) => candidate.slug === app.ref)?.iconUrl ?? ""

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={<T>Connect your apps</T>}
      lede={
        <Show
          when={roleLabel()}
          fallback={
            <T>
              Ditto works across the tools you already use. Nothing connects
              until you approve it on that app's own sign-in.
            </T>
          }
        >
          {t(
            msg(
              "Picked for {{role}} work. Nothing connects until you approve it on that app's own sign-in."
            ),
            { role: roleLabel().toLowerCase() }
          )}
        </Show>
      }
      // "Continue" only once something is connected. Before that, moving on
      // is skipping; one button that says so beats two that do the same thing.
      primary={
        connectedCount() > 0
          ? {
              label: <T>Continue</T>,
              onClick: () => props.onContinue(connectedCount()),
              testId: "onboarding-apps-continue",
            }
          : {
              label: <T>Skip for now</T>,
              onClick: props.onSkip,
              variant: "outline",
              testId: "onboarding-apps-skip",
            }
      }
    >
      <Show when={remainingReward() > 0}>
        <div class="mb-6 flex items-start gap-3 rounded-xl border border-border bg-muted/25 p-3 sm:p-4">
          <Coins class="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <p class="text-sm font-semibold">
              {t(msg("Earn up to {{amount}} more free credits"), {
                amount: formatDollarBalance(remainingReward()),
              })}
            </p>
            {/* Each tile carries its own reward chip, so a phone skips this
                line and keeps the first apps above the fold. */}
            <p class="mt-1 hidden text-sm leading-6 text-muted-foreground sm:block">
              {t(
                msg(
                  "Each app you connect now adds {{app}} in credits; GitHub and Google Workspace add {{featured}} each."
                ),
                {
                  app: formatDollarBalance(1_000_000_000),
                  featured: formatDollarBalance(2_000_000_000),
                }
              )}
            </p>
            <div
              class="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label={t(msg("Free credits earned"))}
              aria-valuemin={0}
              aria-valuemax={props.credits?.cap ?? 0}
              aria-valuenow={
                (props.credits?.signupGrant ?? 0) + (props.credits?.earned ?? 0)
              }
            >
              <div
                class="h-full rounded-full bg-foreground transition-[width]"
                style={{
                  width: `${Math.min(
                    100,
                    (((props.credits?.signupGrant ?? 0) +
                      (props.credits?.earned ?? 0)) /
                      Math.max(1, props.credits?.cap ?? 1)) *
                      100
                  )}%`,
                }}
              />
            </div>
            <p class="mt-2 text-xs text-muted-foreground">
              {t(msg("{{have}} of {{cap}} credits"), {
                have: formatDollarBalance(
                  (props.credits?.signupGrant ?? 0) +
                    (props.credits?.earned ?? 0)
                ),
                cap: formatDollarBalance(props.credits?.cap ?? 0),
              })}
            </p>
          </div>
        </div>
      </Show>

      <h2 class="mb-3 text-sm font-semibold text-muted-foreground">
        <T>Suggested for you</T>
      </h2>
      <div class="grid gap-3 sm:grid-cols-2" data-testid="onboarding-suggested">
        <For each={ordered().suggested}>
          {(app) => <Tile app={app} large />}
        </For>
      </div>

      <Show when={ordered().more.length > 0}>
        <button
          type="button"
          class="mt-6 inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={showMore() ? "true" : "false"}
          onClick={() => setShowMore((open) => !open)}
        >
          <Show
            when={showMore()}
            fallback={t(msg("More apps ({{count}})"), {
              count: ordered().more.length,
            })}
          >
            <T>Fewer apps</T>
          </Show>
          <ChevronDown
            class={cn(
              "h-4 w-4 transition-transform",
              showMore() && "rotate-180"
            )}
            aria-hidden="true"
          />
        </button>
        <Show when={showMore()}>
          <div class="mt-3 grid gap-3 sm:grid-cols-2">
            <For each={ordered().more}>{(app) => <Tile app={app} />}</For>
          </div>
        </Show>
      </Show>

      <GoogleWorkspaceBundleDialog
        bundle={google}
        open={googleDialogOpen()}
        onOpenChange={setGoogleDialogOpen}
      />
      <ChatAppDialog
        app={openChatApp()}
        paidPlanRequired={chat.requiresPaidPlan?.()}
        billingChecking={
          chat.billingReady?.() === false && !chat.billingError?.()
        }
        billingError={chat.billingError?.()}
        onRetryBilling={() => void chat.retryBilling?.()}
        onRefresh={chat.refreshConnections}
        onOpenChange={(open) => {
          if (!open) setOpenChatAppId(null)
        }}
        onConnect={async (provider, creds, signal) => {
          // A same-tab OAuth connector leaves this page; come back here.
          setOnboardingReturn("/onboarding")
          const step = await chat.handleConnect(provider, creds, signal)
          if (step.kind === "done" && !signal?.aborted) setOpenChatAppId(null)
          return step
        }}
        onDisconnect={chat.handleDisconnect}
      />
    </StepFrame>
  )
}

function AppMark(props: { app: OnboardingAppOption; icon: string }) {
  return (
    <Show
      when={props.app.kind !== "google"}
      fallback={<SiGoogleColor class="h-6 w-6" />}
    >
      <Show
        when={props.app.kind === "composio"}
        fallback={
          <ConnectorLogo
            logoKey={props.app.ref}
            provider={props.app.id}
            size={24}
            aria-label={props.app.name}
          />
        }
      >
        <AppIcon
          url={props.icon}
          alt=""
          fallbackLabel={props.app.name}
          loading="eager"
          class="h-7 w-7 rounded-md"
        />
      </Show>
    </Show>
  )
}

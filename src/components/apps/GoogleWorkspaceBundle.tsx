import { CheckCircle2, Loader2, Unplug } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { isComposingKey } from "@/lib/isComposingKey"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import type { ComposioApp } from "@/api/composio"
import { FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH } from "@/api/features"
import { useComposioApps, useConnectComposioApp } from "@/hooks/useComposioApps"
import {
  COMPOSIO_AUTHORIZATION_HOLD_MS,
  releaseComposioAppAuthorizations,
} from "@/hooks/useComposioConnectionCompletion"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import {
  beginComposioBundleRun,
  cancelComposioBundleRun,
  clearComposioBundleRun,
  type ComposioBundleRun,
  type ComposioBundleStepState,
  composioBundleStepStates,
  type ComposioConnectWindow,
  type ComposioLinkNavigator,
  onComposioConnectionComplete,
  openComposioConnectPopup,
  readComposioBundleRun,
  resumeNativeComposioBundleRun,
} from "@/lib/composioConnectFlow"
import { isBundledDesktopOrigin } from "@/lib/connectorOAuth"
import { bindDesktopComposioConnection } from "@/lib/desktopComposioConnect"
import { isDesktopApp, isNativePlatform } from "@/lib/platform"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import { track } from "@/lib/analytics"
import AppIcon from "./AppIcon"
import { GoogleAccounts } from "./GoogleAccounts"
import {
  type FirstGoogleConnection,
  groupGoogleAccounts,
} from "./googleAccountGroups"
import { OlderGoogleAgents } from "./OlderGoogleAgents"
import { OlderGoogleUses } from "./OlderGoogleUses"
import { connectionAccountName } from "./ConnectionAccountIdentity"
import { AccountReach } from "./ConnectionReach"
import { appConnectionIssue, connectionIssue } from "./connectionIssue"
import {
  GOOGLE_SUPER_SLUG,
  GOOGLE_WORKSPACE_SLUGS,
  summarizeGoogleWorkspace,
} from "./googleWorkspace"
import { Button } from "../ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog"
import { Skeleton } from "../ui/skeleton"

/**
 * Google as one app.
 *
 * Composio authorizes a single toolkit per hosted flow, so "connect Google"
 * used to mean visiting the catalog five separate times. This bundle keeps that
 * per-app granularity — every service stays its own connection, disconnectable
 * on its own — while letting someone tick the services they want and sign in
 * once per service without hunting for each card.
 */
const NATIVE_CONNECTED_CHECKS = 3
const NATIVE_CONNECTED_CHECK_INTERVAL_MS = 1_000
const serviceActionClass =
  "h-auto min-h-11 max-w-full wrap-anywhere whitespace-normal"

export const useGoogleWorkspaceBundle = () => {
  const catalog = useComposioApps(() => ({
    slugs: [...GOOGLE_WORKSPACE_SLUGS],
    limit: GOOGLE_WORKSPACE_SLUGS.length,
  }))
  const workspaceApps = createMemo(
    () => queryData(catalog)?.pages.flatMap((page) => page.apps) ?? []
  )
  const summary = createMemo(() => summarizeGoogleWorkspace(workspaceApps()))
  return {
    summary,
    isPending: () => catalog.isPending,
    isError: () => catalog.isError,
    refetch: () => void catalog.refetch(),
    /**
     * Whether the backend now reports `slug` connected: `true`, `false` from a
     * refresh that succeeded, or `undefined` when no refresh succeeded.
     * Composio can take a moment to mark a just-authorized account active, so
     * a negative answer is re-checked briefly before it is believed.
     */
    isConnected: async (slug: string): Promise<boolean | undefined> => {
      let answered = false
      for (let attempt = 0; attempt < NATIVE_CONNECTED_CHECKS; attempt++) {
        if (attempt > 0)
          await new Promise((resolve) =>
            setTimeout(resolve, NATIVE_CONNECTED_CHECK_INTERVAL_MS)
          )
        const result = await catalog.refetch()
        // A failed refresh resolves with stale data; it answers nothing.
        if (result.isError) continue
        answered = true
        const app = result.data?.pages
          .flatMap((page) => page.apps)
          .find((candidate) => candidate.slug === slug)
        if (app?.connectionStatus === "connected") return true
      }
      return answered ? false : undefined
    },
  }
}

export type GoogleWorkspaceBundle = ReturnType<typeof useGoogleWorkspaceBundle>

export const GoogleWorkspaceBundleDialog: Component<{
  bundle: GoogleWorkspaceBundle
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Fired once per run that connected at least one Google service. */
  onConnected?: () => void
  /** Open one service's account manager, to reconnect or remove an account. */
  onReview: (slug: string) => void
  /** Ditto's first Google connection, which some accounts still have. */
  first?: FirstGoogleConnection & { isError: boolean; onManage: () => void }
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const desktopSystemBrowserOAuth = useCachedFeature(
    FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH
  )
  const connect = useConnectComposioApp()
  const reviewHeadingId = createUniqueId()
  const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set())
  // The run lives in shared storage because the window making progress is the
  // popup, not this one. Mirror it into a signal and follow its updates.
  // A running bundle with no progress past the authorization hold window is
  // treated as abandoned so reopening the dialog never stays stuck on
  // "Signing in…" after a closed popup (DITTO-2064).
  let activePopup: ComposioConnectWindow | null = null
  const readActiveBundleRun = (
    uid: string | undefined,
    now = Date.now()
  ): ComposioBundleRun | null => {
    const current = readComposioBundleRun(now)
    if (
      current?.status === "running" &&
      now - current.updatedAt >= COMPOSIO_AUTHORIZATION_HOLD_MS &&
      (!activePopup || activePopup.closed)
    ) {
      if (uid) releaseComposioAppAuthorizations(uid, current.startedAt)
      clearComposioBundleRun()
      return null
    }
    return current
  }
  const [run, setRun] = createSignal<ComposioBundleRun | null>(
    readComposioBundleRun()
  )
  const running = () => run()?.status === "running"
  const stepState = (): Record<string, ComposioBundleStepState> => {
    const current = run()
    return current ? composioBundleStepStates(current) : {}
  }
  let finishedRunAt = 0
  onCleanup(
    onComposioConnectionComplete(() => setRun(readActiveBundleRun(user()?.uid)))
  )
  createEffect(
    () => ({ open: props.open, uid: user()?.uid }),
    ({ open, uid }) => {
      if (!open) return
      const sync = () => setRun(readActiveBundleRun(uid))
      sync()
      window.addEventListener("focus", sync)
      return () => window.removeEventListener("focus", sync)
    }
  )

  // A run ends in another window, so completion is observed rather than
  // awaited: report it once, refresh what the catalog now says, and let the
  // dialog fall back to its normal selection state.
  createEffect(run, (current) => {
    if (!current || current.status === "running") return
    if (current.startedAt === finishedRunAt) return
    finishedRunAt = current.startedAt
    props.bundle.refetch()
    if (current.connected.length > 0) props.onConnected?.()
    if (current.failed.length > 0) {
      toast.error(
        t(msg("Couldn't start {{count}} of your Google connections."), {
          count: current.failed.length,
        })
      )
    } else if (current.connected.length > 0) {
      toast.success(
        t(msg("Connected {{count}} Google apps."), {
          count: current.connected.length,
        })
      )
    }
    // The run's own step states are cleared below; the rows then show what the
    // refreshed catalog says, which is the only real answer for these steps.
    // The dialog stays open (see below) so that answer is on screen.
    if (current.unconfirmed.length > 0) {
      toast.info(
        t(
          msg(
            "Ditto couldn't confirm {{count}} Google connections. Apps marked connected below are ready; select any others to try again."
          ),
          { count: current.unconfirmed.length }
        )
      )
    }
    clearComposioBundleRun()
    setRun(null)
    if (
      current.status === "done" &&
      current.failed.length === 0 &&
      current.unconfirmed.length === 0
    ) {
      props.onOpenChange(false)
    }
  })

  // Connecting one of these again would add a second account beside the broken
  // one, so they are reviewed in their own account manager and are not offered
  // in the lists below.
  const reviewApps = createMemo(() =>
    props.bundle
      .summary()
      .attentionApps.filter((app) => app.connections.length > 0)
  )
  const otherApps = createMemo(() => {
    const review = new Set(reviewApps().map((app) => app.slug))
    return props.bundle.summary().apps.filter((app) => !review.has(app.slug))
  })
  const superApp = createMemo(() =>
    otherApps().find((app) => app.slug === GOOGLE_SUPER_SLUG)
  )
  const apps = createMemo(() =>
    otherApps().filter((app) => app.slug !== GOOGLE_SUPER_SLUG)
  )
  const hasIndividual = () =>
    apps().some((app) => app.connectionStatus === "connected")
  const accounts = createMemo(() =>
    groupGoogleAccounts(props.bundle.summary().apps, props.first)
  )
  const [keepIndividual, setKeepIndividual] = createSignal(false)
  // With the one sign-in, connecting a product on its own is the exception.
  let individualHeading: HTMLHeadingElement | undefined
  const [showIndividual, setShowIndividual] = createSignal(false)
  const individualShown = () =>
    showIndividual() || superApp()?.connectionStatus !== "connected"
  createEffect(
    () => props.open,
    (open) => {
      if (open) return
      setKeepIndividual(false)
      setShowIndividual(false)
    }
  )
  const connectable = createMemo(() =>
    apps().filter((app) => app.connectionStatus !== "connected")
  )

  createEffect(
    () => ({
      open: props.open,
      running: running(),
      slugs: props.bundle.summary().suggestedSlugs,
    }),
    ({ open, running, slugs }) => {
      if (!open || running) return
      setSelected(new Set(slugs))
    }
  )

  const toggle = (slug: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(slug)) next.delete(slug)
      else next.add(slug)
      return next
    })

  const selectedApps = createMemo(() =>
    connectable().filter((app) => selected().has(app.slug))
  )
  const allSelected = () =>
    connectable().length > 0 && selectedApps().length === connectable().length

  const runConnect = (queue: string[]) => {
    if (queue.length === 0 || running()) return

    // The window has to be created inside this click, or the browser treats
    // step one as an unsolicited popup.
    //
    // In the native app and bundled Desktop (`ditto-desktop://app`), the
    // Composio callback lands on a hosted origin whose localStorage cannot see
    // this run. This window advances the run when each step returns, and only
    // once the backend confirms that step connected.
    const bundledDesktop = isBundledDesktopOrigin()
    const useDesktopSystemBrowser = desktopSystemBrowserOAuth()
    const openerDriven =
      isNativePlatform() ||
      bundledDesktop ||
      (useDesktopSystemBrowser && isDesktopApp())
    const openerOptions = openerDriven
      ? {
          closeButtonText: t(msg("Done")),
          useDesktopSystemBrowser,
          onDesktopOpenFailed: () => {
            toast.error(
              t(
                msg(
                  "Couldn't open your browser to connect your Google apps. Try again."
                )
              )
            )
          },
          onReturn: () => {
            void resumeNativeComposioBundleRun(
              navigator,
              props.bundle.isConnected
            ).then((next) => {
              if (next) setRun(next)
            })
          },
        }
      : undefined
    let popup = openComposioConnectPopup("google-workspace", openerOptions)
    if (!popup) {
      toast.error(
        bundledDesktop
          ? t(msg("Couldn't open the Google sign-in window."))
          : t(msg("Allow pop-ups to connect your Google apps."))
      )
      return
    }
    activePopup = popup
    let pendingConnectionId = ""
    const navigator: ComposioLinkNavigator = {
      mintLink: async (slug, run) => {
        const { redirectUrl, connectedAccountId } = await connect.mutate({
          slug,
          bundleRun: run.startedAt,
        })
        pendingConnectionId = connectedAccountId
        return redirectUrl
      },
      navigate: (url) => {
        if (useDesktopSystemBrowser && isDesktopApp() && !bundledDesktop) {
          popup?.close()
          popup = openComposioConnectPopup("google-workspace", openerOptions)
          activePopup = popup
        } else if (openerDriven && popup?.closed) {
          popup = openComposioConnectPopup("google-workspace", openerOptions)
          activePopup = popup
        }
        if (!popup) throw new Error("Unable to open Google sign-in window")
        if (pendingConnectionId) {
          bindDesktopComposioConnection(popup, pendingConnectionId)
          pendingConnectionId = ""
        }
        popup.location.href = url
      },
      close: () => {
        popup?.close()
        if (activePopup === popup) activePopup = null
      },
    }
    track("apps", {
      action: "google_workspace_bundle_connect",
      count: queue.length,
    })
    finishedRunAt = 0
    void beginComposioBundleRun(queue, navigator).then(setRun)
    setRun(readComposioBundleRun())
  }

  /**
   * Stopping ends the run here, but it cannot reach into the Google window:
   * COOP severed that handle the moment the popup left Ditto's origin. The
   * popup closes itself the next time a hosted flow lands back on Ditto, so
   * say plainly that an abandoned consent screen is the person's to close.
   */
  const stopRun = () => {
    const stopped = readComposioBundleRun()
    const uid = user()?.uid
    // Releasing is scoped to the signed-in user, so a Stop pressed before sign-in
    // has resolved must not cancel a run whose sign-ins it cannot free.
    if (stopped && !uid) {
      toast.error(t(msg("Still signing you in. Press Stop again in a moment.")))
      return
    }
    cancelComposioBundleRun()
    activePopup?.close()
    activePopup = null
    // This window never sees the Google window close, so stopping is the
    // person's word that its consent screen is abandoned. Without releasing
    // it, connecting the same service again was refused as an overlapping
    // sign-in and the row read "Failed" (backend#4606).
    if (stopped && uid) releaseComposioAppAuthorizations(uid, stopped.startedAt)
    setRun(readComposioBundleRun())
    toast.info(t(msg("Stopped. You can close the Google window.")))
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="max-h-[min(48rem,calc(100dvh-2rem))] overflow-y-auto sm:max-w-2xl">
        <DialogHeader class="pr-8">
          <DialogTitle>
            <Show
              when={reviewApps().length > 0}
              fallback={
                <Show
                  when={accounts().length > 0}
                  fallback={<T>Connect Google</T>}
                >
                  Google
                </Show>
              }
            >
              <T>Review Google</T>
            </Show>
          </DialogTitle>
          <DialogDescription class="text-pretty">
            <Show
              when={reviewApps().length > 0}
              fallback={
                <Show
                  when={accounts().length > 0}
                  fallback={
                    <T>
                      Connecting is optional. Review the permissions in Google
                      before granting access.
                    </T>
                  }
                >
                  <T>
                    The Google accounts Ditto can use, and how each one is
                    connected.
                  </T>
                </Show>
              }
            >
              <T>
                Review the services that need it. Your other Google connections
                keep working.
              </T>
            </Show>
          </DialogDescription>
          <AccountReach />
        </DialogHeader>

        <GoogleAccounts
          accounts={accounts()}
          nameOf={(slug) =>
            props.bundle.summary().apps.find((app) => app.slug === slug)
              ?.name ?? slug
          }
          onManage={(slug) => props.onReview(slug)}
          onManageFirst={props.first?.onManage}
        />
        <Show when={props.first?.isError && !props.first.accounts.length}>
          <div class="feedback-callout" role="alert">
            <p class="text-sm font-medium text-foreground">
              <T>Ditto couldn't check your older Google connection.</T>
            </p>
            <Button
              variant="outline"
              size="sm"
              class="mt-3 min-h-11"
              onClick={() => props.first?.onManage()}
            >
              <T>Open it</T>
            </Button>
          </div>
        </Show>
        <Show
          when={!props.bundle.isPending()}
          fallback={
            <div class="space-y-1" aria-hidden="true">
              <For each={[1, 2, 3, 4, 5]}>
                {() => <Skeleton class="h-14 w-full rounded-lg" />}
              </For>
            </div>
          }
        >
          <Show
            when={!props.bundle.isError()}
            fallback={
              <div class="feedback-callout" role="alert">
                <p class="text-sm font-medium text-foreground">
                  <T>We couldn't load your Google apps.</T>
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  class="mt-3 min-h-11"
                  onClick={() => props.bundle.refetch()}
                >
                  <T>Try again</T>
                </Button>
              </div>
            }
          >
            <Show when={reviewApps().length > 0}>
              <section class="space-y-2" aria-labelledby={reviewHeadingId}>
                <h3 id={reviewHeadingId} class="font-medium">
                  <T>Needs attention</T>
                </h3>
                <div class="divide-y divide-border overflow-hidden rounded-lg border border-border">
                  <For each={reviewApps()}>
                    {(app) => (
                      <GoogleServiceReviewRow
                        app={app}
                        disabled={running()}
                        onReview={() => props.onReview(app.slug)}
                      />
                    )}
                  </For>
                </div>
              </section>
            </Show>
            <Show
              when={
                superApp() &&
                superApp()?.connectionStatus !== "connected" &&
                (!keepIndividual() ||
                  !hasIndividual() ||
                  superApp()?.connectionStatus !== "available")
              }
              fallback={
                <Show when={superApp() && keepIndividual()}>
                  <Button
                    type="button"
                    variant="ghost"
                    class={serviceActionClass}
                    onClick={() => setKeepIndividual(false)}
                  >
                    <T>Show one sign-in for all of Google</T>
                  </Button>
                </Show>
              }
            >
              <div class="space-y-3 rounded-xl border p-4">
                <h3 class="font-medium">
                  <T>All of Google in one sign-in</T>
                </h3>
                <p class="text-sm text-muted-foreground">
                  <T>
                    Give Ditto access to Gmail, Calendar, Drive and more through
                    Composio in one sign-in. For narrower access, choose
                    individual services below.
                  </T>
                </p>
                <Show when={hasIndividual()}>
                  <p class="text-sm">
                    <T>
                      Your individual connections stay active for existing
                      workflows. Use the same Google account to combine matching
                      actions in search. Keep separate accounts for work and
                      personal use.
                    </T>
                  </p>
                </Show>
                <Button
                  type="button"
                  class={serviceActionClass}
                  disabled={running() || selectedApps().length > 0}
                  onClick={() => runConnect([GOOGLE_SUPER_SLUG])}
                >
                  <Show
                    when={superApp()?.connectionStatus === "needs_attention"}
                    fallback={<T>Connect all of Google</T>}
                  >
                    <T>Reconnect Google</T>
                  </Show>
                </Button>
                <Show
                  when={
                    hasIndividual() &&
                    superApp()?.connectionStatus === "available"
                  }
                >
                  <Button
                    type="button"
                    variant="ghost"
                    class={serviceActionClass}
                    disabled={running()}
                    onClick={() => setKeepIndividual(true)}
                  >
                    <T>Keep individual services</T>
                  </Button>
                </Show>
              </div>
            </Show>
            <OlderGoogleUses
              open={props.open}
              apps={props.bundle.summary().apps}
            />
            <OlderGoogleAgents
              open={props.open}
              apps={props.bundle.summary().apps}
            />
            <Show when={apps().length > 0 && !individualShown()}>
              <Button
                type="button"
                variant="ghost"
                class={serviceActionClass}
                onClick={() => {
                  setShowIndividual(true)
                  queueMicrotask(() => individualHeading?.focus())
                }}
              >
                <T>Connect a service on its own</T>
              </Button>
            </Show>
            <Show when={apps().length > 0 && individualShown()}>
              <h3
                class="font-medium"
                tabindex="-1"
                ref={(el) => {
                  individualHeading = el
                }}
              >
                <T>Individual services</T>
              </h3>
              <div class="flex items-center justify-between gap-3">
                <p class="text-xs text-muted-foreground" aria-live="polite">
                  <Show
                    when={connectable().length > 0}
                    fallback={
                      <Show
                        when={reviewApps().length > 0}
                        fallback={<T>Every Google service is connected.</T>}
                      >
                        <T>Every other Google service is connected.</T>
                      </Show>
                    }
                  >
                    <Plural
                      n={selectedApps().length}
                      one="1 service selected"
                      other="{n} services selected"
                    />
                  </Show>
                </p>
                <Show when={connectable().length > 0}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="min-h-10"
                    disabled={running()}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        event.repeat &&
                        !isComposingKey(event)
                      )
                        event.preventDefault()
                    }}
                    onClick={() =>
                      setSelected(
                        allSelected()
                          ? new Set()
                          : new Set(connectable().map((app) => app.slug))
                      )
                    }
                  >
                    <Show fallback={<T>Select all</T>} when={allSelected()}>
                      <T>Clear all</T>
                    </Show>
                  </Button>
                </Show>
              </div>

              <div class="divide-y divide-border overflow-hidden rounded-lg border border-border">
                <For each={apps()}>
                  {(app) => (
                    <GoogleServiceRow
                      app={app}
                      selected={selected().has(app.slug)}
                      disabled={running()}
                      state={stepState()[app.slug]}
                      onToggle={() => toggle(app.slug)}
                    />
                  )}
                </For>
              </div>
            </Show>
            <p class="text-xs text-muted-foreground" aria-live="polite">
              <Show when={running()}>
                <T>Finish signing in with Google in the other window.</T>
              </Show>
            </p>

            <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
              <Show when={running()}>
                <Button
                  type="button"
                  variant="ghost"
                  class="min-h-11"
                  onClick={stopRun}
                >
                  <T>Stop</T>
                </Button>
              </Show>
              <Show
                when={
                  running() ||
                  selectedApps().length > 0 ||
                  (!superApp() && reviewApps().length === 0)
                }
              >
                <Button
                  type="button"
                  class="min-h-11"
                  disabled={running() || selectedApps().length === 0}
                  onClick={() =>
                    runConnect(selectedApps().map((app) => app.slug))
                  }
                >
                  <Show when={running()}>
                    <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                  </Show>
                  <Show
                    when={!running()}
                    fallback={<T>Waiting for the Google window…</T>}
                  >
                    <Plural
                      n={selectedApps().length}
                      one="Connect 1 service"
                      other="Connect {n} services"
                    />
                  </Show>
                </Button>
              </Show>
            </div>
          </Show>
        </Show>
      </DialogContent>
    </Dialog>
  )
}

/** A service whose account needs review: which account, and what is wrong. */
const GoogleServiceReviewRow: Component<{
  app: ComposioApp
  disabled: boolean
  onReview: () => void
}> = (props) => {
  const t = useT()
  const issues = createMemo(() => {
    const broken = props.app.connections
      .map((connection, index) => ({
        // The names the account manager uses; it keeps emails behind a reveal.
        account: connectionAccountName(
          connection,
          index > 0
            ? t(msg("{{app}} account {{number}}"), {
                app: props.app.name,
                number: index + 1,
              })
            : props.app.connections.length > 1
              ? t(msg("{{app}} account"), { app: props.app.name })
              : ""
        ),
        reason: connectionIssue(connection, t),
      }))
      .filter((issue) => issue.reason)
      .map(({ account, reason }) =>
        account
          ? t(msg("{{account}}: {{reason}}"), { account, reason })
          : reason
      )
    return broken.length > 0
      ? [...new Set(broken)]
      : [appConnectionIssue(props.app, t)]
  })

  return (
    <div class="flex items-center gap-3 p-3">
      <AppIcon url={props.app.iconUrl} alt="" class="h-9 w-9 shrink-0" />
      <div class="min-w-0 flex-1">
        <span class="block text-sm font-medium text-foreground">
          {props.app.name}
        </span>
        <For each={issues()}>
          {(issue) => (
            <span class="block text-xs text-destructive [overflow-wrap:anywhere]">
              {issue}
            </span>
          )}
        </For>
      </div>
      <Button
        type="button"
        variant="outline"
        class="min-h-11 shrink-0"
        disabled={props.disabled}
        aria-label={t(msg("Review {{name}}"), { name: props.app.name })}
        onClick={() => props.onReview()}
      >
        <T>Review</T>
      </Button>
    </div>
  )
}

const GoogleServiceRow: Component<{
  app: ComposioApp
  selected: boolean
  disabled: boolean
  state?: ComposioBundleStepState
  onToggle: () => void
}> = (props) => {
  const t = useT()
  const connected = () => props.app.connectionStatus === "connected"
  const inputId = () => `google-bundle-${props.app.slug}`

  return (
    <div class="flex items-center gap-3 p-3">
      <Show
        when={!connected()}
        fallback={
          <span
            class="flex h-4 w-4 shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            <CheckCircle2 class="h-4 w-4 text-[var(--status-positive)]" />
          </span>
        }
      >
        <input
          id={inputId()}
          type="checkbox"
          class="h-4 w-4 shrink-0 accent-primary"
          checked={props.selected}
          disabled={props.disabled}
          onChange={props.onToggle}
        />
      </Show>
      <AppIcon url={props.app.iconUrl} alt="" class="h-9 w-9 shrink-0" />
      <label
        for={inputId()}
        class={cn(
          "min-w-0 flex-1",
          !connected() && !props.disabled && "cursor-pointer"
        )}
      >
        <span class="block truncate text-sm font-medium text-foreground">
          {props.app.name}
        </span>
        <span class="block truncate text-xs text-muted-foreground">
          <Show
            when={connected()}
            fallback={
              <T>
                <Var>{props.app.toolCount}</Var> tools
              </T>
            }
          >
            <T>Connected</T>
          </Show>
        </span>
      </label>
      <Show when={props.state && props.state !== "queued"}>
        <span
          class="shrink-0 text-[11px] font-medium text-muted-foreground"
          aria-live="polite"
        >
          <Show when={props.state === "connecting"}>
            <span class="inline-flex items-center gap-1 text-primary">
              <Loader2 class="h-3 w-3 animate-spin" aria-hidden="true" />
              <T>Signing in…</T>
            </span>
          </Show>
          <Show when={props.state === "connected"}>
            <span class="text-[var(--status-positive)]">
              <T>Connected</T>
            </span>
          </Show>
          <Show when={props.state === "failed"}>
            <span
              class="inline-flex items-center gap-1 text-destructive"
              title={t(msg("Ditto couldn't start this connection."))}
            >
              <Unplug class="h-3 w-3" aria-hidden="true" />
              <T>Failed</T>
            </span>
          </Show>
          <Show when={props.state === "unconfirmed"}>
            <T>Not confirmed</T>
          </Show>
          <Show when={props.state === "stopped"}>
            <T>Stopped</T>
          </Show>
        </span>
      </Show>
    </div>
  )
}

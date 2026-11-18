import { CheckCircle2, Loader2, Unplug } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import type { ComposioApp } from "@/api/composio"
import { useComposioApps, useConnectComposioApp } from "@/hooks/useComposioApps"
import {
  releaseComposioAppAuthorizations,
  releaseComposioAuthorization,
} from "@/hooks/useComposioConnectionCompletion"
import { useAuth } from "@/hooks/useAuth"
import {
  beginComposioBundleRun,
  cancelComposioBundleRun,
  clearComposioBundleRun,
  type ComposioBundleRun,
  type ComposioBundleStepState,
  composioBundleStepStates,
  type ComposioLinkNavigator,
  isCurrentComposioBundleStep,
  onComposioConnectionComplete,
  openComposioConnectPopup,
  readComposioBundleRun,
  resumeComposioBundleRun,
  resumeNativeComposioBundleRun,
} from "@/lib/composioConnectFlow"
import { openURLForCurrentPlatform } from "@/lib/desktop"
import { isDesktopApp, isNativePlatform } from "@/lib/platform"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import { track } from "@/lib/analytics"
import AppIcon from "./AppIcon"
import {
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
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const connect = useConnectComposioApp()
  const desktop = isDesktopApp()
  const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set())
  // The run lives in shared storage because the window making progress is the
  // popup, not this one. Mirror it into a signal and follow its updates.
  const [run, setRun] = createSignal<ComposioBundleRun | null>(
    readComposioBundleRun()
  )
  const running = () => run()?.status === "running"
  const stepState = (): Record<string, ComposioBundleStepState> => {
    const current = run()
    return current ? composioBundleStepStates(current) : {}
  }
  const [finishedRunAt, setFinishedRunAt] = createSignal(0)
  const syncRun = () => setRun(readComposioBundleRun())
  onCleanup(onComposioConnectionComplete(syncRun))

  // A run ends in another window, so completion is observed rather than
  // awaited: report it once, refresh what the catalog now says, and let the
  // dialog fall back to its normal selection state.
  createEffect(run, (current) => {
    if (!current || current.status === "running") return
    if (current.startedAt === finishedRunAt()) return
    setFinishedRunAt(current.startedAt)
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

  const apps = () => props.bundle.summary().apps
  const connectable = createMemo(() =>
    apps().filter((app) => app.connectionStatus !== "connected")
  )

  // Opening the dialog offers everything that is not connected yet; that is the
  // "select all of Google" case the bundle exists for. Reopening after a run
  // starts from whatever is still unconnected rather than the stale selection.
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

  const [desktopStep, setDesktopStep] = createSignal<{
    uid: string
    slug: string
    run: ComposioBundleRun
    navigator: ComposioLinkNavigator
  }>()
  const [desktopRunOwner, setDesktopRunOwner] = createSignal<{
    uid: string
    startedAt: number
  }>()

  const abandonDesktopRun = () => {
    const owner = desktopRunOwner()
    if (!owner) return
    setDesktopStep(undefined)
    setDesktopRunOwner(undefined)
    if (readComposioBundleRun()?.startedAt === owner.startedAt)
      clearComposioBundleRun()
    releaseComposioAppAuthorizations(owner.uid, owner.startedAt)
  }

  if (desktop) {
    // Desktop and the system browser have separate storage. Wait for the
    // pending authorization queue to verify the account and refresh the catalog.
    createEffect(
      () => ({
        step: desktopStep(),
        uid: user()?.uid,
        connectedSlugs: props.bundle.summary().connectedSlugs,
      }),
      ({ step, uid, connectedSlugs }) => {
        if (!step || uid !== step.uid || !connectedSlugs.includes(step.slug))
          return
        setDesktopStep(undefined)
        if (isCurrentComposioBundleStep(step.run))
          void resumeComposioBundleRun(step.navigator).then(syncRun)
      }
    )
    createEffect(
      () => user()?.uid,
      (uid, previousUid) => {
        if (!previousUid || uid === previousUid) return
        abandonDesktopRun()
        syncRun()
      }
    )
    onCleanup(abandonDesktopRun)
  }

  const startDesktopRun = (queue: string[], uid: string) => {
    let connectionId: string
    const navigator: ComposioLinkNavigator = {
      mintLink: async (slug, step) => {
        const { startedAt } = step
        setDesktopRunOwner({ uid, startedAt })
        const authorization = await connect.mutate({
          slug,
          bundleRun: startedAt,
        })
        connectionId = authorization.connectedAccountId
        if (user()?.uid !== uid || !isCurrentComposioBundleStep(step)) {
          releaseComposioAuthorization(uid, connectionId)
          throw new Error("Google Workspace connection was stopped.")
        }
        return authorization.redirectUrl
      },
      navigate: async (url, step) => {
        try {
          await openURLForCurrentPlatform(url)
        } catch (error) {
          releaseComposioAuthorization(uid, connectionId)
          throw error
        }
        if (user()?.uid === uid && isCurrentComposioBundleStep(step)) {
          setDesktopStep({
            uid,
            slug: step.slugs[step.index],
            run: step,
            navigator,
          })
        }
      },
      close: () => setDesktopStep(undefined),
    }
    void beginComposioBundleRun(queue, navigator).then(syncRun)
    syncRun()
  }

  const recordStart = (count: number) => {
    track("apps", { action: "google_workspace_bundle_connect", count })
    setFinishedRunAt(0)
  }

  const runConnect = () => {
    const queue = selectedApps().map((app) => app.slug)
    if (queue.length === 0 || running()) return

    if (desktop) {
      const uid = user()?.uid
      if (!uid) return
      recordStart(queue.length)
      startDesktopRun(queue, uid)
      return
    }

    // The window has to be created inside this click, or the browser treats
    // step one as an unsolicited popup.
    //
    // In the native app there is no popup to drive itself between steps: each
    // step is its own browser sheet on a different origin, whose callback page
    // cannot see this run. This window advances it when a sheet returns, and
    // only once the backend confirms that step connected.
    const native = isNativePlatform()
    const nativeOptions = native
      ? {
          closeButtonText: t(msg("Done")),
          onReturn: () => {
            void resumeNativeComposioBundleRun(
              navigator,
              props.bundle.isConnected
            ).then(syncRun)
          },
        }
      : undefined
    let popup = openComposioConnectPopup("google-workspace", nativeOptions)
    if (!popup) {
      toast.error(t(msg("Allow pop-ups to connect your Google apps.")))
      return
    }
    const navigator: ComposioLinkNavigator = {
      mintLink: async (slug, run) => {
        const { redirectUrl } = await connect.mutate({
          slug,
          bundleRun: run.startedAt,
        })
        return redirectUrl
      },
      navigate: (url) => {
        if (native && popup?.closed)
          popup = openComposioConnectPopup("google-workspace", nativeOptions)
        if (popup) popup.location.href = url
      },
      close: () => popup?.close(),
    }
    recordStart(queue.length)
    void beginComposioBundleRun(queue, navigator).then(syncRun)
    syncRun()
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
    setDesktopStep(undefined)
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
            <T>Connect Google Workspace</T>
          </DialogTitle>
          <DialogDescription class="text-pretty">
            <T>
              Pick the Google services Ditto should work with. Google asks for
              consent once per service; Ditto walks you through them in order
              and keeps each one separately disconnectable.
            </T>
          </DialogDescription>
        </DialogHeader>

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
            <div class="flex items-center justify-between gap-3">
              <p class="text-xs text-muted-foreground" aria-live="polite">
                <Show
                  when={connectable().length > 0}
                  fallback={<T>Every Google service is connected.</T>}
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

            <p class="text-xs text-muted-foreground" aria-live="polite">
              <Show
                when={running()}
                fallback={
                  <T>
                    Each service stays its own connection. Add another account,
                    rename one, or disconnect it from its app card in the
                    catalog.
                  </T>
                }
              >
                <T>
                  Finish each Google sign-in in the other window. Ditto moves to
                  the next service on its own; you can leave this open.
                </T>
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
              <Button
                type="button"
                class="min-h-11"
                disabled={running() || selectedApps().length === 0}
                onClick={runConnect}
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
            </div>
          </Show>
        </Show>
      </DialogContent>
    </Dialog>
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

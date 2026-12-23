import { FileText } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  Errored,
  Loading,
  Show,
  untrack,
  useContext,
} from "solid-js"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DrawerDialogContext,
} from "@/components/ui/dialog"
import useWhatsNew, {
  closeWhatsNew,
  selectedWhatsNewVersion,
} from "@/hooks/useWhatsNew"
import { T, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import {
  applyUpdate,
  updateApplyError,
  updateApplying,
} from "@/lib/updateService"
import {
  openWhatsNewVersion,
  selectedWhatsNewReviewState,
  type WhatsNewReviewState,
} from "./whatsNewState"
import "./WhatsNew.css"

function ReleaseNotesLoading() {
  return (
    <div class="whats-new-loading" role="status">
      <T>Loading release notes…</T>
    </div>
  )
}

function ReleaseNotesError(props: {
  onRetry: () => void
  canReload?: boolean
}) {
  return (
    <div class="whats-new-generic" role="alert">
      <p>
        <Show
          when={props.canReload && updateApplyError()}
          fallback={
            <Show
              when={props.canReload}
              fallback={<T>Release notes could not load.</T>}
            >
              <T>
                Release notes still couldn’t load. Reload Ditto to try again.
                Drafts are kept.
              </T>
            </Show>
          }
        >
          {updateApplyError()}
        </Show>
      </p>
      <Show
        when={props.canReload}
        fallback={
          <button
            type="button"
            class="notification-action is-primary"
            onClick={() => props.onRetry()}
          >
            <T>Try again</T>
          </button>
        }
      >
        <button
          type="button"
          class="notification-action is-primary"
          disabled={updateApplying()}
          aria-busy={updateApplying() ? "true" : "false"}
          onClick={() => applyUpdate()}
        >
          <span class="notification-action-label">
            <span class="is-reserved" aria-hidden="true">
              <T>Reload Ditto</T>
            </span>
            <span class="is-reserved" aria-hidden="true">
              <T>Reloading…</T>
            </span>
            <span class="is-current" aria-live="polite">
              <Show when={updateApplying()} fallback={<T>Reload Ditto</T>}>
                <T>Reloading…</T>
              </Show>
            </span>
          </span>
        </button>
      </Show>
    </div>
  )
}

function ReleaseNotesUnavailable() {
  return (
    <div class="whats-new-generic">
      <p>
        <T>Release notes for this version are not available yet.</T>
      </p>
    </div>
  )
}

type ReleaseNotesContentProps = {
  version: string
  review?: WhatsNewReviewState
  acknowledge?: (version: string) => Promise<void>
}

/** Mounted inside the local boundary so module and render failures stay here. */
function ReleaseNotesAttempt(props: ReleaseNotesContentProps) {
  // One loader per release ever shipped: over 160 KB of source that only this
  // open drawer reads.
  const versions = createMemo(async () => {
    // Preview failures take the same Suspense/ErrorBoundary path as a failed
    // version module. The retry below remounts a fresh loader in both cases.
    if (import.meta.env.VITE_SIMULATOR) {
      if (props.review === "loading") return new Promise<never>(() => {})
      if (props.review === "error" || props.review === "retry-error")
        throw new Error("Release note review failure")
    }
    return (await import("./versionsList")).VERSION_COMPONENTS_BY_VERSION
  })
  const VersionComponent = () =>
    import.meta.env.VITE_SIMULATOR && props.review === "unavailable"
      ? undefined
      : versions()[props.version]

  return (
    <Show when={versions()}>
      <Show
        when={VersionComponent()}
        keyed
        fallback={<ReleaseNotesUnavailable />}
      >
        {(Component) => (
          <>
            <Component />
            <AcknowledgeVisibleRelease
              version={props.version}
              acknowledge={props.acknowledge}
            />
          </>
        )}
      </Show>
    </Show>
  )
}

export function ReleaseNotesContent(props: ReleaseNotesContentProps) {
  const [attempt, setAttempt] = createSignal(0)
  const retry = (): void => {
    // Clear a simulator failure, then use precisely the production remount
    // path. Each version wrapper creates a fresh lazy(loader) on that mount.
    if (props.review) openWhatsNewVersion(props.version)
    setAttempt((value) => value + 1)
  }
  return (
    <Show
      when={{
        version: props.version,
        review: props.review,
        attempt: attempt(),
      }}
      keyed
    >
      {(request) => (
        <Errored
          fallback={() => (
            <ReleaseNotesError
              onRetry={retry}
              canReload={
                request.attempt > 0 || request.review === "retry-error"
              }
            />
          )}
        >
          <Loading fallback={<ReleaseNotesLoading />}>
            <ReleaseNotesAttempt
              version={request.version}
              review={request.review}
              acknowledge={props.acknowledge}
            />
          </Loading>
        </Errored>
      )}
    </Show>
  )
}

function AcknowledgeVisibleRelease(props: {
  version: string
  acknowledge?: (version: string) => Promise<void>
}) {
  const drawer = useContext(DrawerDialogContext)
  let acknowledged = false
  createEffect(
    () => ({
      active: drawer?.active(),
      selected: selectedWhatsNewVersion(),
      version: props.version,
      acknowledge: props.acknowledge,
    }),
    ({ active, selected, version, acknowledge }) => {
      // This effect is beneath the version's Suspense and only exists in its
      // successful content branch. Loading, failed and unavailable notes cannot
      // mark the installed-version announcement read or save an acknowledgement.
      if (acknowledged || !acknowledge || !active || selected !== version)
        return
      acknowledged = true
      untrack(() => {
        track("whats_new", {
          action: "view",
          context: version,
          entry: "drawer",
        })
        void acknowledge(version)
      })
    }
  )
  return null
}

/** One shared top drawer host, mounted alongside the notification host. */
export default function WhatsNew() {
  const notes = useWhatsNew()
  return (
    <Dialog
      open={!!selectedWhatsNewVersion()}
      onOpenChange={(open) => !open && !updateApplying() && closeWhatsNew()}
    >
      <DialogContent
        class="feedback-dialog whats-new-drawer"
        hideCloseButton={updateApplying()}
        aria-busy={updateApplying() ? "true" : "false"}
        onEscapeKeyDown={(event) => {
          if (updateApplying()) event.preventDefault()
        }}
        onPointerDownOutside={(event) => {
          if (updateApplying()) event.preventDefault()
        }}
      >
        <DialogHeader class="feedback-dialog-header">
          <div class="top-drawer-feedback-heading">
            <span class="top-drawer-feedback-icon" aria-hidden="true">
              <FileText size={20} />
            </span>
            <DialogTitle class="top-drawer-feedback-title">
              <T>What’s new</T>
            </DialogTitle>
          </div>
          <DialogDescription class="top-drawer-feedback-description">
            <T>
              Ditto <Var>v{selectedWhatsNewVersion()}</Var>
            </T>
          </DialogDescription>
        </DialogHeader>
        <div class="whats-new-content">
          <Show when={selectedWhatsNewVersion()} keyed>
            {(version) => (
              <ReleaseNotesContent
                version={version}
                review={selectedWhatsNewReviewState()}
                acknowledge={notes.acknowledgeVersion}
              />
            )}
          </Show>
        </div>
      </DialogContent>
    </Dialog>
  )
}

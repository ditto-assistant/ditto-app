import { Show } from "solid-js"
import { RefreshCw } from "lucide-solid"
import { archivedSpaceLabel } from "@/api/spaceArchive"
import { Button } from "@/components/ui/button"
import { activeGraphAlias, setActiveGraphAlias } from "@/hooks/activeGraphParam"
import {
  useActiveArchivedSpaceLookup,
  useRestoreSpace,
} from "@/hooks/useSpaceArchive"
import { msg, useT } from "@/i18n"

/** How long to keep landing focus in the new view after a switch. */
const SWITCH_FOCUS_WATCH_MS = 3000

/**
 * "Switch to Personal Space" unmounts itself when the memory view replaces
 * this notice, which drops a keyboard user's focus to <body> (DITTO-4178).
 * Land it on the pane heading instead. The view can remount again once its
 * queries settle, so watch for a few frames and refocus only while focus has
 * fallen to <body>; any key or pointer press from the user ends the watch.
 */
export function focusSwitchedSpaceView(): void {
  const started = performance.now()
  let stopped = false
  const stop = () => {
    stopped = true
    window.removeEventListener("keydown", stop, true)
    window.removeEventListener("pointerdown", stop, true)
  }
  window.addEventListener("keydown", stop, true)
  window.addEventListener("pointerdown", stop, true)
  const tick = () => {
    if (stopped) return
    const active = document.activeElement
    if (
      (!active || active === document.body) &&
      !document.querySelector("[data-testid=files-unavailable-space]")
    ) {
      document
        .getElementById("storage-file-heading")
        ?.focus({ preventScroll: true })
    }
    if (performance.now() - started < SWITCH_FOCUS_WATCH_MS) {
      requestAnimationFrame(tick)
    } else {
      stop()
    }
  }
  requestAnimationFrame(tick)
}

/**
 * Shown in the Files memory views (list and map) when `?graph=` names a Space
 * the viewer can't open: a stale or shared link, a removed Space, or one they
 * lost access to. Without it the pane drew an empty "Memory" map under the
 * raw alias, as if the Space existed. Archived Spaces say so and offer
 * Restore to managers, as the chat composer's MissingSpaceNotice does; every
 * branch offers the way back to Personal Space.
 */
export default function UnavailableSpaceState() {
  const t = useT()
  const lookup = useActiveArchivedSpaceLookup()
  const restore = useRestoreSpace()

  const switchToPersonal = () => {
    setActiveGraphAlias("main")
    focusSwitchedSpaceView()
  }

  return (
    <div
      class="directory-state unavailable-space-state"
      data-testid="files-unavailable-space"
    >
      <Show
        when={!lookup.checking()}
        fallback={<p role="status">{t(msg("Checking workspace…"))}</p>}
      >
        <div class="grid justify-items-center gap-3">
          <Show
            when={lookup.space()}
            fallback={
              <div role="status" class="grid gap-1">
                <h3 class="text-base font-semibold text-foreground">
                  {t(msg("Unavailable Space"))}
                </h3>
                <p>
                  {lookup.failed()
                    ? t(
                        msg(
                          "Couldn't check whether this Space is archived. Try again, or choose another space above."
                        )
                      )
                    : t(
                        msg(
                          "It may have been removed, or you no longer have access to it."
                        )
                      )}
                </p>
              </div>
            }
          >
            {(space) => (
              <div role="status" class="grid gap-1">
                <h3 class="text-base font-semibold text-foreground">
                  {t(msg("{{label}} is archived"), {
                    label: archivedSpaceLabel(space()),
                  })}
                </h3>
                <p>
                  {space().canRestore
                    ? t(
                        msg(
                          "Everything in it is kept, read-only. Restore it to work in it again, or choose another space above."
                        )
                      )
                    : t(
                        msg(
                          "Everything in it is kept, read-only. Its owner or an organization admin can restore it. Choose another space above."
                        )
                      )}
                </p>
              </div>
            )}
          </Show>
          <div class="flex flex-wrap justify-center gap-2">
            <Show when={lookup.failed()}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => lookup.retry()}
              >
                <RefreshCw class="h-4 w-4" aria-hidden="true" />
                {t(msg("Try again"))}
              </Button>
            </Show>
            <Show when={lookup.space()?.canRestore && lookup.space()}>
              {(space) => (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={restore.isPending}
                  onClick={() =>
                    void restore
                      .mutate({
                        appID: space().appID,
                        label: archivedSpaceLabel(space()),
                        alias: activeGraphAlias(),
                      })
                      .catch(() => undefined)
                  }
                >
                  <RefreshCw class="h-4 w-4" aria-hidden="true" />
                  {t(msg("Restore Space"))}
                </Button>
              )}
            </Show>
            <Button type="button" size="sm" onClick={switchToPersonal}>
              {t(msg("Switch to Personal Space"))}
            </Button>
          </div>
        </div>
      </Show>
    </div>
  )
}

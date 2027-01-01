import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import { msg, useT } from "@/i18n"

/** Only a sovereign space is its owner's own and still takes no chat or writes. */
export const isOwnSovereignSpace = (
  graph: Pick<ActiveGraphState, "ready" | "owned" | "canChat" | "canWrite">
): boolean =>
  graph.ready &&
  graph.owned === true &&
  graph.canChat === false &&
  !graph.canWrite

/** Takes the composer's place when a sovereign space is picked like any other. */
export default function SovereignSpaceNotice() {
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  return (
    <div class="flex w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-border px-3 py-3 text-sm text-muted-foreground">
      <p>
        {t(
          msg(
            "Chat can't use a sovereign space. Its memories are in Settings, under Privacy & security."
          )
        )}
      </p>
      <button
        type="button"
        class="min-h-11 rounded-md px-2 font-medium text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => surfaces.openSettings("security")}
      >
        {t(msg("Open settings"))}
      </button>
    </div>
  )
}

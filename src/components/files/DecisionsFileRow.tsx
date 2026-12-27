import { Scale } from "lucide-solid"
import { Show } from "solid-js"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"

/**
 * Opens a space's decisions from its Memories folder. Personal memories have
 * no row: decisions are for the people who share a space.
 */
export default function DecisionsFileRow() {
  const t = useT()
  const kgId = useActiveGraphKgID()
  const surfaces = useSurfaceCoordinator()
  return (
    <Show when={kgId()}>
      <div class="memory-file-list">
        <article class="memory-file-row">
          <button
            type="button"
            class="memory-file-open"
            onClick={() => {
              surfaces.openMemories("decisions")
              track("memories", { action: "open_decisions" })
            }}
          >
            <span class="memory-file-thumbnail" aria-hidden="true">
              <Scale size={28} stroke-width={1.5} />
            </span>
            <span class="memory-file-copy">
              <strong>{t(msg("Decisions"))}</strong>
              <small>
                {t(
                  msg("What this space decided, and why it must stay that way")
                )}
              </small>
            </span>
          </button>
        </article>
      </div>
    </Show>
  )
}

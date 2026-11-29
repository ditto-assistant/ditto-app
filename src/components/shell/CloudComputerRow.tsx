import { createUniqueId } from "solid-js"
import { Monitor } from "lucide-solid"
import { browserOpen, requestBrowser } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"

/**
 * The person's cloud computer, from chat details. It is the same live
 * browser and desktop Ditto drives during a tool call; here it opens on
 * request instead of only when a tool runs.
 */
export default function CloudComputerRow(props: { onOpen?: () => void }) {
  const t = useT()
  const titleId = createUniqueId()
  const hintId = createUniqueId()
  return (
    <section
      class="cloud-computer-row"
      aria-labelledby={titleId}
      data-testid="cloud-computer-row"
    >
      <span class="cloud-computer-row__icon" aria-hidden="true">
        <Monitor size={18} />
      </span>
      <span class="cloud-computer-row__copy">
        <strong id={titleId}>{t(msg("Cloud computer"))}</strong>
        <small id={hintId}>
          {browserOpen()
            ? t(msg("Open in a window"))
            : t(msg("Watch Ditto work, or take control"))}
        </small>
      </span>
      <button
        type="button"
        class="cloud-computer-row__action"
        aria-describedby={hintId}
        onClick={() => {
          requestBrowser()
          props.onOpen?.()
        }}
      >
        {browserOpen() ? t(msg("Show")) : t(msg("Open"))}
      </button>
    </section>
  )
}

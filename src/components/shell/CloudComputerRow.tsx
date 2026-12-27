import { createUniqueId, Show } from "solid-js"
import { Monitor } from "lucide-solid"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import { CloudComputerPrice } from "@/components/computers/CloudComputerPrice"
import { ComputerPickerSection } from "@/components/computers/ComputerPickerSection"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useFeature } from "@/hooks/useFeatures"
import { browserOpen, requestBrowser } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"

/**
 * The person's cloud computer, from chat details. It is the same live
 * browser and desktop Ditto drives during a tool call; here it opens on
 * request instead of only when a tool runs.
 *
 * When `local_computers` is enabled, renders the unified computer picker
 * (cloud computer + enrolled Macs) in place of the single cloud row.
 * When OFF, the existing cloud-computer row is completely unchanged.
 */
export default function CloudComputerRow(props: { onOpen?: () => void }) {
  const localComputersEnabled = useFeature(FLAG_LOCAL_COMPUTERS)
  const kgId = useActiveGraphKgID()
  const t = useT()
  const titleId = createUniqueId()
  const hintId = createUniqueId()

  return (
    <Show
      when={localComputersEnabled()}
      fallback={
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
            <CloudComputerPrice kgId={kgId()} />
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
            <span class="sr-only">
              {browserOpen() ? t(msg("Show")) : t(msg("Open"))}
            </span>
          </button>
        </section>
      }
    >
      <ComputerPickerSection onOpen={props.onOpen} />
    </Show>
  )
}

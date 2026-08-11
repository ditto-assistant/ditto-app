import { createSignal, Show } from "solid-js"
import { DITTO_CATALOG_ID } from "@/a2ui"
import { genUIToA2UI } from "@/a2ui/bridge/genUIBridge"
import { A2UISurface } from "@/a2ui/render/A2UIRenderer"
import { createSurface } from "@/a2ui/runtime/surface"
import { useComposeContext } from "@/contexts/ComposeContext"
import { toast } from "sonner-solid"
import {
  applySetting,
  findSetting,
  readSetting,
} from "@/a2ui/settings/registry"
import { useGenUIFileHost } from "./useGenUIFileHost"
import { useSettingsHost } from "./useSettingsHost"
import type { GenUICardValue } from "./genUIProtocol"

// `genUIProtocol` owns the wire contract with backend#2125, including
// re-materializing the card from its A2UI envelope so the flat fields cannot
// disagree with what was actually signed off. Re-exported here so the card
// adapter and this component agree by construction.
export { GenUICardTransportSchema as GenUICardSchema } from "./genUIProtocol"

/**
 * Renders a backend `gen_ui` card (backend#2125) inside a conversation.
 *
 * The backend validates the card and keeps its A2UI envelope narrow — the
 * nested model supplies data only. `genUIToA2UI` expands that validated data
 * into the full Basecoat (luma) vocabulary deterministically, on the client,
 * so the security boundary is unchanged while the card renders as real
 * product UI rather than a text blob.
 *
 * Actions reuse the backend's own `respond` contract: the action's `response`
 * string is sent as the user's next message, exactly as the tool intends.
 */

export interface GenUIA2UICardProps {
  card: GenUICardValue
  /** Tool call id, used to keep one surface per card across re-renders. */
  idempotencyKey?: string
}

export default function GenUIA2UICard(props: GenUIA2UICardProps) {
  const compose = useComposeContext()
  const files = useGenUIFileHost()
  const settings = useSettingsHost()
  const [sent, setSent] = createSignal<string | null>(null)

  const surface = createSurface({
    onEvent: async (event) => {
      // A `settingControl` used to render a working-looking control that
      // changed nothing: the bridge emitted `settingChange` and no one
      // listened. Apply it through the registry, which validates the key AND
      // the value against the options a user could have picked themselves.
      if (event.name === "settingChange") {
        const key = String(event.context?.key ?? "")
        const value = String(event.context?.value ?? "")
        if (!applySetting(settings, key, value)) {
          toast.error("That setting could not be changed.")
        }
        return
      }

      if (event.name !== "respond") return
      const response = String(event.context?.response ?? "")
      if (!response || sent()) return

      // The card's action IS the user's reply — set it and submit through the
      // normal composer path so streaming, history, and queueing all behave
      // exactly as a typed message would.
      setSent(response)
      compose.setMessage(response)
      const receipt = await compose.handleSubmit()
      // Only "started"/"queued"/"completed" actually put the reply in flight.
      // Anything else means nothing was sent, so re-enable the card instead of
      // leaving it looking permanently answered.
      const inFlight =
        receipt.status === "started" ||
        receipt.status === "queued" ||
        receipt.status === "completed"
      if (!inFlight) setSent(null)
    },
  })

  const bridged = genUIToA2UI(props.card)
  // Components arrive as one batch here, but stream mode keeps the tree quiet
  // while it is assembled — and `finalize()` restores hard errors for any
  // reference that genuinely never resolves.
  surface.beginStream()
  surface.apply({
    version: "v0.9",
    createSurface: {
      surfaceId: props.card.uiId,
      catalogId: DITTO_CATALOG_ID,
    },
  })
  for (const [key, value] of Object.entries(bridged.data)) {
    surface.apply({
      version: "v0.9",
      updateDataModel: {
        surfaceId: props.card.uiId,
        path: `/${key}`,
        value,
      },
    })
  }
  // A setting control must show what the setting IS, not what the sender
  // thought it was. `current` on the wire is the sender's snapshot and can be
  // stale or simply wrong, so the real value is read from the registry and
  // overwrites it before first paint.
  const control = props.card.settingControl
  if (control && findSetting(control.key)) {
    surface.apply({
      version: "v0.9",
      updateDataModel: {
        surfaceId: props.card.uiId,
        path: `/setting/${control.key}`,
        value: readSetting(settings, control.key),
      },
    })
  }
  surface.apply({
    version: "v0.9",
    updateComponents: {
      surfaceId: props.card.uiId,
      components: bridged.components,
    },
  })
  surface.finalize()

  return (
    <>
      {/* `conversation` gives it V2's light chat-card material in both shell
          themes, matching every other rich object in the transcript. */}
      <A2UISurface
        surface={surface}
        files={files}
        conversation
        placement={props.card.placement}
        presentation={props.card.presentation}
        class="dt-pad-md"
      />
      <Show when={sent()}>
        <p class="px-4 pb-3 text-xs text-muted-foreground">Sent “{sent()}”</p>
      </Show>
    </>
  )
}

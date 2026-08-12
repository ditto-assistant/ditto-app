import { createSignal, Show } from "solid-js"
import { DITTO_CATALOG_ID } from "@/a2ui"
import { genUIToA2UI } from "@/a2ui/bridge/genUIBridge"
import { A2UISurface } from "@/a2ui/render/A2UIRenderer"
import { createSurface } from "@/a2ui/runtime/surface"
import { useComposeContext } from "@/contexts/ComposeContext"
import { toast } from "sonner-solid"
import {
  applySettingReversibly,
  findSetting,
  optionLabel,
  readSetting,
  type SettingChange,
  undoSettingChange,
} from "@/a2ui/settings/registry"
import { findAction, runAction } from "@/a2ui/actions/registry"
import { useGenUIFileHost } from "./useGenUIFileHost"
import { useActionHost } from "./useActionHost"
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
  const actionHost = useActionHost()
  // A destructive action waits here until the user says yes. Confidence is
  // not consent, so the card asks before it throws work away.
  const [pending, setPending] = createSignal<{
    key: string
    args: Record<string, string>
    label: string
  } | null>(null)
  const [sent, setSent] = createSignal<string | null>(null)
  // The last change this card made, so it can be taken back. A card that
  // silently rewrites your interface is the fastest way to make generated UI
  // feel unsafe.
  const [lastChange, setLastChange] = createSignal<SettingChange | null>(null)
  // Cards can be long, and a transcript is a place you scroll past things.
  // Collapsing is per-card and never the default for a card that is asking:
  // hiding an unanswered request behind a chevron is how approvals get missed.
  const [collapsed, setCollapsed] = createSignal(false)
  const isAsking = () =>
    props.card.placement === "attention" || props.card.actions.length > 0

  const surface = createSurface({
    onEvent: async (event) => {
      // A `settingControl` used to render a working-looking control that
      // changed nothing: the bridge emitted `settingChange` and no one
      // listened. Apply it through the registry, which validates the key AND
      // the value against the options a user could have picked themselves.
      if (event.name === "settingChange") {
        const key = String(event.context?.key ?? "")
        const value = String(event.context?.value ?? "")
        const change = applySettingReversibly(settings, key, value)
        if (change) {
          setLastChange(change)
        } else if (readSetting(settings, key) !== value) {
          // Only an error if the value genuinely did not take; re-selecting
          // the current value is a no-op, not a failure.
          toast.error("That setting could not be changed.")
        }
        return
      }

      if (event.name === "invoke") {
        const key = String(event.context?.invoke ?? "")
        const args = (event.context?.args ?? {}) as Record<string, string>
        const outcome = await runAction(actionHost, key, args)
        if (outcome.status === "needs-confirmation") {
          setPending({ key, args, label: outcome.action.label })
        } else if (outcome.status === "unknown-action") {
          // The action registry is the whole blast radius; anything else is
          // refused rather than guessed at.
          toast.error("Ditto can't do that from here.")
        } else if (outcome.status === "missing-args") {
          toast.error("That action was missing something it needed.")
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
      <div class="flex items-center gap-2 px-4 pt-3">
        <button
          type="button"
          class="flex min-h-11 flex-1 items-center gap-2 rounded-md text-left text-xs font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={!collapsed()}
          aria-label={
            collapsed()
              ? `Expand ${props.card.title}`
              : `Collapse ${props.card.title}`
          }
          onClick={() => setCollapsed((v) => !v)}
        >
          <span aria-hidden="true">{collapsed() ? "▸" : "▾"}</span>
          {/* The card renders its own title, so repeating it here while
              expanded showed it twice. Collapsed, this IS the only title. */}
          <span class="truncate">
            {collapsed() ? props.card.title : "Collapse"}
          </span>
        </button>
        {/* A collapsed card that still wants something says so, rather than
            looking like a tidied-away receipt. */}
        <Show when={collapsed() && isAsking()}>
          <span class="shrink-0 text-xs font-medium text-foreground">
            Needs you
          </span>
        </Show>
      </div>
      {/* `conversation` gives it V2's light chat-card material in both shell
          themes, matching every other rich object in the transcript. */}
      <Show when={!collapsed()}>
        <A2UISurface
          surface={surface}
          files={files}
          conversation
          placement={props.card.placement}
          presentation={props.card.presentation}
          class="dt-pad-md"
        />
      </Show>
      <Show when={pending()}>
        {(request) => (
          <div class="flex flex-wrap items-center gap-2 px-4 pb-3 text-xs">
            <span class="text-muted-foreground">
              {findAction(request().key)?.label ?? request().label} can't be
              undone. Continue?
            </span>
            <button
              type="button"
              class="min-h-11 rounded-md px-2 font-medium text-destructive underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={async () => {
                const request_ = pending()
                if (!request_) return
                setPending(null)
                await runAction(actionHost, request_.key, request_.args, {
                  confirmed: true,
                })
              }}
            >
              Yes, {request().label.toLowerCase()}
            </button>
            <button
              type="button"
              class="min-h-11 rounded-md px-2 font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setPending(null)}
            >
              Cancel
            </button>
          </div>
        )}
      </Show>
      <Show when={lastChange()}>
        {(change) => (
          <p class="flex flex-wrap items-center gap-2 px-4 pb-3 text-xs text-muted-foreground">
            <span>
              {findSetting(change().key)?.label} changed from{" "}
              <strong class="font-medium text-foreground">
                {optionLabel(change().key, change().from)}
              </strong>{" "}
              to{" "}
              <strong class="font-medium text-foreground">
                {optionLabel(change().key, change().to)}
              </strong>
            </span>
            <button
              type="button"
              class="min-h-11 rounded-md px-2 font-medium text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                const current = change()
                if (undoSettingChange(settings, current)) {
                  setLastChange(null)
                  // Put the control back where it was, so the card and the app
                  // never disagree about what is selected.
                  surface.setData(`/setting/${current.key}`, current.from)
                } else {
                  toast.error("That change could not be undone.")
                }
              }}
            >
              Undo
            </button>
          </p>
        )}
      </Show>
      <Show when={sent()}>
        <p class="px-4 pb-3 text-xs text-muted-foreground">Sent “{sent()}”</p>
      </Show>
    </>
  )
}

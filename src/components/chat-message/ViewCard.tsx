import { type Component, createMemo } from "solid-js"
import { A2UISurface, createSurface, DITTO_CATALOG_ID } from "@/a2ui"
import {
  VIEW_FILL_COMPOSER,
  VIEW_SURFACE_CLASS,
  viewToA2UI,
} from "@/a2ui/bridge/viewBridge"
import { useComposeContext } from "@/contexts/ComposeContext"
import { track } from "@/lib/analytics"
import type { ViewValue } from "./viewProtocol"

/**
 * A view the chat model laid out (`show_<kind>`), drawn through the A2UI
 * catalog. The bridge decides the component tree; this component only hosts
 * the surface and supplies the one local function a view can call.
 *
 * A follow-up button fills the composer and focuses it. It never sends: the
 * person reads the words and decides, so a card cannot act on their behalf.
 */
export const ViewCard: Component<{ view: ViewValue }> = (props) => {
  const compose = useComposeContext()

  const surface = createMemo(() => {
    const { components, data } = viewToA2UI(props.view)
    const s = createSurface({
      functions: {
        [VIEW_FILL_COMPOSER]: (args) => {
          const text = typeof args.text === "string" ? args.text : ""
          if (!text) return
          track("view_next", { context: props.view.type })
          compose.setMessage(text)
          compose.focusMainInput()
        },
      },
    })
    s.apply({
      version: "v0.9",
      createSurface: { surfaceId: "view", catalogId: DITTO_CATALOG_ID },
    })
    for (const [key, value] of Object.entries(data)) {
      s.apply({
        version: "v0.9",
        updateDataModel: { surfaceId: "view", path: `/${key}`, value },
      })
    }
    s.apply({
      version: "v0.9",
      updateComponents: { surfaceId: "view", components },
    })
    return s
  })

  return (
    <div data-testid="view-card" data-view-type={props.view.type}>
      <A2UISurface
        surface={surface()}
        conversation
        inShell
        class={VIEW_SURFACE_CLASS}
      />
    </div>
  )
}

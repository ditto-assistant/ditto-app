import { lazy, Loading, Show } from "solid-js"
import { hasLocalChannelBridge } from "@/lib/localChannelBridge"
import type * as Local from "./local-chats"

const Rows = lazy(() =>
  import("./local-chats").then((module) => ({ default: module.LocalChatRows }))
)
const Row = lazy(() =>
  import("./local-chats").then((module) => ({ default: module.LocalChatRow }))
)
const Surface = lazy(() =>
  import("./local-chats").then((module) => ({
    default: module.LocalChatSurface,
  }))
)

// Web navigation imports only this guard and native state, never native UI hooks.
// Each first-load boundary stays inside the native feature instead of suspending
// the shared shell or replacing the user's composer.
export function LocalChatRows(
  props: Parameters<typeof Local.LocalChatRows>[0]
) {
  return (
    <Show when={hasLocalChannelBridge()}>
      <Loading>
        <Rows {...props} />
      </Loading>
    </Show>
  )
}
export function LocalChatRow(props: Parameters<typeof Local.LocalChatRow>[0]) {
  return (
    <Show when={hasLocalChannelBridge()}>
      <Loading>
        <Row {...props} />
      </Loading>
    </Show>
  )
}
export function LocalChatSurface(
  props: Parameters<typeof Local.LocalChatSurface>[0]
) {
  return (
    <Show when={hasLocalChannelBridge()}>
      <Loading>
        <Surface {...props} />
      </Loading>
    </Show>
  )
}

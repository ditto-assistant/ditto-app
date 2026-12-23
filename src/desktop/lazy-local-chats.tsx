import { lazy, Loading, Show } from "solid-js"
import type * as Local from "./local-chats"

let localChatsModulePromise: Promise<typeof import("./local-chats")> | null =
  null

function loadLocalChats(): Promise<typeof import("./local-chats")> {
  if (!localChatsModulePromise) {
    localChatsModulePromise = import("./local-chats").catch((error) => {
      localChatsModulePromise = null
      throw error
    })
  }
  return localChatsModulePromise
}

const Rows = lazy(() =>
  loadLocalChats().then((module) => ({ default: module.LocalChatRows }))
)
const Row = lazy(() =>
  loadLocalChats().then((module) => ({ default: module.LocalChatRow }))
)
const Surface = lazy(() =>
  loadLocalChats().then((module) => ({
    default: module.LocalChatSurface,
  }))
)

export function preloadLocalChats(): Promise<void> {
  if (typeof window === "undefined" || !window.dittoDesktop?.channels) {
    return Promise.resolve()
  }
  return Promise.all([Rows.preload(), Row.preload(), Surface.preload()]).then(
    () => undefined,
    () => undefined
  )
}

// Web navigation imports only this guard and native state, never native UI hooks.
// Each first-load boundary stays inside the native feature instead of suspending
// the shared shell or replacing the user's composer.
export function LocalChatRows(
  props: Parameters<typeof Local.LocalChatRows>[0]
) {
  return (
    <Show when={window.dittoDesktop?.channels}>
      <Loading>
        <Rows {...props} />
      </Loading>
    </Show>
  )
}
export function LocalChatRow(props: Parameters<typeof Local.LocalChatRow>[0]) {
  return (
    <Show when={window.dittoDesktop?.channels}>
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
    <Show when={window.dittoDesktop?.channels}>
      <Loading>
        <Surface {...props} />
      </Loading>
    </Show>
  )
}

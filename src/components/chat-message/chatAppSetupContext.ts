import { type Component, createContext, useContext } from "solid-js"

/**
 * A chat app's state while it is offered in the setup chat (DITTO-2778).
 * `paid_plan`: the account's plan does not include chat connections.
 */
export type ChatAppSetupStatus =
  | "available"
  | "connected"
  | "connecting"
  | "needs_attention"
  | "paid_plan"
  /** Listed, not connectable yet. */
  | "coming_soon"

/**
 * What a connections card needs during conversational onboarding, where a
 * chat app connects inside the card itself: never a dialog, never Settings.
 * Provided by ChatAppSetupProvider, which is loaded only for onboarding so
 * the connect forms stay out of the chat bundle. Null everywhere else.
 */
export interface ChatAppSetup {
  /** The app's live state; undefined while the apps are still loading. */
  status: (slug: string) => ChatAppSetupStatus | undefined
  /** The app whose connect form is open in the card, if any. */
  open: () => string | null
  /** Opens one app's form, or closes it when it is already open. */
  toggle: (slug: string) => void
  /** That form, drawn inside the card under its tiles. */
  Panel: Component<{ slug: string; name: string; id: string }>
}

export const ChatAppSetupContext = createContext<ChatAppSetup | null>(null)

/** The id of the tile that opens an app's panel, so closing it can refocus. */
export const setupTileId = (panelId: string) => `${panelId}-tile`

export const useChatAppSetup = (): ChatAppSetup | null =>
  useContext(ChatAppSetupContext)

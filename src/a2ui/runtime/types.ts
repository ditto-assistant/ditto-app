/**
 * TypeScript surface for the Ditto A2UI v0.9 catalog.
 *
 * These types mirror `src/a2ui/catalog/ditto.catalog.json`. The JSON catalog is
 * the contract handed to the agent; this file is the contract the renderer
 * compiles against. Keep them in sync — `catalog.test.ts` asserts that every
 * component in the JSON has a renderer and vice versa.
 */

/** A value that is either a literal or a binding to the data model. */
export type Dynamic<T> = T | { path: string }

export type Binding = { path: string }

export type Gap = "none" | "xs" | "sm" | "md" | "lg" | "xl"

export type IconName =
  | "audio"
  | "back"
  | "bell"
  | "bolt"
  | "bookmark"
  | "bot"
  | "calendar"
  | "camera"
  | "chat"
  | "check"
  | "clock"
  | "close"
  | "copy"
  | "ditto"
  | "doc"
  | "doc-plus"
  | "down"
  | "edit"
  | "eye"
  | "flag"
  | "flask"
  | "folder"
  | "forward"
  | "graph"
  | "grid"
  | "hash"
  | "home"
  | "image"
  | "info"
  | "link"
  | "lock"
  | "mic"
  | "minus"
  | "more"
  | "paperclip"
  | "pause"
  | "people"
  | "phone"
  | "pin"
  | "play"
  | "plug"
  | "plus"
  | "reset"
  | "search"
  | "send"
  | "share"
  | "sidebar"
  | "sliders"
  | "stop"
  | "tag"
  | "thumb-down"
  | "thumb-up"
  | "trash"
  | "up"
  | "user"
  | "video"
  | "volume"

export type StatusValue =
  | "idle"
  | "working"
  | "waiting"
  | "needs-approval"
  | "done"
  | "failed"

/** A2UI action: either dispatch an event to the agent, or call a local function. */
export type A2UIAction =
  | { event: { name: string; context?: Record<string, unknown> } }
  | { functionCall: { call: string; args?: Record<string, unknown> } }

export interface Check {
  call: string
  args?: Record<string, unknown>
  message: string
}

/** Properties every catalog component may carry. */
export interface ComponentCommon {
  id: string
  component: string
  weight?: number
  visible?: Dynamic<boolean>
  testId?: string
}

/** A component node as emitted by the agent (flat; children are id references). */
export interface A2UIComponent extends ComponentCommon {
  [key: string]: unknown
}

/** Server-to-client message envelope (A2UI v0.9). */
export type A2UIMessage =
  | {
      version: string
      createSurface: {
        surfaceId: string
        catalogId: string
        theme?: Record<string, unknown>
        sendDataModel?: boolean
      }
    }
  | {
      version: string
      updateComponents: { surfaceId: string; components: A2UIComponent[] }
    }
  | {
      version: string
      updateDataModel: { surfaceId: string; path: string; value: unknown }
    }

/** Client-to-server event emitted when the user acts. */
export interface A2UIClientEvent {
  surfaceId: string
  name: string
  context?: Record<string, unknown>
  /** The surface's data model, when the surface was created with sendDataModel. */
  dataModel?: unknown
}

/** Local functions the client can execute without a server round-trip. */
export type LocalFunctions = Record<
  string,
  (args: Record<string, unknown>) => void
>

/** A time-coded transcript cue for `MediaPlayer`. */
export interface TranscriptCue {
  timeMs: number
  text: string
}

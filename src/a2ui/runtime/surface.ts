/**
 * A2UI surface runtime: holds the component tree + data model for one surface,
 * applies server messages, and dispatches user actions.
 *
 * Deliberately framework-light — it owns state and semantics, the renderer owns
 * markup. Solid's `createStore` gives fine-grained updates so a data-model
 * change repaints only the bound nodes.
 */

import { createStore, flush, runWithOwner } from "solid-js"
import { getAtPointer, resolve, setAtPointer } from "./dataModel"
import type {
  A2UIAction,
  A2UIClientEvent,
  A2UIComponent,
  A2UIMessage,
  Check,
  LocalFunctions,
} from "./types"

export interface SurfaceState {
  surfaceId: string
  catalogId: string
  /** Flat component map keyed by id; children are id references. */
  components: Record<string, A2UIComponent>
  rootId: string | null
  data: unknown
  sendDataModel: boolean
  /**
   * True while components are still arriving. A2UI streams `updateComponents`
   * in chunks, and a parent routinely arrives before its children — so during
   * a stream an unresolved child id means "not here yet", not "broken". The
   * renderer shows a placeholder while this is true and a hard error once
   * `finalize()` has been called. Opt-in: surfaces built in one shot never set
   * it, so their missing references still fail loudly.
   */
  streaming: boolean
}

export interface SurfaceOptions {
  /** Called when a component dispatches a server event. */
  onEvent?: (event: A2UIClientEvent) => void
  /** Local functions callable via `functionCall`. Merged over the defaults. */
  functions?: LocalFunctions
  /** Return true if the host handled a validated HTTP(S) URL. */
  openURL?: (url: URL) => boolean
}

export function createSurface(options: SurfaceOptions = {}) {
  const [state, setState] = createStore<SurfaceState>({
    surfaceId: "",
    catalogId: "",
    components: {},
    rootId: null,
    data: {},
    sendDataModel: false,
    streaming: false,
  })

  /**
   * Local functions run entirely on the client — no server round-trip, so a
   * disclosure opening or a choice highlighting is instant. They can only
   * touch this surface's own data model; there is no escape hatch to app state.
   */
  const stateFunctions: LocalFunctions = {
    setData: (args) => {
      const path = typeof args.path === "string" ? args.path : ""
      if (path) setData(path, args.value)
    },
    toggleData: (args) => {
      const path = typeof args.path === "string" ? args.path : ""
      if (!path) return
      setState((draft) => {
        draft.data = setAtPointer(
          draft.data,
          path,
          !getAtPointer(draft.data, path, "")
        )
      })
    },
    copyText: (args) => {
      const text = typeof args.text === "string" ? args.text : ""
      if (text) void navigator.clipboard?.writeText(text)
    },
  }

  const functions: LocalFunctions = {
    openUrl: (args) => {
      const url = typeof args.url === "string" ? args.url : ""
      if (!url) return
      // Only http(s) — never let agent output reach javascript:/data: URLs.
      let parsed: URL
      try {
        parsed = new URL(url, window.location.origin)
      } catch {
        return
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return
      if (options.openURL?.(parsed)) return
      window.open(parsed.href, "_blank", "noopener,noreferrer")
    },
    ...stateFunctions,
    ...options.functions,
  }

  /** Apply one server message. */
  function apply(message: A2UIMessage) {
    // Hosts can seed a private surface while constructing its component.
    // Keep those imperative writes outside the render owner.
    runWithOwner(null, () => applyMessage(message))
  }

  function applyMessage(message: A2UIMessage) {
    if ("createSurface" in message) {
      const { surfaceId, catalogId, sendDataModel } = message.createSurface
      setState((draft) => ({
        surfaceId,
        catalogId,
        sendDataModel: Boolean(sendDataModel),
        components: {},
        rootId: null,
        data: {},
        // A newly created surface keeps whatever stream mode the host set.
        streaming: draft.streaming,
      }))
      return
    }

    if ("updateComponents" in message) {
      const { components } = message.updateComponents
      setState((draft) => {
        for (const component of components) {
          if (!component?.id) continue
          draft.components[component.id] = component
          // Convention: the component with id "root" anchors the tree; else
          // fall back to the first component we ever see.
          if (component.id === "root") draft.rootId = "root"
        }
        if (!draft.rootId && components.length > 0) {
          draft.rootId = components[0].id
        }
      })
      return
    }

    if ("updateDataModel" in message) {
      const { path, value } = message.updateDataModel
      setData(path, value)
    }
  }

  /**
   * Enter streaming mode: unresolved child references render as placeholders
   * instead of errors until `finalize()` closes the stream.
   */
  function beginStream() {
    setState((draft) => {
      draft.streaming = true
    })
  }

  /** Close the stream — from here on, a missing reference is a real error. */
  function finalize() {
    setState((draft) => {
      draft.streaming = false
    })
  }

  /** Write a value into the local data model (two-way bindings). */
  function setData(path: string, value: unknown) {
    setState((draft) => {
      draft.data = setAtPointer(draft.data, path, value)
    })
  }

  function getData(path: string, scope = ""): unknown {
    return getAtPointer(state.data, path, scope)
  }

  /** Run an action: dispatch to the agent, or execute a local function. */
  function dispatch(action: A2UIAction | undefined, scope = "") {
    if (!action) return
    // Controls write their binding immediately before dispatching an action.
    // Resolve action arguments and sendDataModel from that same selection.
    flush()

    if ("functionCall" in action) {
      const { call, args } = action.functionCall
      const fn = functions[call]
      if (!fn) {
        console.warn(`[a2ui] unknown local function: ${call}`)
        return
      }
      // Resolve any bindings/templates in the args before calling.
      const resolved: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(args ?? {})) {
        resolved[key] = resolve(value as never, state.data, scope)
      }
      fn(resolved)
      return
    }

    if ("event" in action) {
      const { name, context } = action.event
      const resolvedContext: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(context ?? {})) {
        resolvedContext[key] = resolve(value as never, state.data, scope)
      }
      options.onEvent?.({
        surfaceId: state.surfaceId,
        name,
        context: resolvedContext,
        ...(state.sendDataModel ? { dataModel: state.data } : {}),
      })
    }
  }

  return {
    state,
    apply,
    setData,
    getData,
    dispatch,
    functions,
    beginStream,
    finalize,
  }
}

export type Surface = ReturnType<typeof createSurface>

/* --- Validation -------------------------------------------------------- */

type Validator = (value: unknown, args: Record<string, unknown>) => boolean

const validators: Record<string, Validator> = {
  required: (value) =>
    value !== undefined &&
    value !== null &&
    String(value).trim().length > 0 &&
    value !== false,
  email: (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value ?? "")),
  length: (value, args) => {
    const text = String(value ?? "")
    const min = typeof args.min === "number" ? args.min : 0
    const max = typeof args.max === "number" ? args.max : Infinity
    return text.length >= min && text.length <= max
  },
  regex: (value, args) => {
    const pattern = typeof args.pattern === "string" ? args.pattern : ""
    if (!pattern) return true
    try {
      return new RegExp(pattern).test(String(value ?? ""))
    } catch {
      // A malformed pattern from an agent must not block the user.
      return true
    }
  },
  numeric: (value) => Number.isFinite(Number(value)),
}

/**
 * Run a component's checks. Returns the first failing message, or undefined.
 * Checks only run once the field is dirty so a pristine form isn't pre-shouted at.
 */
export function runChecks(
  checks: Check[] | undefined,
  data: unknown,
  scope = ""
): string | undefined {
  if (!checks?.length) return undefined
  for (const check of checks) {
    const validator = validators[check.call]
    if (!validator) continue
    const args: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(check.args ?? {})) {
      args[key] = resolve(value as never, data, scope)
    }
    if (!validator(args.value, args)) return check.message
  }
  return undefined
}

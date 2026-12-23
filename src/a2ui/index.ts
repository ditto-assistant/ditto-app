/**
 * Ditto A2UI — a generative-UI suite for Google's A2UI v0.9 protocol.
 *
 *   catalog/ditto.catalog.json  the contract handed to the agent
 *   runtime/                    bindings, actions, surface state
 *   render/                     Basecoat (luma) renderer for the catalog
 *
 * Usage:
 *   const surface = createSurface({ onEvent: (e) => transport.send(e) })
 *   surface.apply(messageFromAgent)
 *   <A2UISurface surface={surface} />
 */

export { default as dittoCatalog } from "./catalog/ditto.catalog.json"
export {
  createSurface,
  runChecks,
  type Surface,
  type SurfaceOptions,
  type SurfaceState,
} from "./runtime/surface"
export {
  getAtPointer,
  interpolate,
  isBinding,
  resolve,
  resolveBoolean,
  resolveNumber,
  resolveString,
  setAtPointer,
} from "./runtime/dataModel"
export type {
  A2UIAction,
  A2UIClientEvent,
  A2UIComponent,
  A2UIMessage,
  Check,
  Dynamic,
  Gap,
  IconName,
  StatusValue,
} from "./runtime/types"
export {
  A2UINode,
  A2UISurface,
  default as A2UISurfaceDefault,
} from "./render/A2UIRenderer"

/** The catalog id agents must reference in `createSurface`. */
export const DITTO_CATALOG_ID =
  "https://heyditto.ai/a2ui/v0_9/catalogs/ditto/catalog.json"

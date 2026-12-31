import { z } from "zod"

export const A2UI_PROTOCOL_VERSION = "v0.9" as const
export const A2UI_MIME_TYPE = "application/a2ui+json" as const
export const DITTO_GEN_UI_CATALOG_ID =
  "https://heyditto.ai/a2ui/catalogs/gen-ui/v1" as const

/**
 * `fileId` and `href` are the ONLY ways an item can point outward, and they
 * are deliberately asymmetric:
 *
 *   fileId — names a file the USER already owns. The host resolves it to a
 *            real URL; an id the viewer cannot access renders as unavailable.
 *            The model can therefore surface the user's own media without ever
 *            authoring a URL.
 *   href   — an external http(s) link. It is NEVER fetched on render (no
 *            favicon, preview, or prefetch), only opened on an explicit click,
 *            so showing a citation cannot tell the linked host who read it.
 *
 * There is no `src`/`url` field by design: a model-authored URL that the
 * renderer loads would leak the viewer's IP to a host the model picked.
 */
export const GenUIItemSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  value: z.string(),
  description: z.string(),
  status: z.enum([
    "pending",
    "ready",
    "working",
    "complete",
    "failed",
    "selected",
    // The backend's "unavailable" rows (e.g. a billing card that could not
    // load) are errors, not a failed step; render them like one.
    "error",
  ]),
  fileId: z.string().min(1).optional(),
  href: z.string().url().optional(),
})

export const GenUITranscriptCueSchema = z.object({
  timeMs: z.number().int().min(0),
  text: z.string().min(1),
})

export const GenUISectionSchema = z.object({
  type: z.enum([
    "text",
    "facts",
    "checklist",
    "options",
    "progress",
    "media",
    "links",
  ]),
  title: z.string(),
  body: z.string(),
  // A billing card lists plan, usage, wallet, every plan capacity and the
  // catalog in one section; 8 dropped it silently. Still bounded.
  items: z.array(GenUIItemSchema).max(32),
  /** Only meaningful for `media` sections; cues seek the player. */
  transcript: z.array(GenUITranscriptCueSchema).max(200).optional(),
})

/**
 * A card's buttons.
 *
 * `respond` sends the given text as the user's next message — the original
 * verb, and the right one for "shall I?". `invoke` runs one of the actions in
 * `a2ui/actions/registry.ts`, which is what lets a card DO something rather
 * than only ask. The action name is validated against that registry at
 * dispatch, so an unknown or misspelled action runs nothing.
 *
 * The two are a discriminated union rather than optional fields so a
 * `respond` action cannot carry an `action`, or vice versa.
 */
export const GenUIRespondActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.literal("respond"),
  response: z.string().min(1),
  style: z.enum(["primary", "secondary", "destructive"]),
  // Present when the action came from an A2UI surface. Legacy cards omit it.
  sourceComponentId: z.string().min(1).optional(),
})

export const GenUIInvokeActionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  kind: z.literal("invoke"),
  /** A key from the action registry. Anything else is refused at dispatch. */
  action: z.string().min(1),
  /** String arguments only; the registry drops any it did not declare. */
  args: z.record(z.string(), z.string()).default({}),
  style: z.enum(["primary", "secondary", "destructive"]),
  sourceComponentId: z.string().min(1).optional(),
})

export const GenUIActionSchema = z.discriminatedUnion("kind", [
  GenUIRespondActionSchema,
  GenUIInvokeActionSchema,
])

export const GenUISettingOptionSchema = z.object({
  value: z.string().min(1),
  label: z.string().min(1),
  description: z.string(),
})

export const GenUISettingControlSchema = z.object({
  /**
   * Which setting this control changes.
   *
   * These keys mirror `GenUISettingControl.tsx`'s `settingPatchFor`, which is
   * the single source of truth for what actually applies a value: real
   * backend-integrated settings (model, voice, reasoning effort) live only
   * there, so the wire enum defers to its vocabulary rather than a
   * client-only registry that could not apply them anyway.
   *
   * Only ENUMERABLE settings appear here. Free text, secrets, billing,
   * membership and destructive actions have no entry, so a card cannot name
   * them.
   */
  key: z.enum([
    "theme",
    "main_model",
    "read_aloud_voice",
    "reasoning_effort",
    "enter_key_behavior",
    "interface_font",
    "font_size",
    "text_spacing",
    "layout_density",
    "corner_radius",
  ]),
  label: z.string().min(1),
  current: z.string(),
  options: z.array(GenUISettingOptionSchema).max(12),
})

/**
 * A typed field the card asks the user to fill in.
 *
 * Free-text reply covers "answer this question"; inputs cover the case a card
 * genuinely needs structured values — a name AND a date AND a choice — that a
 * single prose reply cannot express unambiguously.
 *
 * The kinds beyond text/textarea are what keep a card from degenerating into
 * a wall of boxes. A form that asks for a property type, a bed count, a move
 * month and a commute limit as six textareas is asking the user to do the
 * structuring work the card exists to do: every answer is then prose the
 * model has to re-parse, and nothing can be validated. So anything with a
 * known answer set gets a control that shows the answers, and free text is
 * what is left over — "anything else about this" — rather than the default.
 */
export const GenUIInputSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  /**
   * Which control renders. `select` is a legacy spelling kept because the
   * backend still emits it: `resolveGenUIControl` upgrades it to radio or
   * combobox based on how many options it carries, so a card never has to
   * know which of the three reads best at a given length.
   */
  kind: z
    .enum([
      "text",
      "textarea",
      "number",
      "select",
      "radio",
      "combobox",
      "multiselect",
      "boolean",
      "date",
    ])
    .default("text"),
  placeholder: z.string().default(""),
  help: z.string().default(""),
  required: z.boolean().default(false),
  /**
   * Seed value. For `multiselect` a comma-separated list of option values, so
   * the wire field stays a plain string for every kind.
   */
  value: z.string().default(""),
  /**
   * The answer set, for every option-backed kind. The cap is generous enough
   * for a combobox (US states, a month list) because the control filters;
   * the renderer, not the schema, decides when a list is too long to show
   * open.
   */
  options: z.array(GenUISettingOptionSchema).max(40).default([]),
  /**
   * Fields sharing a group render inside one labelled fieldset, in the order
   * the card sent them. This is how a long form stops being a flat column:
   * "Budget", "Home", "Timing" become three small groups of short questions
   * instead of six paragraphs of prose.
   */
  group: z.string().default(""),
  /**
   * Lets an option-backed field accept an answer that is not on the list —
   * an "Other…" choice with its own text box. Without it, a card offering
   * choices has to either enumerate every possibility or fall back to free
   * text for all of them.
   */
  allowOther: z.boolean().default(false),
  /** Bounds for `number`; also validated on submit so the model gets a usable value. */
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
})

/** The control a field actually renders as, after the client's own upgrades. */
export type GenUIControl =
  | "text"
  | "textarea"
  | "number"
  | "select"
  | "radio"
  | "combobox"
  | "multiselect"
  | "boolean"
  | "date"

/** Above this many options a list is filtered rather than shown open. */
const COMBOBOX_THRESHOLD = 8

/** At or below this many options every choice stays visible at once. */
const RADIO_THRESHOLD = 5

/**
 * Picks the control for a field.
 *
 * Two jobs. First, upgrade the backend's single `select` spelling to the
 * control that suits its length — the same rule the A2UI catalog already
 * states for its own components (RadioGroup when every option must stay
 * visible, Select when there are more than four, filtering above that). A
 * four-item dropdown hides its own answers behind a tap; a thirty-item one
 * is unusable without a filter.
 *
 * Second, fail soft. An option-backed kind that arrived with no options would
 * otherwise render a control with nothing in it and no way to answer, so it
 * degrades to a text box instead of a dead end.
 */
export function resolveGenUIControl(input: {
  kind: GenUIControl
  options: ReadonlyArray<unknown>
  allowOther?: boolean
}): GenUIControl {
  const count = input.options.length
  switch (input.kind) {
    case "select":
      if (count === 0) return "text"
      if (count > COMBOBOX_THRESHOLD) return "combobox"
      return count <= RADIO_THRESHOLD ? "radio" : "select"
    case "radio":
      if (count === 0) return "text"
      return count > COMBOBOX_THRESHOLD ? "combobox" : "radio"
    case "multiselect":
      return count === 0 ? "text" : "multiselect"
    case "combobox":
      // A combobox with no list is just a text box that also accepts
      // anything — which is exactly what a text box is.
      return count === 0 ? "text" : "combobox"
    default:
      return input.kind
  }
}

/** Kinds whose answer comes from `options` rather than from typing. */
export function isGenUIOptionControl(control: GenUIControl): boolean {
  return (
    control === "select" ||
    control === "radio" ||
    control === "combobox" ||
    control === "multiselect"
  )
}

/**
 * The value a field stands for when the user picks "Other…".
 *
 * A sentinel rather than the typed text so the selection and the text are
 * separable: the box can be emptied and refilled without losing which option
 * it belongs to, and no real option value can collide with it (option values
 * come from the model as plain tokens, and this one is not a valid JSON
 * pointer segment the backend would ever emit).
 */
export const GEN_UI_OTHER_VALUE = "__other__"

// This control is supplied by the trusted billing tool, not model-authored
// payment instructions. All prices, quotes and financial actions stay local.
export const GenUIBillingControlSchema = z
  .object({
    kind: z.literal("billing"),
    view: z.enum(["overview", "plans", "topup"]),
    companyId: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)
      .optional(),
  })
  .strict()

export const GenUICardSchema = z.object({
  kind: z.literal("gen_ui"),
  version: z.literal("1"),
  uiId: z.string().min(1),
  // Direct-request UI belongs in the conversation. Only a backend-authored
  // attention placement may enter the global suggestion queue. Legacy
  // payloads intentionally default inline so old QA cards cannot resurrect as
  // live work after a reload.
  placement: z.enum(["inline", "attention"]).default("inline"),
  presentation: z.enum(["review", "choice", "status", "receipt"]),
  state: z.enum(["attention", "approval", "working", "complete", "failed"]),
  eyebrow: z.string(),
  title: z.string().min(1),
  summary: z.string(),
  sections: z.array(GenUISectionSchema).min(1).max(5),
  actions: z.array(GenUIActionSchema).max(3),
  // Cards without inputs are unchanged: the default keeps every existing
  // payload valid, so this is additive on the wire.
  //
  // The cap is 12 rather than the backend's 6 because a structured question
  // is much smaller than a prose one: "Bedrooms", "Baths", "Garage" as three
  // one-tap controls is a shorter card than one textarea asking for all
  // three, and grouping keeps it readable. The client accepting more than
  // today's backend sends costs nothing; the reverse would drop cards.
  inputs: z.array(GenUIInputSchema.transform(withOneOther)).max(12).default([]),
  settingControl: GenUISettingControlSchema.optional(),
  billingControl: GenUIBillingControlSchema.optional(),
})

/**
 * A label that only says "none of these": "Other", "Something else", "Other
 * (please specify)". "Other pets" or "Other (outside the US)" is an answer of
 * its own and doesn't match.
 */
const CATCH_ALL_LABEL =
  /^(?:others?|something else)(?:\s*(?:[/,:\u2013\u2014-]|\bor\b)\s*(?:others?|something else))?(?:\s*[(:,\u2013\u2014-]\s*(?:please\s+)?(?:specify|describe|explain|type your own)\)?)?[\s.\u2026:]*$/i

/**
 * Leaves a question with one "Other". The model often lists an "Other" of its
 * own and also sets `allowOther`, which adds the card's. The card's stays,
 * because it is the one that opens a text box.
 *
 * A combobox adds no "Other" row (typed text is the answer there), so its list
 * has nothing to repeat and is left alone.
 */
function withOneOther(input: GenUIInput): GenUIInput {
  if (!input.allowOther) return input
  const dropped = new Set(
    input.options
      .filter((option) => CATCH_ALL_LABEL.test(option.label.trim()))
      .map((option) => option.value)
  )
  if (dropped.size === 0) return input
  const next = {
    ...input,
    options: input.options.filter((option) => !dropped.has(option.value)),
  }
  const control = resolveGenUIControl(next)
  if (control === "combobox") return input
  // A seed that pointed at the dropped option would be an answer nobody sees.
  const value =
    control === "multiselect"
      ? input.value
          .split(",")
          .filter((entry) => !dropped.has(entry.trim()))
          .join(",")
      : dropped.has(input.value)
        ? ""
        : input.value
  return { ...next, value }
}

const A2UIBindingSchema = z.object({ path: z.string().min(1) }).strict()

const A2UIEventSchema = z
  .object({
    name: z.literal("respond"),
    context: z
      .object({
        actionId: A2UIBindingSchema,
        response: A2UIBindingSchema,
      })
      .strict(),
  })
  .strict()

const A2UIComponentSchema = z.discriminatedUnion("component", [
  z
    .object({
      id: z.literal("root"),
      component: z.literal("DittoCard"),
      children: z.array(z.string().min(1)).min(2),
      placement: A2UIBindingSchema.optional(),
      presentation: A2UIBindingSchema,
      state: A2UIBindingSchema,
    })
    .strict(),
  z
    .object({
      id: z.string().min(1),
      component: z.literal("DittoSettingControl"),
      value: A2UIBindingSchema,
    })
    .strict(),
  z
    .object({
      id: z.string().min(1),
      component: z.literal("DittoBillingControl"),
      value: A2UIBindingSchema,
    })
    .strict(),
  z
    .object({
      id: z.string().min(1),
      component: z.literal("DittoHeader"),
      eyebrow: A2UIBindingSchema,
      title: A2UIBindingSchema,
      state: A2UIBindingSchema,
    })
    .strict(),
  z
    .object({
      id: z.string().min(1),
      component: z.literal("DittoSummary"),
      text: A2UIBindingSchema,
    })
    .strict(),
  z
    .object({
      id: z.string().min(1),
      component: z.literal("DittoSection"),
      value: A2UIBindingSchema,
    })
    .strict(),
  z
    .object({
      id: z.string().min(1),
      component: z.literal("DittoAction"),
      actionId: A2UIBindingSchema,
      label: A2UIBindingSchema,
      style: A2UIBindingSchema,
      action: z.object({ event: A2UIEventSchema }).strict(),
    })
    .strict(),
])

const A2UICreateSurfaceMessageSchema = z
  .object({
    version: z.literal(A2UI_PROTOCOL_VERSION),
    createSurface: z
      .object({
        surfaceId: z.string().min(1),
        catalogId: z.literal(DITTO_GEN_UI_CATALOG_ID),
        sendDataModel: z.boolean().optional(),
      })
      .strict(),
  })
  .strict()

const A2UIUpdateComponentsMessageSchema = z
  .object({
    version: z.literal(A2UI_PROTOCOL_VERSION),
    updateComponents: z
      .object({
        surfaceId: z.string().min(1),
        components: z.array(A2UIComponentSchema).min(1),
      })
      .strict(),
  })
  .strict()

const A2UIUpdateDataModelMessageSchema = z
  .object({
    version: z.literal(A2UI_PROTOCOL_VERSION),
    updateDataModel: z
      .object({
        surfaceId: z.string().min(1),
        path: z.string().optional(),
        value: z.unknown().optional(),
      })
      .strict(),
  })
  .strict()

const A2UIDeleteSurfaceMessageSchema = z
  .object({
    version: z.literal(A2UI_PROTOCOL_VERSION),
    deleteSurface: z.object({ surfaceId: z.string().min(1) }).strict(),
  })
  .strict()

export const A2UIServerMessageSchema = z.union([
  A2UICreateSurfaceMessageSchema,
  A2UIUpdateComponentsMessageSchema,
  A2UIUpdateDataModelMessageSchema,
  A2UIDeleteSurfaceMessageSchema,
])

export const A2UIEnvelopeSchema = z
  .object({
    mimeType: z.literal(A2UI_MIME_TYPE),
    protocolVersion: z.literal(A2UI_PROTOCOL_VERSION),
    catalogId: z.literal(DITTO_GEN_UI_CATALOG_ID),
    messages: z.array(A2UIServerMessageSchema).min(1),
  })
  .strict()

export const A2UIClientActionSchema = z
  .object({
    version: z.literal(A2UI_PROTOCOL_VERSION),
    action: z
      .object({
        name: z.literal("respond"),
        surfaceId: z.string().min(1),
        sourceComponentId: z.string().min(1),
        timestamp: z.string().datetime(),
        context: z
          .object({
            actionId: z.string().min(1),
            response: z.string().min(1),
          })
          .strict(),
      })
      .strict(),
  })
  .strict()

export type GenUICardValue = z.infer<typeof GenUICardSchema>
export type GenUIItem = z.infer<typeof GenUIItemSchema>
export type GenUIInput = z.infer<typeof GenUIInputSchema>
export type GenUISection = z.infer<typeof GenUISectionSchema>
export type GenUISettingControl = z.infer<typeof GenUISettingControlSchema>
export type GenUIBillingControl = z.infer<typeof GenUIBillingControlSchema>
export type A2UIEnvelope = z.infer<typeof A2UIEnvelopeSchema>
export type A2UIClientAction = z.infer<typeof A2UIClientActionSchema>
type A2UIComponent = z.infer<typeof A2UIComponentSchema>

type A2UISurface = {
  catalogId: string
  components: Map<string, A2UIComponent>
  dataModel: unknown
}

function decodeJSONPointerSegment(segment: string): string {
  return segment.replaceAll("~1", "/").replaceAll("~0", "~")
}

function resolvePath(root: unknown, path: string): unknown {
  if (path === "" || path === "/") return root
  if (!path.startsWith("/")) throw new Error(`Invalid A2UI path: ${path}`)
  return path
    .slice(1)
    .split("/")
    .map(decodeJSONPointerSegment)
    .reduce<unknown>((current, segment) => {
      if (Array.isArray(current)) {
        const index = Number(segment)
        return Number.isInteger(index) ? current[index] : undefined
      }
      if (current && typeof current === "object") {
        return (current as Record<string, unknown>)[segment]
      }
      return undefined
    }, root)
}

function updatePath(
  root: unknown,
  path: string,
  value: unknown,
  hasValue: boolean
): unknown {
  if (path === "" || path === "/") return hasValue ? value : undefined
  if (!path.startsWith("/")) throw new Error(`Invalid A2UI path: ${path}`)

  const segments = path.slice(1).split("/").map(decodeJSONPointerSegment)
  const nextRoot: Record<string, unknown> | unknown[] = Array.isArray(root)
    ? [...root]
    : root && typeof root === "object"
      ? { ...(root as Record<string, unknown>) }
      : {}
  let cursor: Record<string, unknown> | unknown[] = nextRoot

  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index]
    const child = Array.isArray(cursor)
      ? cursor[Number(segment)]
      : cursor[segment]
    const next = Array.isArray(child)
      ? [...child]
      : child && typeof child === "object"
        ? { ...(child as Record<string, unknown>) }
        : {}
    if (Array.isArray(cursor)) cursor[Number(segment)] = next
    else cursor[segment] = next
    cursor = next
  }

  const leaf = segments.at(-1) ?? ""
  if (Array.isArray(cursor)) {
    const index = Number(leaf)
    if (!Number.isInteger(index)) throw new Error(`Invalid array path: ${path}`)
    if (hasValue) cursor[index] = value
    else cursor.splice(index, 1)
  } else if (hasValue) cursor[leaf] = value
  else delete cursor[leaf]
  return nextRoot
}

function processA2UIMessages(envelope: A2UIEnvelope): Map<string, A2UISurface> {
  const surfaces = new Map<string, A2UISurface>()
  for (const message of envelope.messages) {
    if ("createSurface" in message) {
      const { surfaceId, catalogId } = message.createSurface
      if (surfaces.has(surfaceId)) {
        throw new Error(`A2UI surface already exists: ${surfaceId}`)
      }
      surfaces.set(surfaceId, {
        catalogId,
        components: new Map(),
        dataModel: undefined,
      })
      continue
    }
    if ("deleteSurface" in message) {
      if (!surfaces.delete(message.deleteSurface.surfaceId)) {
        throw new Error(
          `A2UI surface does not exist: ${message.deleteSurface.surfaceId}`
        )
      }
      continue
    }

    const update =
      "updateComponents" in message
        ? message.updateComponents
        : message.updateDataModel
    const surface = surfaces.get(update.surfaceId)
    if (!surface) {
      throw new Error(`A2UI update preceded createSurface: ${update.surfaceId}`)
    }
    if ("updateComponents" in message) {
      for (const component of message.updateComponents.components) {
        surface.components.set(component.id, component)
      }
    } else {
      const dataUpdate = message.updateDataModel
      surface.dataModel = updatePath(
        surface.dataModel,
        dataUpdate.path ?? "/",
        dataUpdate.value,
        "value" in dataUpdate
      )
    }
  }
  return surfaces
}

function resolveBinding(model: unknown, binding: { path: string }): unknown {
  const value = resolvePath(model, binding.path)
  if (value === undefined) {
    throw new Error(`A2UI binding did not resolve: ${binding.path}`)
  }
  return value
}

export function materializeA2UIGenUICard(
  uiId: string,
  envelope: A2UIEnvelope
): GenUICardValue {
  const surface = processA2UIMessages(envelope).get(uiId)
  if (!surface) throw new Error(`A2UI surface is unavailable: ${uiId}`)
  if (surface.catalogId !== DITTO_GEN_UI_CATALOG_ID) {
    throw new Error(`Unsupported A2UI catalog: ${surface.catalogId}`)
  }

  const root = surface.components.get("root")
  if (!root || root.component !== "DittoCard") {
    throw new Error("A2UI surface is missing the DittoCard root")
  }
  if (new Set(root.children).size !== root.children.length) {
    throw new Error("A2UI root contains duplicate children")
  }
  const children = root.children.map((id) => {
    const child = surface.components.get(id)
    if (!child) throw new Error(`A2UI child is missing: ${id}`)
    return child
  })
  const header = children.find((child) => child.component === "DittoHeader")
  const summary = children.find((child) => child.component === "DittoSummary")
  if (!header || header.component !== "DittoHeader") {
    throw new Error("A2UI surface is missing DittoHeader")
  }
  if (!summary || summary.component !== "DittoSummary") {
    throw new Error("A2UI surface is missing DittoSummary")
  }

  const sections = children
    .filter((child) => child.component === "DittoSection")
    .map((component) => {
      if (component.component !== "DittoSection")
        throw new Error("Invalid section")
      return resolveBinding(surface.dataModel, component.value)
    })
  const actions = children
    .filter((child) => child.component === "DittoAction")
    .map((component) => {
      if (component.component !== "DittoAction")
        throw new Error("Invalid action")
      const actionId = resolveBinding(surface.dataModel, component.actionId)
      const response = resolveBinding(
        surface.dataModel,
        component.action.event.context.response
      )
      const contextActionId = resolveBinding(
        surface.dataModel,
        component.action.event.context.actionId
      )
      if (actionId !== contextActionId) {
        throw new Error(`A2UI action context mismatch: ${component.id}`)
      }
      return {
        id: actionId,
        label: resolveBinding(surface.dataModel, component.label),
        kind: component.action.event.name,
        response,
        style: resolveBinding(surface.dataModel, component.style),
        sourceComponentId: component.id,
      }
    })

  // Fields the card asks the user to fill in. They live in the data model
  // rather than as components, and the backend writes the key only when the
  // card actually asks for something — so an absent key means "no fields" and
  // must not throw the way resolveBinding does.
  //
  // Materializing without this is why forms never appeared: the transport
  // prefers this A2UI path whenever an envelope is present, so every card the
  // model gave inputs to arrived on screen with `inputs` defaulted to [] —
  // a card that asks "which city?" and renders no box to answer in.
  const inputs = resolvePath(surface.dataModel, "/inputs") ?? []

  const settingComponent = children.find(
    (child) => child.component === "DittoSettingControl"
  )
  const settingControl =
    settingComponent?.component === "DittoSettingControl"
      ? resolveBinding(surface.dataModel, settingComponent.value)
      : undefined
  const billingComponent = children.find(
    (child) => child.component === "DittoBillingControl"
  )
  const billingControl =
    billingComponent?.component === "DittoBillingControl"
      ? resolveBinding(surface.dataModel, billingComponent.value)
      : undefined

  return GenUICardSchema.parse({
    kind: "gen_ui",
    version: "1",
    uiId,
    placement: root.placement
      ? resolveBinding(surface.dataModel, root.placement)
      : "inline",
    presentation: resolveBinding(surface.dataModel, root.presentation),
    state: resolveBinding(surface.dataModel, root.state),
    eyebrow: resolveBinding(surface.dataModel, header.eyebrow),
    title: resolveBinding(surface.dataModel, header.title),
    summary: resolveBinding(surface.dataModel, summary.text),
    sections,
    actions,
    inputs,
    settingControl,
    billingControl,
  })
}

const GenUICardWireSchema = GenUICardSchema.extend({
  a2ui: A2UIEnvelopeSchema.optional(),
})

export const GenUICardTransportSchema = GenUICardWireSchema.transform(
  (wire, context): GenUICardValue => {
    try {
      const card = wire.a2ui
        ? materializeA2UIGenUICard(wire.uiId, wire.a2ui)
        : GenUICardSchema.parse(wire)
      if (card.billingControl)
        throw new Error(
          "Billing controls require the trusted billing transport"
        )
      return card
    } catch (error) {
      context.addIssue({
        code: "custom",
        message:
          error instanceof Error ? error.message : "Invalid A2UI surface",
      })
      return z.NEVER
    }
  }
)

/** Only manage_billing may render this domain-specific, locally authorized UI. */
export const BillingControlTransportSchema = GenUICardWireSchema.extend({
  kind: z.literal("billing_control"),
}).transform((wire, context): GenUICardValue => {
  try {
    const card = wire.a2ui
      ? materializeA2UIGenUICard(wire.uiId, wire.a2ui)
      : GenUICardSchema.parse({ ...wire, kind: "gen_ui" })
    if (
      !card.billingControl ||
      card.settingControl ||
      card.actions.length ||
      card.inputs.length
    )
      throw new Error(
        "Billing controls cannot contain generated actions or inputs"
      )
    // Sections are server-generated account facts, not model-authored fields.
    // Rendering also requires actual manage_billing provenance in GenerativeCardRuntime.
    return card
  } catch (error) {
    context.addIssue({
      code: "custom",
      message: error instanceof Error ? error.message : "Invalid billing card",
    })
    return z.NEVER
  }
})

export function buildA2UIClientAction(
  value: GenUICardValue,
  action: GenUICardValue["actions"][number],
  now = new Date()
): A2UIClientAction {
  return A2UIClientActionSchema.parse({
    version: A2UI_PROTOCOL_VERSION,
    action: {
      name: "respond",
      surfaceId: value.uiId,
      sourceComponentId: action.sourceComponentId ?? action.id,
      timestamp: now.toISOString(),
      context: {
        actionId: action.id,
        // Only a `respond` action carries reply text.
        response: action.kind === "respond" ? action.response : "",
      },
    },
  })
}

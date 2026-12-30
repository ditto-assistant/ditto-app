import type {
  InputKindName,
  InputOption,
  InputParam,
  InputType,
} from "@/api/recipes"

/**
 * The simple editor's model of a workflow's inputs ("things that change each
 * time"), and how its steps read them.
 *
 * A declared input is seeded into the run under `inputs.<name>` (backend
 * pkg/services/recipes/inputs.go, runner.go seedState). A step reads it one of
 * three ways, and these are the only three this module recognises:
 *
 * - a Code step's script: `context.inputs.<name>` (the runner binds the step's
 *   resolved input as `const context = …`), or `inputs.<name>` after
 *   `const inputs = context.inputs`;
 * - an AI step's goal: `inputs.<name>` in the prose. There is no template
 *   substitution; the runner appends the step's resolved input as a JSON block
 *   (injectContext), so the model reads `inputs.<name>` off that block, as the
 *   built-in templates do ("the topic (inputs.topic)");
 * - an inputMapping value `inputs.<name>` (resolveInputs walks dotted keys).
 *
 * A step with an inputMapping sees ONLY the mapped keys, so a goal mentioning
 * `inputs.<name>` there needs the mapping to expose `inputs` (see
 * exposeInputs).
 */

/**
 * An input has two names. `label` is what people see and edit. `name` is the
 * machine key steps read (`inputs.<name>`) and callers pass values by; it is
 * derived from the label. Once the workflow is saved it never changes, so a
 * rename can't cut a caller off. Until then nothing outside the editor knows
 * it, so a rename moves it, and the steps that read it with it (see
 * renameInputRefs).
 */

/** One input as the simple editor holds it. */
export interface EditorInput {
  // Editor-local key for <For>; never persisted.
  id: number
  // What people see and edit ("Repository").
  label: string
  // The persisted name steps read it by (`inputs.<name>`).
  name: string
  // The name never changes again: the input was loaded, or the workflow was
  // saved.
  nameFixed: boolean
  // The person has finished typing a name once, so steps may read it. From
  // then on the name follows the label only when they finish typing again,
  // and the steps are changed with it.
  nameSettled: boolean
  // The person changed the label. A loaded input with no label (saved before
  // labels existed) gains one only then.
  labelEdited: boolean
  type: InputType
  // How it is answered when that is more than its type says: a choice, a
  // date, long text. Absent for a plain input.
  kind?: InputKindName
  // The choices as the person edits them, separated by commas.
  optionsText: string
  // An answer that is not one of the choices is accepted.
  allowOther: boolean
  // The person changed the kind, the choices or allowOther.
  answerEdited: boolean
  required: boolean
  // The usual value as the person edits it.
  defaultText: string
  // Untouched defaults are saved byte-for-byte as loaded, never re-parsed.
  defaultEdited: boolean
  // The input as loaded, so a save keeps every field this editor does not
  // change (and anything a newer backend adds).
  original?: InputParam
}

/** The plain control an input's type gets. */
export type InputKind = "text" | "number" | "yesno" | "list" | "structured"

/**
 * What the editor's "Kind" picker offers: the plain kinds, plus the ones that
 * say how an input is answered.
 */
export type InputShape = InputKind | "longtext" | "choice" | "choices" | "date"

/** The picker's value for an input. */
export function inputShape(i: Pick<EditorInput, "type" | "kind">): InputShape {
  switch (i.kind) {
    case "select":
    case "radio":
    case "combobox":
      return "choice"
    case "multiselect":
      return "choices"
    case "date":
      return "date"
    case "textarea":
      return "longtext"
    default:
      return inputKind(i.type)
  }
}

/** The type and kind an input has once the picker is set to `shape`. */
export function shapeTypeAndKind(shape: InputShape): {
  type: InputType
  kind: InputKindName | undefined
} {
  switch (shape) {
    case "longtext":
      return { type: "string", kind: "textarea" }
    case "choice":
      return { type: "string", kind: "select" }
    case "choices":
      return { type: "array", kind: "multiselect" }
    case "date":
      return { type: "string", kind: "date" }
    case "number":
      return { type: "number", kind: undefined }
    case "yesno":
      return { type: "boolean", kind: undefined }
    case "list":
      return { type: "array", kind: undefined }
    case "structured":
      return { type: "object", kind: undefined }
    default:
      return { type: "string", kind: undefined }
  }
}

/**
 * The picker's option value for a shape: the plain kinds keep the type name
 * they always had, the others use the name of their form field.
 */
const SHAPE_VALUES: Record<InputShape, string> = {
  text: "string",
  number: "number",
  yesno: "boolean",
  list: "array",
  structured: "object",
  longtext: "textarea",
  choice: "select",
  choices: "multiselect",
  date: "date",
}

export const shapeValue = (shape: InputShape): string => SHAPE_VALUES[shape]

export function shapeFromValue(value: string): InputShape {
  const hit = (Object.keys(SHAPE_VALUES) as InputShape[]).find(
    (k) => SHAPE_VALUES[k] === value
  )
  return hit ?? "text"
}

export const shapeHasChoices = (shape: InputShape): boolean =>
  shape === "choice" || shape === "choices"

/** Choices as the text the editor shows: what people read, comma-separated. */
export function optionsToText(options: InputOption[] = []): string {
  return options.map((o) => o.label?.trim() || o.value).join(", ")
}

/**
 * The editor's text as choices. One the workflow already had keeps its value,
 * so steps that compare against it still match; a new one is its own value.
 * A saved choice is matched by its exact value first, then by exactly what it
 * shows, and only then in any case, so two saved choices that differ only by
 * case ("AI" and "ai") both survive.
 */
export function textToOptions(
  text: string,
  before: InputOption[] = []
): InputOption[] {
  const shown = (o: InputOption) => o.label?.trim() || o.value
  const out: InputOption[] = []
  for (const raw of text.split(/[,\n]/)) {
    const word = raw.trim()
    if (!word) continue
    const key = word.toLocaleLowerCase()
    const was =
      before.find((o) => o.value === word) ??
      before.find((o) => shown(o) === word) ??
      before.find(
        (o) =>
          shown(o).toLocaleLowerCase() === key ||
          o.value.toLocaleLowerCase() === key
      )
    const option: InputOption = was ?? { value: word }
    if (out.some((o) => o.value === option.value)) continue
    // A newly typed choice that repeats one in another case is the same one.
    if (!was && out.some((o) => o.value.toLocaleLowerCase() === key)) continue
    out.push(option)
  }
  return out
}

/**
 * The choices an input in the editor has. Text nobody changed is the choices
 * as they were loaded: reading it back would split a saved choice that has a
 * comma in it into two.
 */
function editorOptions(
  i: Pick<EditorInput, "optionsText" | "original">
): InputOption[] {
  const before = i.original?.options
  if (before && i.optionsText === optionsToText(before)) return before
  return textToOptions(i.optionsText, before)
}

/**
 * The usual value's text read as the input's answer. A choice must be one of
 * the choices (by what it shows or its value) unless another answer is
 * allowed; a date is a calendar day.
 */
function parseAnswerDefault(
  i: Pick<
    EditorInput,
    "type" | "kind" | "optionsText" | "allowOther" | "original"
  >,
  text: string
): { ok: true; value: unknown } | { ok: false } {
  const s = text.trim()
  if (!s) return { ok: true, value: undefined }
  const shape = inputShape(i)
  if (shape === "date")
    return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
      ? { ok: true, value: s }
      : { ok: false }
  if (!shapeHasChoices(shape)) return parseDefault(i.type, text)
  const options = editorOptions(i)
  const pick = (word: string): string | undefined => {
    const key = word.trim().toLocaleLowerCase()
    const hit = options.find(
      (o) =>
        o.value.toLocaleLowerCase() === key ||
        (o.label?.trim() || "").toLocaleLowerCase() === key
    )
    return hit?.value ?? (i.allowOther && key ? word.trim() : undefined)
  }
  if (shape === "choice") {
    const v = pick(s)
    return v === undefined ? { ok: false } : { ok: true, value: v }
  }
  const picked = s
    .split(",")
    .filter((w) => w.trim())
    .map(pick)
  // Only separators is not a usual value: an empty list would count as one.
  return picked.length > 0 && picked.every((v) => v !== undefined)
    ? { ok: true, value: picked }
    : { ok: false }
}

export function inputKind(type: InputType): InputKind {
  switch (type) {
    case "number":
      return "number"
    case "boolean":
      return "yesno"
    case "array":
      return "list"
    case "object":
      return "structured"
    default:
      return "text"
  }
}

/**
 * What to call an input anywhere the app shows it: its label, or for one saved
 * before labels existed, its name in plain words ("repo_name" → "Repo name").
 */
export function inputLabel(p: Pick<InputParam, "name" | "label">): string {
  return p.label?.trim() || humanizeInputName(p.name)
}

/** "spreadsheet_id" → "Spreadsheet id"; "repoUrl" → "Repo url". */
export function humanizeInputName(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.\s]+/g, " ")
    .trim()
    .toLowerCase()
  return words ? words[0].toUpperCase() + words.slice(1) : name
}

/**
 * The machine name for a label: lowercase words joined by "_", safe to read as
 * `context.inputs.<name>` in code, and not one of `taken` ("topic_2" when
 * "topic" is). "" for an empty label; a label with no usable letters ("日付")
 * falls back to the first free `input_N`.
 */
export function inputNameFromLabel(
  label: string,
  taken: Iterable<string> = []
): string {
  if (!label.trim()) return ""
  const used = new Set(taken)
  let slug = label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
  if (/^[0-9]/.test(slug)) slug = `input_${slug}`
  if (slug) {
    if (!used.has(slug)) return slug
    let n = 2
    while (used.has(`${slug}_${n}`)) n++
    return `${slug}_${n}`
  }
  let n = 1
  while (used.has(`input_${n}`)) n++
  return `input_${n}`
}

/** A default as the text its control shows. */
export function defaultToText(type: InputType, value: unknown): string {
  if (value === undefined || value === null) return ""
  if (type === "array" && Array.isArray(value)) {
    // Only a list that reads back as itself is shown as "a, b": the text
    // form parses to trimmed, non-empty strings, so numbers, booleans and
    // anything with a comma or stray space stay as JSON.
    const plain = value.every(
      (v) =>
        typeof v === "string" && v !== "" && v.trim() === v && !v.includes(",")
    )
    return plain && !String(value[0] ?? "").startsWith("[")
      ? value.join(", ")
      : JSON.stringify(value)
  }
  if (typeof value === "string") return value
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}

/**
 * A default's text read as its type. `value` is undefined for an empty field
 * (no usual value); ok is false when the text is not that type.
 */
export function parseDefault(
  type: InputType,
  text: string
): { ok: true; value: unknown } | { ok: false } {
  const s = text.trim()
  if (!s) return { ok: true, value: undefined }
  switch (type) {
    case "number": {
      const n = Number(s)
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false }
    }
    case "boolean":
      if (s === "true") return { ok: true, value: true }
      if (s === "false") return { ok: true, value: false }
      return { ok: false }
    case "array":
      if (s.startsWith("[")) {
        try {
          const v: unknown = JSON.parse(s)
          return Array.isArray(v) ? { ok: true, value: v } : { ok: false }
        } catch {
          return { ok: false }
        }
      }
      return {
        ok: true,
        value: s
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
      }
    case "object":
      try {
        const v: unknown = JSON.parse(s)
        return v && typeof v === "object" && !Array.isArray(v)
          ? { ok: true, value: v }
          : { ok: false }
      } catch {
        return { ok: false }
      }
    default:
      // Text keeps its spaces: a separator or a prefix may be deliberate.
      return { ok: true, value: text }
  }
}

export function toEditorInput(p: InputParam, id: number): EditorInput {
  return {
    id,
    label: inputLabel(p),
    name: p.name,
    nameFixed: true,
    nameSettled: true,
    labelEdited: false,
    type: p.type,
    kind: p.kind,
    optionsText: optionsToText(p.options),
    allowOther: p.allowOther ?? false,
    answerEdited: false,
    required: p.required,
    defaultText: defaultToText(p.type, p.default),
    defaultEdited: false,
    original: p,
  }
}

export function blankEditorInput(id: number): EditorInput {
  return {
    id,
    label: "",
    name: "",
    nameFixed: false,
    nameSettled: false,
    labelEdited: false,
    type: "string",
    optionsText: "",
    allowOther: false,
    answerEdited: false,
    required: false,
    defaultText: "",
    defaultEdited: false,
  }
}

/**
 * The change a new label makes while it is typed. The label always changes;
 * the name follows letter by letter only the first time, before any step can
 * read it, and then it stays clear of the other inputs' names.
 */
export function relabelInput(
  input: EditorInput,
  label: string,
  otherNames: Iterable<string>
): Partial<EditorInput> {
  if (input.nameFixed || input.nameSettled) return { label, labelEdited: true }
  return {
    label,
    labelEdited: true,
    name: inputNameFromLabel(label, otherNames),
  }
}

/**
 * The persisted inputSchema. An input nobody touched is returned exactly as it
 * was loaded; an edited one keeps every field the editor does not own. A new
 * input is written with its label; a loaded one's label is written only when
 * the person edited it.
 */
export function editorInputsToSchema(inputs: EditorInput[]): InputParam[] {
  return inputs.map((i) => {
    const o = i.original
    const parsed = parseAnswerDefault(i, i.defaultText)
    // A changed type re-reads the usual value as that type: the loaded one
    // (a list, say) would not match a schema that now says text. So does a
    // change to how it is answered: a usual choice has to still be a choice.
    const edited = !o || i.defaultEdited || o.type !== i.type || i.answerEdited
    const def = edited ? (parsed.ok ? parsed.value : undefined) : o.default
    if (
      o &&
      o.name === i.name &&
      o.type === i.type &&
      o.required === i.required &&
      !i.defaultEdited &&
      !i.labelEdited &&
      !i.answerEdited
    )
      return o
    const out: InputParam = {
      ...(o ?? { description: "" }),
      name: i.name,
      type: i.type,
      required: i.required,
    }
    if (!o || i.labelEdited) {
      const label = i.label.trim()
      if (label) out.label = label
      else delete out.label
    }
    if (def === undefined) delete out.default
    else out.default = def
    if (!o || i.answerEdited) {
      const shape = inputShape(i)
      if (i.kind) out.kind = i.kind
      else delete out.kind
      if (shapeHasChoices(shape)) {
        out.options = editorOptions(i)
        if (i.allowOther) out.allowOther = true
        else delete out.allowOther
      } else {
        delete out.options
        delete out.allowOther
      }
      // Bounds belong to a number; a kind picked here has none.
      if (i.type !== "number") {
        delete out.min
        delete out.max
      }
    }
    return out
  })
}

/** What an input problem is, for the editor to word. */
export type InputProblem =
  | { kind: "unnamed"; index: number }
  | { kind: "duplicate"; index: number; label: string }
  | { kind: "badDefault"; index: number; label: string; type: InputType }
  | { kind: "noChoices"; index: number; label: string }

/**
 * Every problem stopping these inputs from saving, in order. Two inputs may
 * not share a label (people could not tell them apart) or a name.
 */
export function inputProblems(inputs: EditorInput[]): InputProblem[] {
  const out: InputProblem[] = []
  const seenNames = new Set<string>()
  // Label → whether every input seen with it has a label the app made up.
  const seenLabels = new Map<string, boolean>()
  for (const [index, i] of inputs.entries()) {
    const labelKey = i.label.trim().toLocaleLowerCase()
    // A label derived from the name of an input saved before labels existed.
    // Two of those can read the same ("user_id", "userId") through no choice
    // of the person's, and must not stop an untouched workflow from saving.
    const derived = !i.labelEdited && !!i.original && !i.original.label?.trim()
    const seenDerived = seenLabels.get(labelKey)
    if (!labelKey || !i.name) out.push({ kind: "unnamed", index })
    else if (
      seenNames.has(i.name) ||
      (seenDerived !== undefined && !(derived && seenDerived))
    )
      out.push({ kind: "duplicate", index, label: i.label.trim() })
    if (i.name) seenNames.add(i.name)
    if (labelKey) seenLabels.set(labelKey, derived && seenDerived !== false)
    if (shapeHasChoices(inputShape(i)) && editorOptions(i).length === 0)
      out.push({
        kind: "noChoices",
        index,
        label: i.label.trim() || humanizeInputName(i.name),
      })
    else if (!parseAnswerDefault(i, i.defaultText).ok)
      out.push({
        kind: "badDefault",
        index,
        label: i.label.trim() || humanizeInputName(i.name),
        type: i.type,
      })
  }
  return out
}

// ---- How steps reference inputs --------------------------------------------

/** The parts of a step that can read an input. */
export interface StepRefs {
  type: "agentic" | "script" | "ask"
  goal: string
  script: string
  inputMapping?: unknown
  // Only runs when this holds; its key may be `inputs.<name>`.
  condition?: { key: string } | null
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// `inputs.<name>` (also inside `context.inputs.<name>`), or `inputs["<name>"]`.
// Not preceded by an identifier character, so `myinputs.x` is not a reference,
// and the name must end there, so `inputs.topic` is not `inputs.topics`.
const dotRef = (name: string) =>
  new RegExp(`(^|[^\\w$])inputs\\.${escapeRe(name)}(?![\\w$])`, "g")
const bracketRef = (name: string) =>
  new RegExp(`(^|[^\\w$])inputs\\[(["'])${escapeRe(name)}\\2\\]`, "g")
const anyDotRef = /(?:^|[^\w$])inputs\.([A-Za-z_$][\w$]*)/g
const anyBracketRef = /(?:^|[^\w$])inputs\[(["'])([^"'\]]+)\1\]/g

const stepText = (s: StepRefs) =>
  s.type === "agentic" ? s.goal : s.type === "script" ? s.script : ""

const mappingValues = (m: unknown): string[] =>
  m && typeof m === "object" && !Array.isArray(m)
    ? Object.values(m as Record<string, unknown>).filter(
        (v): v is string => typeof v === "string"
      )
    : []

/** The state paths a step reads, outside its goal or code. */
const statePaths = (s: StepRefs): string[] => [
  ...mappingValues(s.inputMapping),
  ...(s.condition ? [s.condition.key] : []),
]

/** Whether this step reads the input called `name`. */
export function stepUsesInput(step: StepRefs, name: string): boolean {
  if (!name) return false
  const text = stepText(step)
  if (dotRef(name).test(text) || bracketRef(name).test(text)) return true
  return statePaths(step).some(
    (v) => v === `inputs.${name}` || v.startsWith(`inputs.${name}.`)
  )
}

/**
 * What changes in a step when the input it reads as `inputs.<from>` becomes
 * `inputs.<to>`. Null when that can't be done safely: code that also has the
 * name on its own may read it some other way (`const { topic } =
 * context.inputs`), so the input has to keep its name.
 */
export function renameInputRefs<S extends StepRefs>(
  step: S,
  from: string,
  to: string
): Pick<S, "goal" | "script" | "inputMapping" | "condition"> | null {
  const rename = (text: string) =>
    text
      .replace(dotRef(from), `$1inputs.${to}`)
      .replace(bracketRef(from), `$1inputs[$2${to}$2]`)
  const goal = rename(step.goal)
  const script = rename(step.script)
  if (
    step.type === "script" &&
    /\binputs\b/.test(script) &&
    new RegExp(`(^|[^\\w$])${escapeRe(from)}(?![\\w$])`).test(script)
  )
    return null
  const m = step.inputMapping
  const old = `inputs.${from}`
  const renamePath = (path: string) =>
    path === old || path.startsWith(`${old}.`)
      ? `inputs.${to}${path.slice(old.length)}`
      : path
  const inputMapping =
    m && typeof m === "object" && !Array.isArray(m)
      ? Object.fromEntries(
          Object.entries(m).map(([key, v]) => [
            key,
            typeof v === "string" ? renamePath(v) : v,
          ])
        )
      : m
  const condition = step.condition && {
    ...step.condition,
    key: renamePath(step.condition.key),
  }
  return { goal, script, inputMapping, condition } as S
}

/**
 * Names a step's goal or code reads as `inputs.<name>` that are not among
 * `declared`: a reference left behind by a removed input.
 */
export function unknownInputRefs(
  step: StepRefs,
  declared: Iterable<string>
): string[] {
  const known = new Set(declared)
  const out = new Set<string>()
  for (const m of stepText(step).matchAll(anyDotRef))
    if (!known.has(m[1])) out.add(m[1])
  for (const m of stepText(step).matchAll(anyBracketRef))
    if (!known.has(m[2])) out.add(m[2])
  for (const v of statePaths(step)) {
    const m = /^inputs\.([A-Za-z_$][\w$]*)/.exec(v)
    if (m && !known.has(m[1])) out.add(m[1])
  }
  return [...out]
}

/**
 * A stretch of goal text, or an input reference shown as the input's name.
 * `missing` marks one the workflow does not have (any more).
 */
export type GoalPiece =
  | { text: string }
  | { input: string; missing?: true }
  | { step: string }

/** An earlier step a goal may read from, by the key its result is saved as. */
export interface EarlierStep {
  outputKey?: string
  name: string
}

// Any input reference: `inputs.<name>`, `context.inputs.<name>`, or
// `inputs["<name>"]`, not preceded by an identifier character.
const anyRef =
  /(^|[^\w$])(?:context\.)?inputs(?:\.([A-Za-z_$][\w$]*)|\[(["'])([^"'\]]+)\3\])/g

/**
 * A goal as a person reads it: each `inputs.repository` becomes the input's
 * label ("Repository"), or for one that is not declared, its name in plain
 * words, marked missing when the workflow's `inputs` are known. Text around
 * the references is kept as written.
 */
export function goalPieces(
  goal: string,
  inputs?: readonly Pick<InputParam, "name" | "label">[],
  earlier: readonly EarlierStep[] = []
): GoalPiece[] {
  return withStepRefs(inputPieces(goal, inputs), earlier)
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * A reference to an earlier step's result (`gathered.pages`, or
 * `context.gathered.picks` in code) shown as that step's name. Only a dotted
 * reference counts: a key like "digest" is also an ordinary word.
 */
function withStepRefs(
  pieces: GoalPiece[],
  earlier: readonly EarlierStep[]
): GoalPiece[] {
  const named = earlier.filter((s) => s.outputKey && s.outputKey !== "inputs")
  if (!named.length) return pieces
  const byKey = new Map(named.map((s) => [s.outputKey!, s.name]))
  const ref = new RegExp(
    `(^|[^\\w$.])(?:context\\.)?(${named
      .map((s) => escapeRegExp(s.outputKey!))
      .join("|")})((?:\\.[A-Za-z_$][\\w$]*)+)`,
    "g"
  )
  return pieces.flatMap((piece): GoalPiece[] => {
    if (!("text" in piece)) return [piece]
    const out: GoalPiece[] = []
    let at = 0
    for (const m of piece.text.matchAll(ref)) {
      const start = (m.index ?? 0) + m[1].length
      if (start > at) out.push({ text: piece.text.slice(at, start) })
      out.push({ step: byKey.get(m[2]) ?? m[2] })
      at = (m.index ?? 0) + m[0].length
    }
    if (at === 0) return [piece]
    if (at < piece.text.length) out.push({ text: piece.text.slice(at) })
    return out
  })
}

function inputPieces(
  goal: string,
  inputs?: readonly Pick<InputParam, "name" | "label">[]
): GoalPiece[] {
  const byName = new Map(inputs?.map((p) => [p.name, inputLabel(p)]))
  const pieces: GoalPiece[] = []
  let at = 0
  for (const m of goal.matchAll(anyRef)) {
    const name = m[2] ?? m[4]
    const start = (m.index ?? 0) + m[1].length
    if (start > at) pieces.push({ text: goal.slice(at, start) })
    const label = byName.get(name)
    pieces.push({
      input: label ?? humanizeInputName(name),
      ...(inputs && label === undefined ? { missing: true } : {}),
    })
    at = (m.index ?? 0) + m[0].length
  }
  if (at < goal.length) pieces.push({ text: goal.slice(at) })
  return pieces
}

/** goalPieces as one line of text, for places that can only show a string. */
export function goalWithInputLabels(
  goal: string,
  inputs: readonly Pick<InputParam, "name" | "label">[] = []
): string {
  return goalPieces(goal, inputs)
    .map((p) => ("text" in p ? p.text : "input" in p ? p.input : p.step))
    .join("")
}

/**
 * The inputMapping a step needs to read `inputs.*` in its goal. With no mapping
 * the step already sees the whole run context; with one, it sees only the
 * mapped keys, so add `inputs` itself unless something already exposes it.
 */
export function exposeInputs(mapping: unknown): unknown {
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping))
    return mapping
  const m = mapping as Record<string, unknown>
  if (Object.keys(m).length === 0) return mapping
  if ("inputs" in m || Object.values(m).includes("inputs")) return mapping
  return { ...m, inputs: "inputs" }
}

/**
 * `token` inserted into `text` over the selection [start, end), with a space
 * on either side where it would otherwise run into a word. Returns the new
 * text and where the caret goes (just after the token).
 */
export function insertToken(
  text: string,
  start: number,
  end: number,
  token: string
): { text: string; caret: number } {
  const a = Math.max(0, Math.min(start, text.length))
  const b = Math.max(a, Math.min(end, text.length))
  const before = text.slice(0, a)
  const after = text.slice(b)
  const lead = before && !/\s$/.test(before) ? " " : ""
  const trail = after && !/^[\s.,;:!?)]/.test(after) ? " " : ""
  const inserted = `${lead}${token}${trail}`
  return {
    text: before + inserted + after,
    caret: before.length + lead.length + token.length,
  }
}

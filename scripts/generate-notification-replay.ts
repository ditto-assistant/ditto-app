#!/usr/bin/env bun
/** Build inert replay fixtures from the audited call sites. Never imports app
 * modules, evaluates expressions, or includes the original action callbacks.
 * Run: bun scripts/generate-notification-replay.ts
 */
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { feedbackReviewCases } from "../src/simulator/feedbackReviewCases"

type RecordEntry = {
  file: string
  line: number
  column: number
  category: string
  symbol: string
  source: string
  simulationOnly: boolean
}
type Copy = { text: string; dynamic: boolean }
type Status = "info" | "success" | "error" | "warning" | "loading"
type Entry = {
  id: string
  title: string
  description?: string
  status: Status
  retention?: "transient" | "history"
  actions?: string[]
  actionRoles?: ("primary" | "secondary")[]
  dismissible?: boolean
  kind: "toast" | "confirmation" | "dismiss"
  label: string
  source: { file: string; line: number }
  sourceCallId: string
  sourceCategory: string
  dynamic: boolean
  featured?: boolean
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const inventory = JSON.parse(
  readFileSync(
    resolve(root, "docs/design/notification-catalog/inventory.json"),
    "utf8"
  )
) as { generatedAt: string; baseCommit: string; records: RecordEntry[] }
const records = inventory.records.filter(
  (record) =>
    !record.simulationOnly &&
    [
      "toast",
      "notify-helper",
      "confirmation",
      "error-notification",
      "notification-producer",
    ].includes(record.category)
)
const sourceCache = new Map<string, ts.SourceFile>()
const sourceFile = (file: string): ts.SourceFile => {
  let result = sourceCache.get(file)
  if (!result) {
    result = ts.createSourceFile(
      file,
      readFileSync(resolve(root, file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    )
    sourceCache.set(file, result)
  }
  return result
}
const clean = (value: string): string => value.replace(/\s+/g, " ").trim()
const fixed = (text: string): Copy => ({ text, dynamic: false })
const unique = (values: Copy[]): Copy[] => {
  const seen = new Set<string>()
  return values.filter((value) => {
    const key = `${value.dynamic}:${value.text}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
const nameOf = (node: ts.Node): string =>
  ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : ""
const property = (
  node: ts.Node | undefined,
  name: string
): ts.Expression | undefined => {
  if (!node || !ts.isObjectLiteralExpression(node)) return undefined
  for (const member of node.properties) {
    if (ts.isPropertyAssignment(member) && nameOf(member.name) === name)
      return member.initializer
    if (ts.isShorthandPropertyAssignment(member) && member.name.text === name)
      return member.name
  }
  return undefined
}
const unwrap = (node: ts.Node): ts.Node => {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  )
    node = node.expression
  return node
}
const sample = (hint: string): Copy => {
  const lower = hint.toLowerCase()
  let text = "Example notification message"
  if (/error|err\b|failure|reason|rejection/.test(lower))
    text = "Example error message"
  else if (/percent|scale/.test(lower)) text = "125"
  else if (
    /count|length|number|uploaded|skipped|deleted|imported|total|cost|size|\bn\b/.test(
      lower
    )
  )
    text = "3"
  else if (/email/.test(lower)) text = "person@example.com"
  else if (/filename|path/.test(lower)) text = "Project brief.docx"
  else if (/vendor/.test(lower)) text = "ChatGPT"
  else if (/name|title|label|account|model/.test(lower)) text = "Example item"
  else if (/content|prompt|message|description/.test(lower))
    text = "Example message content"
  return { text, dynamic: true }
}
const combine = (left: Copy[], right: Copy[], separator = ""): Copy[] =>
  unique(
    left.flatMap((a) =>
      right.map((b) => ({
        text: a.text + separator + b.text,
        dynamic: a.dynamic || b.dynamic,
      }))
    )
  )

/** Only syntax with a known text representation is interpreted. Unknown values
 * become sample copy. A branch is a separate preview, never an executed test. */
function copy(node: ts.Node | undefined, hint = "message"): Copy[] {
  if (!node) return [fixed("")]
  node = unwrap(node)
  if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))
    return [fixed(node.text)]
  if (
    node.kind === ts.SyntaxKind.NullKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.TrueKeyword
  )
    return [fixed("")]
  if (ts.isConditionalExpression(node))
    return unique([...copy(node.whenTrue, hint), ...copy(node.whenFalse, hint)])
  if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.PlusToken)
      return combine(copy(node.left, hint), copy(node.right, hint))
    if (
      [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(
        node.operatorToken.kind
      )
    )
      return unique([...copy(node.left, hint), ...copy(node.right, hint)])
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
      return copy(node.right, hint)
  }
  if (ts.isTemplateExpression(node)) {
    let result = [fixed(node.head.text)]
    for (const span of node.templateSpans) {
      result = combine(result, copy(span.expression, hint))
      result = result.map((value) => ({
        ...value,
        text: value.text + span.literal.text,
      }))
    }
    return result
  }
  if (ts.isCallExpression(node)) {
    const callee = ts.isPropertyAccessExpression(node.expression)
      ? node.expression.name.text
      : nameOf(node.expression)
    if (callee === "msg") return copy(node.arguments[0], hint)
    if (callee === "t") {
      return copy(node.arguments[0], hint).map((value) => {
        let dynamic = value.dynamic
        const text = value.text.replace(
          /\{\{\s*([^{}]+?)\s*\}\}/g,
          (_, key: string) => {
            const parameter = property(node.arguments[1], key)
            const replacement = parameter
              ? copy(parameter, key)[0]
              : sample(key)
            dynamic ||= replacement.dynamic
            return replacement.text
          }
        )
        return { text, dynamic }
      })
    }
    return [sample(node.expression.getText() + " " + hint)]
  }
  if (ts.isJsxText(node)) return [fixed(clean(node.text))]
  if (ts.isJsxExpression(node)) return copy(node.expression, hint)
  if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
    let result = [fixed("")]
    for (const child of node.children)
      result = combine(result, copy(child, hint), " ")
    return result.map((value) => ({ ...value, text: clean(value.text) }))
  }
  if (ts.isJsxSelfClosingElement(node)) {
    // Icons have no text; a text-bearing component without children is unknown.
    const textAttribute = node.attributes.properties.find(
      (attribute) =>
        ts.isJsxAttribute(attribute) &&
        ["text", "value"].includes(nameOf(attribute.name))
    )
    return textAttribute && ts.isJsxAttribute(textAttribute)
      ? copy(textAttribute.initializer, hint)
      : [fixed("")]
  }
  if (ts.isArrowFunction(node) && !ts.isBlock(node.body))
    return copy(node.body, hint)
  if (ts.isArrayLiteralExpression(node))
    return node.elements.reduce<Copy[]>(
      (values, item) => combine(values, copy(item, hint), " "),
      [fixed("")]
    )
  return [sample(node.getText() + " " + hint)]
}

function callFor(record: RecordEntry): ts.CallExpression {
  const source = ts.createSourceFile(
    "entry.tsx",
    `const replay = (${record.source});`,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  const statement = source.statements[0]
  if (!statement || !ts.isVariableStatement(statement))
    throw new Error(`Invalid inventory source: ${record.file}:${record.line}`)
  const initializer = statement.declarationList.declarations[0].initializer
  const result = initializer && unwrap(initializer)
  if (!result || !ts.isCallExpression(result))
    throw new Error(`Not a call: ${record.file}:${record.line}`)
  return result
}

/** Resolve a local object passed as options without executing source code. */
function localOptions(
  value: ts.Expression | undefined,
  record: RecordEntry
): ts.Expression | undefined {
  if (!value || !ts.isIdentifier(value)) return value
  const file = sourceFile(record.file)
  let call: ts.CallExpression | undefined
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const position = file.getLineAndCharacterOfPosition(node.getStart())
      if (
        position.line + 1 === record.line &&
        position.character + 1 === record.column
      )
        call = node
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  if (!call) return value
  for (
    let scope: ts.Node | undefined = call.parent;
    scope;
    scope = scope.parent
  ) {
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue
    for (const statement of scope.statements) {
      if (
        statement.getStart() >= call.getStart() ||
        !ts.isVariableStatement(statement)
      )
        continue
      const declaration = statement.declarationList.declarations.find(
        (item) => ts.isIdentifier(item.name) && item.name.text === value.text
      )
      if (declaration?.initializer) return declaration.initializer
    }
  }
  return value
}

const entries: Entry[] = []
for (const record of records) {
  const call = callFor(record)
  const isConfirmation = record.category === "confirmation"
  const isHelper = record.category === "notify-helper"
  const isError = record.category === "error-notification"
  const isProducer = record.category === "notification-producer"
  const isDismiss = record.category === "toast" && record.symbol === "dismiss"
  const config = localOptions(
    call.arguments[
      isError ? 2 : isConfirmation || isHelper || isProducer ? 0 : 1
    ],
    record
  )
  const sourceCallId = `${record.category}:${record.file}:${record.line}:${record.column}`
  const status: Status = isError
    ? "error"
    : isConfirmation
      ? copy(property(config, "variant"))[0].text === "destructive"
        ? "error"
        : "warning"
      : isHelper || isProducer
        ? ((
            { critical: "error", warning: "warning", info: "info" } as Record<
              string,
              Status
            >
          )[copy(property(config, "severity"))[0].text] ?? "info")
        : ["success", "error", "warning", "loading"].includes(record.symbol)
          ? (record.symbol as Status)
          : "info"
  let titles = isDismiss
    ? [fixed("")]
    : copy(
        isError
          ? property(config, "operation")
          : isConfirmation || isHelper || isProducer
            ? property(config, "title")
            : call.arguments[0],
        status === "error" ? "error" : "title"
      )
  if (!isDismiss && titles.every((value) => !value.text))
    titles = [sample(isConfirmation ? "confirmation title" : "title")]
  const descriptionNode = property(
    config,
    isConfirmation ? "content" : isHelper || isProducer ? "body" : "description"
  )
  const descriptions = isError
    ? [
        {
          text: "Example error details. The recovery action depends on the actual failure.",
          dynamic: true,
        },
      ]
    : descriptionNode
      ? copy(descriptionNode, "message content")
      : [fixed("")]
  const actionNodes = isConfirmation
    ? [property(config, "confirmLabel"), property(config, "cancelLabel")]
    : [
        property(property(config, "action"), "label"),
        property(property(config, "cancel"), "label"),
      ]
  const actionCopies = actionNodes.map((node, index) =>
    node
      ? copy(node, "action label")[0]
      : fixed(isConfirmation ? (index === 0 ? "Confirm" : "Cancel") : "")
  )
  const actions = isError
    ? ["Copy details"]
    : actionCopies.map((value) => clean(value.text)).filter(Boolean)
  const actionRoles = isError
    ? ["secondary" as const]
    : actionCopies.flatMap((value, index) =>
        clean(value.text)
          ? [index === 0 ? ("primary" as const) : ("secondary" as const)]
          : []
      )
  const explicitRetention = copy(property(config, "retention"))[0].text
  const retention =
    explicitRetention === "transient" || explicitRetention === "history"
      ? explicitRetention
      : isConfirmation ||
          isHelper ||
          isError ||
          isProducer ||
          ["error", "warning", "loading"].includes(status) ||
          property(config, "important")?.kind === ts.SyntaxKind.TrueKeyword
        ? "history"
        : "transient"
  const explicitDismissible = property(config, "dismissible")
  const seen = new Set<string>()
  let variant = 0
  for (const title of titles)
    for (const description of descriptions) {
      const renderedTitle = clean(title.text)
      const renderedDescription = clean(description.text)
      const dynamic =
        isError ||
        isProducer ||
        title.dynamic ||
        description.dynamic ||
        actionCopies.some((value) => value.dynamic)
      const key = JSON.stringify([renderedTitle, renderedDescription, dynamic])
      if (seen.has(key)) continue
      seen.add(key)
      entries.push({
        id: `${sourceCallId}:${++variant}`,
        title: renderedTitle,
        ...(renderedDescription ? { description: renderedDescription } : {}),
        status,
        retention,
        ...(actions.length ? { actions, actionRoles } : {}),
        ...(explicitDismissible?.kind === ts.SyntaxKind.FalseKeyword
          ? { dismissible: false }
          : explicitDismissible?.kind === ts.SyntaxKind.TrueKeyword
            ? { dismissible: true }
            : {}),
        kind: isDismiss ? "dismiss" : isConfirmation ? "confirmation" : "toast",
        label: `${record.file}:${record.line} · ${isDismiss ? "Dismiss operation (blank step)" : isConfirmation ? "Confirmation" : isError ? "Classified error (sample classification)" : isProducer ? "Direct notification producer (sample event)" : isHelper ? "Notification helper" : `toast.${record.symbol}`} · variant ${variant}${dynamic ? " · runtime values are samples" : " · source copy"}`,
        source: { file: record.file, line: record.line },
        sourceCallId,
        sourceCategory: record.category,
        dynamic,
      })
    }
}

function findCalls(file: string, callee: string): ts.CallExpression[] {
  const result: ts.CallExpression[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText() === callee)
      result.push(node)
    ts.forEachChild(node, visit)
  }
  visit(sourceFile(file))
  return result
}
function addFeatured(
  file: string,
  node: ts.Node,
  slug: string,
  data: Pick<Entry, "title" | "status" | "dynamic"> &
    Partial<Pick<Entry, "description" | "actions" | "dismissible">>
): void {
  const line =
    sourceFile(file).getLineAndCharacterOfPosition(node.getStart()).line + 1
  const sourceCallId = `featured:${file}:${line}:${slug}`
  entries.push({
    id: sourceCallId,
    ...data,
    retention: "transient",
    kind: "toast",
    label: `${file}:${line} · ${slug}${data.dynamic ? " · runtime values are samples" : " · source copy"}`,
    source: { file, line },
    sourceCallId,
    sourceCategory: "featured-sample",
    featured: true,
  })
}

// These helper-produced paths need explicit scenarios: the generic call-site
// cannot itself reveal the clipboard or Live Mode status passed at runtime.
const pinchFile = "src/components/PinchTextScale.tsx"
const pinchCall = findCalls(pinchFile, "toast.info")[0]
addFeatured(pinchFile, pinchCall, "text-size", {
  title: copy(pinchCall.arguments[0])[0].text,
  status: "info",
  dynamic: true,
})
const clipboardFile = "src/components/BrowserSurface.tsx"
for (const [index, call] of findCalls(
  clipboardFile,
  "clipboardNotice"
).entries()) {
  const title = copy(call.arguments[0])[0]
  const options = call.arguments[2]
  const status = copy(property(options, "status"))[0].text
  const description = copy(property(options, "description"))[0]
  addFeatured(clipboardFile, call, `clipboard-outcome-${index + 1}`, {
    title: title.text,
    status: status === "error" || status === "success" ? status : "info",
    ...(description.text ? { description: description.text } : {}),
    dynamic: title.dynamic || description.dynamic,
  })
}
const assistantFile = "src/components/ArtifactsModal.tsx"
const assistantCall = findCalls(assistantFile, "toast.info").find(
  (call) => copy(call.arguments[0])[0].text === "Ditto"
)!
addFeatured(assistantFile, assistantCall, "file-assistant-reply", {
  title: "Ditto",
  description: "Example assistant reply for this file.",
  status: "info",
  actions: ["Show more", "Dismiss"],
  dynamic: true,
})

const liveFile = "src/contexts/LiveModeContext.tsx"
function switchCopy(
  functionName: string
): Map<string, { node: ts.Node; value: Copy }> {
  const result = new Map<string, { node: ts.Node; value: Copy }>()
  const declaration = sourceFile(liveFile).statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === functionName
  )
  if (!declaration || !ts.isFunctionDeclaration(declaration))
    throw new Error(`Missing ${functionName}`)
  const switchNode = declaration.body?.statements.find(ts.isSwitchStatement)
  let pending: ts.CaseClause[] = []
  for (const clause of switchNode?.caseBlock.clauses ?? []) {
    if (!ts.isCaseClause(clause)) continue
    pending.push(clause)
    const returned = clause.statements.find(ts.isReturnStatement)
    if (!returned) continue
    for (const match of pending)
      result.set(copy(match.expression)[0].text, {
        node: match,
        value: copy(returned.expression)[0],
      })
    pending = []
  }
  return result
}
const headings = switchCopy("resolutionHeading")
const descriptions = switchCopy("resolutionDescription")
for (const [state, heading] of headings) {
  const description = descriptions.get(state)?.value
  addFeatured(liveFile, heading.node, `live-mode-${state}`, {
    title: heading.value.text,
    description: description?.text,
    status:
      state === "sending" || state === "declining"
        ? "loading"
        : state === "sent"
          ? "success"
          : state === "failed"
            ? "error"
            : state === "interrupted"
              ? "warning"
              : "info",
    dynamic: heading.value.dynamic || Boolean(description?.dynamic),
  })
}
const wordFile = "src/components/DocxArtifactViewer.tsx"
const wordCall = findCalls(wordFile, "toast.loading")[0]
addFeatured(wordFile, wordCall, "word-preview", {
  title: copy(wordCall.arguments[0])[0].text,
  description: "Project brief.docx",
  status: "loading",
  dynamic: true,
  dismissible: false,
})

const productionToasts = records.filter((record) => record.category === "toast")
const payload = {
  generatedAt: new Date().toISOString(),
  inventoryGeneratedAt: inventory.generatedAt,
  baseCommit: inventory.baseCommit,
  sourceCalls: productionToasts.length,
  emittedEntries: entries.length,
  closeOnlyCalls: productionToasts.filter(
    (record) => record.symbol === "dismiss"
  ).length,
  dynamicEntries: entries.filter((entry) => entry.dynamic).length,
  helperSourceCalls: records.filter(
    (record) => record.category === "notify-helper"
  ).length,
  confirmationSourceCalls: records.filter(
    (record) => record.category === "confirmation"
  ).length,
  errorSourceCalls: records.filter(
    (record) => record.category === "error-notification"
  ).length,
  directProducerSourceCalls: records.filter(
    (record) => record.category === "notification-producer"
  ).length,
  totalSourceCalls: records.length,
  featuredEntries: entries.filter((entry) => entry.featured).length,
  coverage: {
    errors: {
      sourceCalls: records.filter(
        (record) => record.category === "error-notification"
      ).length,
      emittedEntries: entries.filter(
        (entry) => entry.sourceCategory === "error-notification"
      ).length,
    },
    directProducers: {
      sourceCalls: records.filter(
        (record) => record.category === "notification-producer"
      ).length,
      emittedEntries: entries.filter(
        (entry) => entry.sourceCategory === "notification-producer"
      ).length,
    },
    toast: {
      sourceCalls: productionToasts.length,
      emittedEntries: entries.filter(
        (entry) => entry.sourceCategory === "toast"
      ).length,
    },
    helpers: {
      sourceCalls: records.filter(
        (record) => record.category === "notify-helper"
      ).length,
      emittedEntries: entries.filter(
        (entry) => entry.sourceCategory === "notify-helper"
      ).length,
    },
    confirmations: {
      sourceCalls: records.filter(
        (record) => record.category === "confirmation"
      ).length,
      emittedEntries: entries.filter(
        (entry) => entry.sourceCategory === "confirmation"
      ).length,
    },
  },
  scope:
    "Static source replay, not live backend results. Each audited production toast, notify helper, notifyError call, direct notification producer, and confirmation has its own source identity; dismiss calls are blank steps. Known conditional copy branches expand into separate entries. Unknown runtime values use sample copy; dynamic labels identify these outside the app. notifyError rows preserve the operation title when known and sample runtime error classification; source-dependent recovery actions are not guessed. Direct producers sample backend-derived fields. Confirmation JSX is flattened to text. Actions are labels only and never execute production callbacks. The separately named presentation scenarios exercise actual components and selected lifecycle states, not every possible remote payload.",
  entries,
}
const json = JSON.stringify(payload, null, 2)
  .replace(/</g, "\\u003c")
  .replace(/\u2028/g, "\\u2028")
  .replace(/\u2029/g, "\\u2029")
writeFileSync(
  resolve(root, "docs/design/notification-catalog/replay-data.js"),
  `// Generated by scripts/generate-notification-replay.ts; inert source fixtures.\nwindow.DITTO_NOTIFICATION_REPLAY = ${json};\n`
)
writeFileSync(
  resolve(root, "docs/design/notification-catalog/review-cases.js"),
  `// Generated from src/simulator/feedbackReviewCases.ts.\nwindow.DITTO_FEEDBACK_REVIEW_CASES = ${JSON.stringify(feedbackReviewCases, null, 2).replace(/</g, "\\u003c")};\n`
)
console.log(
  JSON.stringify(
    {
      sourceCalls: payload.sourceCalls,
      emittedEntries: payload.emittedEntries,
      closeOnlyCalls: payload.closeOnlyCalls,
      dynamicEntries: payload.dynamicEntries,
      helperSourceCalls: payload.helperSourceCalls,
      confirmationSourceCalls: payload.confirmationSourceCalls,
      featuredEntries: payload.featuredEntries,
      coverage: payload.coverage,
    },
    null,
    2
  )
)

#!/usr/bin/env bun
/** Source inventory and regression guard for the shared V2 feedback surface.
 * Run with --write to refresh the catalog's JSON and browser data file.
 * Runtime data and remote/user-authored UI cannot be enumerated statically.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import ts from "typescript"

export type SurfaceRecord = {
  category: string
  file: string
  line: number
  column: number
  symbol: string
  message: string
  messageKind: "static" | "dynamic" | "none"
  literals: string[]
  source: string
  disposition: string
  simulationOnly: boolean
}

type Violation = { file: string; line: number; rule: string; source: string }
const SOURCE_EXTENSIONS = /\.[cm]?[jt]sx?$/
const SKIP_SOURCE =
  /(?:\.(?:test|spec|d)\.[cm]?[jt]sx?$|\/(?:__tests__|__snapshots__|test-fixtures)\/|\/test-setup\.)/
const TOAST_RENDERER_MODULE =
  /^(?:sonner(?:-solid)?|solid-toast|react-hot-toast|react-toastify|notistack|toastr)(?:\/|$)/
const RETIRED_OVERLAY_MODULE =
  /(?:^|\/)(?:LiquidNotificationOverlay|CardReceipts|activityIslandNotifications)(?:\.[cm]?[jt]sx?)?$/

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) return sourceFiles(path)
      return SOURCE_EXTENSIONS.test(path) && !SKIP_SOURCE.test(path)
        ? [path]
        : []
    })
    .sort()
}

function literalsIn(node: ts.Node | undefined): string[] {
  const values: string[] = []
  if (!node) return values
  const visit = (child: ts.Node): void => {
    if (ts.isStringLiteralLike(child)) values.push(child.text)
    ts.forEachChild(child, visit)
  }
  visit(node)
  return [...new Set(values)].filter(Boolean)
}

function attribute(
  node: ts.JsxOpeningLikeElement,
  name: string
): ts.JsxAttribute | undefined {
  return node.attributes.properties.find(
    (entry): entry is ts.JsxAttribute =>
      ts.isJsxAttribute(entry) && entry.name.getText() === name
  )
}

function attributeText(node: ts.JsxOpeningLikeElement, name: string): string {
  const value = attribute(node, name)?.initializer
  if (!value) return ""
  return ts.isStringLiteral(value) ? value.text : value.getText()
}

function importedName(node: ts.Node, aliases: Map<string, string>): string {
  const name = node.getText()
  return aliases.get(name) ?? name
}

function callName(node: ts.Expression, aliases: Map<string, string>): string {
  if (ts.isPropertyAccessExpression(node)) {
    return `${importedName(node.expression, aliases)}.${node.name.text}`
  }
  if (
    ts.isElementAccessExpression(node) &&
    node.argumentExpression &&
    ts.isStringLiteralLike(node.argumentExpression)
  ) {
    return `${importedName(node.expression, aliases)}.${node.argumentExpression.text}`
  }
  return importedName(node, aliases)
}

const intentionalDialogs: Record<string, string> = {
  "src/components/artifacts/DocumentAssistantSheet.tsx":
    "Sustained document and workbook editing conversation beside its source, with proposal review and draft input; contextual workspace rather than event feedback.",
  "src/components/chat-message/MessageActionSheet.tsx":
    "Phone action sheet for one chat reply, opened by a long press on that reply; the reply's own actions, rather than event feedback.",
  "src/components/modals/CameraModal.tsx":
    "Primary camera capture workspace; live camera controls stay with the image.",
  "src/components/shell/Shell.tsx":
    "Mobile app navigation drawer; part of navigation, rather than an event notification.",
  "src/components/recipes/RecipeCanvas.tsx":
    "Anchored branch/loop editor; retains the selected canvas position.",
}

/** Reviewed fixed layers that are workspaces, controls, or renderer scaffolding. */
const reviewedFixedLayers: Record<
  string,
  { category: string; disposition: string }
> = {
  "src/components/ArtifactsModal.tsx": {
    category: "primary-workspace",
    disposition:
      "Library assistant workspace pane and its close control; supports sustained document work.",
  },
  "src/components/BrowserSurface.tsx": {
    category: "primary-workspace",
    disposition:
      "Resizable remote-browser workspace, with live browser controls.",
  },
  "src/components/LiveMode.tsx": {
    category: "primary-workspace",
    disposition:
      "Live voice conversation workspace. Its action approvals use shared DialogContent.",
  },
  "src/components/automations/CodeModeDocsPanel.tsx": {
    category: "contextual-reference",
    disposition:
      "Nonmodal code reference sidebar beside the editor; deliberately allows continued editing.",
  },
  "src/components/modals/Modal.tsx": {
    category: "drawer-infrastructure",
    disposition:
      "Backdrop for the shared top drawer; does not create an independent message surface.",
  },
  "src/components/ui/dialog.tsx": {
    category: "drawer-infrastructure",
    disposition: "Shared top drawer overlay/backdrop primitive.",
  },
  "src/components/onboarding/OnboardingScreen.tsx": {
    category: "primary-workspace",
    disposition:
      "Primary account onboarding flow, rather than an event or transient prompt.",
  },
  "src/components/recipes/RecipeCanvas.tsx": {
    category: "anchored-control",
    disposition:
      "Pointer-transparent drag preview follows the canvas node under the pointer.",
  },
  "src/components/skeletons/AppSkeleton.tsx": {
    category: "loading-surface",
    disposition:
      "Application layout skeleton during initial load; reserves the workspace layout.",
  },
  "src/components/ui/loading/PageLoader.tsx": {
    category: "loading-surface",
    disposition:
      "Initial application loader before the workspace is available.",
  },
  "src/screens/MCPSettings.tsx": {
    category: "navigation-control",
    disposition: "Back to Ditto navigation control on the MCP settings route.",
  },
  "src/screens/connect/ConnectShell.tsx": {
    category: "navigation-control",
    disposition:
      "Back to Ditto navigation control on the connection setup route.",
  },
}

/**
 * A workspace exemption applies to its container, never to a receipt nested
 * inside it. These semantic predicates cover the legacy feedback branches that
 * escaped the original fixed-class guard, including absolute descendants and
 * Live Mode's non-positioned result card inside a fixed workspace.
 */
function escapedFeedback(
  node: ts.JsxOpeningLikeElement,
  file: string
): string | undefined {
  if (!/^[a-z]/.test(node.tagName.getText())) return
  const element = ts.isJsxOpeningElement(node) ? node.parent : node
  const classText =
    attributeText(node, "class") + attributeText(node, "classList")
  if (/\bv2-card-(?:chat-receipt|receipt-list)\b/.test(classText))
    return "Retired composer receipt"
  const positioned = (opening: ts.JsxOpeningLikeElement) =>
    /\b(?:fixed|absolute)\b/.test(
      attributeText(opening, "class") + attributeText(opening, "classList")
    ) ||
    /\bposition\s*:\s*["'](?:fixed|absolute)["']/.test(
      attributeText(opening, "style")
    )
  const conditions: string[] = []
  let floatingAncestor = positioned(node)
  for (let parent = element.parent; parent; parent = parent.parent) {
    if (!ts.isJsxElement(parent)) continue
    const opening = parent.openingElement
    floatingAncestor ||= positioned(opening)
    if (/^(?:Show|Match)$/.test(opening.tagName.getText()))
      conditions.push(attributeText(opening, "when"))
  }
  const ownSource = element.getText()
  const context = [ownSource, ...conditions].join("\n")
  if (
    file === "src/components/PinchTextScale.tsx" &&
    positioned(node) &&
    /textScalePercent|\bpreview\s*\(/.test(context)
  )
    return "Text-size receipt"
  if (
    file === "src/components/LiveMode.tsx" &&
    conditions.some((condition) =>
      /\bapprovalResolution\s*\(/.test(condition)
    ) &&
    /\b(?:status|alert)\b/.test(attributeText(node, "role")) &&
    /\b(?:rounded|border|shadow)(?:-|\b)/.test(classText)
  )
    return "Live Mode approval result"
  if (
    file === "src/components/BrowserSurface.tsx" &&
    positioned(node) &&
    /\bclipboardStatus\s*\(/.test(context)
  )
    return "Remote-browser clipboard receipt"
  if (
    file === "src/components/DocxArtifactViewer.tsx" &&
    positioned(node) &&
    /\bisUpdating\s*\(|Updating (?:Word )?preview/.test(context)
  )
    return "Word-preview update receipt"
  if (
    file === "src/components/ArtifactsModal.tsx" &&
    floatingAncestor &&
    /\brounded(?:-|\b)/.test(classText) &&
    /\b(?:bg-card|shadow)(?:-|\b)/.test(classText) &&
    /\blastAssistantMessage\b/.test(ownSource) &&
    conditions.some(
      (condition) =>
        /\bhasUnread\b/.test(condition) &&
        /\blastAssistantMessage\b/.test(condition)
    )
  )
    return "Unread file-assistant notification"
}

export function inspectSource(
  source: ts.SourceFile,
  checker?: ts.TypeChecker
): { records: SurfaceRecord[]; violations: Violation[] } {
  const file = relative(process.cwd(), source.fileName).replaceAll("\\", "/")
  const aliases = new Map<string, string>()
  const imports = new Map<string, string>()
  const records: SurfaceRecord[] = []
  const violations: Violation[] = []
  const simulationOnly = file.startsWith("src/simulator/")
  const location = (node: ts.Node) => {
    const pos = source.getLineAndCharacterOfPosition(node.getStart(source))
    return { file, line: pos.line + 1, column: pos.character + 1 }
  }
  const violation = (node: ts.Node, rule: string) => {
    violations.push({
      ...location(node),
      rule,
      source: node.getText(source).slice(0, 600),
    })
  }
  const record = (
    node: ts.Node,
    category: string,
    symbol: string,
    messageNode: ts.Node | undefined,
    disposition: string
  ) => {
    const literals = literalsIn(messageNode)
    const messageKind = !messageNode
      ? "none"
      : ts.isStringLiteralLike(messageNode)
        ? "static"
        : "dynamic"
    records.push({
      ...location(node),
      category,
      symbol,
      message: messageNode
        ? ts.isStringLiteralLike(messageNode)
          ? messageNode.text
          : messageNode.getText(source)
        : "",
      messageKind,
      literals,
      source: node.getText(source),
      disposition,
      simulationOnly,
    })
  }

  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.moduleSpecifier &&
      ts.isStringLiteralLike(statement.moduleSpecifier) &&
      RETIRED_OVERLAY_MODULE.test(statement.moduleSpecifier.text)
    )
      violation(
        statement,
        "Retired notification renderers and stores must not be re-exported."
      )
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    )
      continue
    const module = statement.moduleSpecifier.text
    const clause = statement.importClause
    if (clause?.name) {
      aliases.set(clause.name.text, clause.name.text)
      imports.set(clause.name.text, module)
    }
    if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const binding of clause.namedBindings.elements) {
        aliases.set(
          binding.name.text,
          binding.propertyName?.text ?? binding.name.text
        )
        imports.set(binding.name.text, module)
      }
    }
    if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
      aliases.set(
        clause.namedBindings.name.text,
        clause.namedBindings.name.text
      )
      imports.set(clause.namedBindings.name.text, module)
    }
    const runtimeImport =
      !clause ||
      (!clause.isTypeOnly &&
        (!!clause.name ||
          !clause.namedBindings ||
          ts.isNamespaceImport(clause.namedBindings) ||
          clause.namedBindings.elements.some((binding) => !binding.isTypeOnly)))
    if (TOAST_RENDERER_MODULE.test(module) && runtimeImport)
      violation(
        statement,
        "Third-party toast imports bypass the top drawer; import from @/lib/toast."
      )
    if (RETIRED_OVERLAY_MODULE.test(module) && runtimeImport)
      violation(
        statement,
        "Retired notification renderers and stores must not be imported; use AppToaster."
      )
  }
  // Preserve aliases from the confirmation hook's destructured API.
  const bindings = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      callName(node.initializer.expression, aliases) === "useConfirmationDialog"
    ) {
      for (const element of node.name.elements) {
        aliases.set(
          element.name.getText(),
          element.propertyName?.getText() ?? element.name.getText()
        )
      }
    }
    ts.forEachChild(node, bindings)
  }
  bindings(source)

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const name = callName(node.expression, aliases)
      const first = node.arguments[0]
      if (
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          name === "require") &&
        first &&
        ts.isStringLiteralLike(first) &&
        TOAST_RENDERER_MODULE.test(first.text)
      ) {
        violation(
          node,
          "Dynamic third-party toast imports bypass the top drawer."
        )
      }
      if (
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          name === "require") &&
        first &&
        ts.isStringLiteralLike(first) &&
        RETIRED_OVERLAY_MODULE.test(first.text)
      )
        violation(
          node,
          "Retired notification renderers and stores must not be loaded dynamically."
        )
      const nativeGlobal =
        /^(?:window|globalThis|self)\.(?:alert|confirm|prompt)$/.test(name)
      const nativeBare =
        /^(?:alert|confirm|prompt)$/.test(name) &&
        (!checker || !checker.getSymbolAtLocation(node.expression))
      if (nativeGlobal || nativeBare)
        violation(
          node,
          "Native alert/confirm/prompt bypasses the shared top drawer; use the confirmation provider."
        )
      if (/^toast(?:\.[A-Za-z]+)?$/.test(name)) {
        const operation = name === "toast" ? "message" : name.slice(6)
        if (operation === "custom")
          violation(
            node,
            "Custom toast JSX bypasses the shared V2 presentation; use a standard toast message, description and actions."
          )
        record(
          node,
          "toast",
          operation,
          first,
          operation === "dismiss"
            ? "Dismisses an existing drawer receipt; no new surface."
            : "Shared V2 notification/top drawer through @/lib/toast."
        )
        if (operation === "promise" && node.arguments[1]) {
          record(
            node.arguments[1],
            "promise-states",
            operation,
            node.arguments[1],
            "Loading/success/error copy from one stable notification."
          )
        }
      } else if (name === "notifyError") {
        record(
          node,
          "error-notification",
          name,
          node.arguments[2],
          "Classified error through the shared error inbox; operation copy is static where known and backend classification is runtime data."
        )
      } else if (name === "notify") {
        record(
          node,
          "notify-helper",
          name,
          first,
          "Shared adapter; retention decides receipt-only or history."
        )
      } else if (name === "upsertNotification") {
        record(
          node,
          "notification-producer",
          name,
          first,
          "Direct V2 inbox event; source may derive many runtime conditions."
        )
      } else if (
        /^(?:showConfirmationDialog|requestConfirmation)$/.test(name) ||
        /\.(?:showConfirmationDialog|requestConfirmation)$/.test(name)
      ) {
        record(
          node,
          "confirmation",
          name,
          first,
          "Shared confirmation provider in the top drawer; original confirm/cancel callbacks preserved."
        )
      }
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = importedName(node.tagName, aliases)
      const localName = node.tagName.getText()
      const module = imports.get(localName) ?? ""
      const role = attributeText(node, "role")
      const roleValues = literalsIn(attribute(node, "role")?.initializer)
      const dialogRole =
        role === "dialog" ||
        role === "alertdialog" ||
        roleValues.some(
          (value) => value === "dialog" || value === "alertdialog"
        )
      const classText =
        attributeText(node, "class") + attributeText(node, "classList")
      const label =
        attribute(node, "aria-label")?.initializer ??
        attribute(node, "title")?.initializer
      if (
        /^(?:Toaster|ToastContainer|SnackbarProvider)$/.test(name) ||
        TOAST_RENDERER_MODULE.test(module)
      )
        violation(
          node,
          "A third-party toast renderer bypasses the shared top drawer host."
        )
      if (
        /^(?:LiquidNotificationOverlay|CardReceipts)$/.test(name) ||
        RETIRED_OVERLAY_MODULE.test(module)
      )
        violation(node, "Retired notification renderers must not be mounted.")
      const escaped = escapedFeedback(node, file)
      if (escaped) {
        record(
          node,
          "legacy-floating-feedback",
          name,
          label,
          `${escaped}: route through @/lib/toast and the shared top drawer.`
        )
        violation(
          node,
          `${escaped} bypasses the shared top drawer inside its workspace.`
        )
      } else if (name === "DialogContent" || name === "AlertDialogContent") {
        record(
          node,
          "shared-dialog",
          name,
          label,
          "Shared DialogContent top drawer, with accessible modal interaction."
        )
      } else if (name === "Modal" && /(?:^|\/)Modal$/.test(module)) {
        const centered = attribute(node, "fixedCentered")
        const id = attributeText(node, "id")
        const drawer =
          (centered && centered.initializer?.getText() !== "{false}") ||
          /ModalId\.(?:newAgent|newThread)/.test(id)
        record(
          node,
          drawer ? "legacy-drawer" : "primary-workspace",
          name,
          label,
          drawer
            ? "Legacy Modal configured as top drawer."
            : "Primary resizable content workspace; transient fixedCentered children use the drawer."
        )
      } else if (
        /PopoverContent|DropdownMenuContent|ContextMenuContent|ComboboxContent|TooltipContent|SelectContent|(?:Popover|Menu|Combobox|Tooltip|Select)\.Content/.test(
          name
        )
      ) {
        record(
          node,
          "anchored-control",
          name,
          label,
          "Anchored menu, selector, editor control, autocomplete or help; retains its local control context."
        )
      } else if (
        name === "dialog" ||
        dialogRole ||
        classText.includes("top-drawer-dialog") ||
        // Kobalte's dialog content primitive, imported directly.
        (name === "Content" && module === "@kobalte/core/dialog")
      ) {
        const disposition = intentionalDialogs[file]
        const isDrawer =
          classText.includes("top-drawer") ||
          file === "src/components/ui/dialog.tsx"
        const category = disposition
          ? "intentional-contextual-surface"
          : isDrawer
            ? "custom-top-drawer"
            : simulationOnly
              ? "simulator-dialog"
              : "custom-dialog-review"
        record(
          node,
          category,
          name,
          label,
          disposition ??
            (isDrawer
              ? "Custom form/detail mounted in the shared top drawer."
              : "Explicit dialog surface; inspect its owning implementation and migration disposition.")
        )
        if (!disposition && !isDrawer && !simulationOnly)
          violation(
            node,
            "Unreviewed dialog surface: use shared DialogContent/top drawer or document its contextual workspace role."
          )
      } else if (role === "alert" || attribute(node, "aria-invalid")) {
        record(
          node,
          "inline-feedback",
          name,
          label ?? attribute(node, "aria-invalid")?.initializer,
          "Contextual error, validation or live status remains associated with its field/content; notification host role=alert is also recorded here."
        )
      } else if (
        /\bfixed\b/.test(classText) &&
        /\b(?:inset|top|bottom|z)-/.test(classText)
      ) {
        const reviewed = reviewedFixedLayers[file]
        record(
          node,
          reviewed?.category ?? "fixed-layer-review",
          name,
          label,
          reviewed?.disposition ??
            "Unclassified fixed layer; must be reviewed before acceptance."
        )
        if (!reviewed && !simulationOnly)
          violation(
            node,
            "Unreviewed fixed layer: route transient UI through the top drawer or document its workspace/control role."
          )
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { records, violations }
}

export function buildNotificationInventory() {
  const paths = sourceFiles(resolve("src"))
  const program = ts.createProgram(paths, {
    allowJs: true,
    noResolve: true,
    noLib: true,
    types: [],
    jsx: ts.JsxEmit.Preserve,
  })
  const checker = program.getTypeChecker()
  const results = paths.map((path) =>
    inspectSource(program.getSourceFile(path)!, checker)
  )
  const records = results.flatMap((result) => result.records)
  const violations = results.flatMap((result) => result.violations)
  const counts: Record<string, number> = {}
  const toastMethods: Record<string, number> = {}
  for (const entry of records) {
    if (entry.simulationOnly) continue
    counts[entry.category] = (counts[entry.category] ?? 0) + 1
    if (entry.category === "toast")
      toastMethods[entry.symbol] = (toastMethods[entry.symbol] ?? 0) + 1
  }
  const versionDirectory = resolve("src/components/WhatsNew/versions")
  const releaseFiles = readdirSync(versionDirectory)
    .filter((name) => /^V\d.*\.tsx$/.test(name))
    .sort()
  const releases = releaseFiles.map((name) => {
    const content = readFileSync(join(versionDirectory, name), "utf8")
    return {
      file: `src/components/WhatsNew/versions/${name}`,
      version: name.slice(1, -4).replaceAll("_", "."),
      features: [...content.matchAll(/type: "(?:new|improved|fixed)"/g)].length,
      sharedRenderer: content.includes("VersionSection"),
      decorativeEmoji: /\p{Extended_Pictographic}/u.test(content),
    }
  })
  for (const release of releases) {
    if (!release.sharedRenderer || release.decorativeEmoji)
      violations.push({
        file: release.file,
        line: 1,
        rule: "Release notes must use the shared renderer and contain no decorative emoji.",
        source: release.version,
      })
  }
  const template = readFileSync(
    join(versionDirectory, "VersionTemplate.tsx"),
    "utf8"
  )
  if (/\p{Extended_Pictographic}/u.test(template))
    violations.push({
      file: "src/components/WhatsNew/versions/VersionTemplate.tsx",
      line: 1,
      rule: "The shared release-note renderer must not add decorative emoji.",
      source: "VersionTemplate",
    })
  let baseCommit = "unknown"
  try {
    baseCommit = execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim()
  } catch {
    /* Standalone source exports can omit Git. */
  }
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    baseCommit,
    sourceRoot: ".",
    sourceFiles: paths.length,
    counts,
    toastMethods,
    toastFiles: new Set(
      records
        .filter((entry) => entry.category === "toast" && !entry.simulationOnly)
        .map((entry) => entry.file)
    ).size,
    releaseSummary: {
      versions: releases.length,
      features: releases.reduce((sum, release) => sum + release.features, 0),
      sharedRenderer: releases.every((release) => release.sharedRenderer),
      decorativeEmoji: releases.some((release) => release.decorativeEmoji),
    },
    scope:
      "Static AST inventory of application source. Tests and declaration files excluded; simulator rows tagged separately. Dynamic copy is shown as source expressions. This does not claim every runtime branch or remote/user-authored payload was physically triggered.",
    records,
    releases,
    violations,
  }
}

function verifyGuardFixtures(): void {
  const fixtures: {
    name: string
    code: string
    blocked: boolean
    file?: string
  }[] = [
    {
      name: "runtime import",
      code: 'import { toast } from "sonner-solid"',
      blocked: true,
    },
    {
      name: "type-only import",
      code: 'import type { ExternalToast } from "sonner-solid"',
      blocked: false,
    },
    {
      name: "named type-only import",
      code: 'import { type ExternalToast } from "sonner-solid"',
      blocked: false,
    },
    {
      name: "dynamic import",
      code: 'void import("sonner-solid")',
      blocked: true,
    },
    {
      name: "custom toast renderer",
      code: 'import { toast } from "@/lib/toast"; toast.custom(() => <div class="bg-red-500">Failed</div>)',
      blocked: true,
    },
    {
      name: "custom toast imported alias",
      code: 'import { toast as feedback } from "@/lib/toast"; feedback.custom(() => <div>Saved</div>)',
      blocked: true,
    },
    {
      name: "custom toast indexed method",
      code: 'import { toast as feedback } from "@/lib/toast"; feedback["custom"](() => <div>Saved</div>)',
      blocked: true,
    },
    {
      name: "custom toast text is not an invocation",
      code: 'import { toast } from "@/lib/toast"; toast.info("Do not call toast.custom()")',
      blocked: false,
    },
    { name: "native global", code: 'window.confirm("Delete?")', blocked: true },
    {
      name: "native indexed global",
      code: 'window["alert"]("Failed")',
      blocked: true,
    },
    { name: "native bare", code: 'alert("Failed")', blocked: true },
    {
      name: "local confirm signal",
      code: 'const confirm = () => "password"; confirm()',
      blocked: false,
    },
    {
      name: "beforeunload browser prompt",
      code: 'window.addEventListener("beforeunload", event => { event.preventDefault(); event.returnValue = "" })',
      blocked: false,
    },
    {
      name: "literal user code",
      code: `const markdown = 'Use alert("hello") in your example'`,
      blocked: false,
    },
    {
      name: "Toaster alias",
      code: 'import { Toaster as OldHost } from "sonner-solid"; <OldHost />',
      blocked: true,
    },
    {
      name: "retired overlay static import",
      code: 'import Old from "@/components/shell/LiquidNotificationOverlay"; <Old />',
      blocked: true,
    },
    {
      name: "retired overlay dynamic import",
      code: 'void import("@/components/shell/LiquidNotificationOverlay")',
      blocked: true,
    },
    {
      name: "retired overlay require",
      code: 'const old = require("./LiquidNotificationOverlay")',
      blocked: true,
    },
    {
      name: "retired overlay re-export",
      code: 'export { default as Old } from "./LiquidNotificationOverlay"',
      blocked: true,
    },
    {
      name: "retired overlay mount",
      code: "<LiquidNotificationOverlay />",
      blocked: true,
    },
    {
      name: "retired receipt aliased mount",
      code: 'import { CardReceipts as Results } from "@/components/notifications/CardReceipts"; <Results />',
      blocked: true,
    },
    {
      name: "retired receipt dynamic import",
      code: 'void import("@/components/notifications/CardReceipts")',
      blocked: true,
    },
    {
      name: "retired receipt require",
      code: 'const receipts = require("./CardReceipts")',
      blocked: true,
    },
    {
      name: "retired receipt re-export",
      code: 'export { CardReceipts as Results } from "./CardReceipts"',
      blocked: true,
    },
    {
      name: "retired receipt mount",
      code: "<CardReceipts />",
      blocked: true,
    },
    {
      name: "handwritten composer receipt",
      code: '<div class="v2-card-receipt-list"><button class="v2-card-chat-receipt">Sent to Ditto</button></div>',
      blocked: true,
    },
    {
      name: "retired island store import",
      code: 'import { enqueueActivityIslandNotification as enqueue } from "@/lib/activityIslandNotifications"; enqueue({})',
      blocked: true,
    },
    {
      name: "third-party toast renderer",
      code: 'import { ToastContainer as Messages } from "react-toastify"; <Messages />',
      blocked: true,
    },
    {
      name: "third-party toast dynamic import",
      code: 'void import("solid-toast")',
      blocked: true,
    },
    {
      name: "third-party snackbar renderer",
      code: 'import { SnackbarProvider as Messages } from "notistack"; <Messages />',
      blocked: true,
    },
    {
      name: "pinch receipt outside drawer",
      file: "src/components/PinchTextScale.tsx",
      code: '<Show when={preview()}>{scale => <div class="fixed inset-x-0 top-4"><div class="rounded-full bg-foreground">{textScalePercent(scale())}%</div></div>}</Show>',
      blocked: true,
    },
    {
      name: "live approval result inside workspace",
      file: "src/components/LiveMode.tsx",
      code: '<div class="fixed inset-0"><Show when={liveMode.approvalResolution()}>{resolution => <div role={resolution().status === "failed" ? "alert" : "status"} class="rounded-lg border bg-card shadow-lg">{resolutionHeading(resolution())}</div>}</Show></div>',
      blocked: true,
    },
    {
      name: "live persistent recovery panel",
      file: "src/components/LiveMode.tsx",
      code: '<div class="fixed inset-0"><Show when={liveMode.state() === "resume_unavailable"}><div role="alert" class="rounded-lg border bg-card">This call could not be resumed<button>Start new call</button></div></Show></div>',
      blocked: false,
    },
    {
      name: "browser absolute clipboard notice",
      file: "src/components/BrowserSurface.tsx",
      code: '<section class="fixed inset-0"><Show when={!minimized() && clipboardStatus()}><div role="status" class="absolute bottom-2 left-2 rounded-md bg-background">{clipboardStatus()}</div></Show></section>',
      blocked: true,
    },
    {
      name: "browser persistent connection error",
      file: "src/components/BrowserSurface.tsx",
      code: '<section class="fixed inset-0"><div role="alert">Could not connect<button>Try again</button></div><iframe /></section>',
      blocked: false,
    },
    {
      name: "word absolute updating notice",
      file: "src/components/DocxArtifactViewer.tsx",
      code: '<Show when={isUpdating()}><div class="absolute right-3 top-3 rounded-md bg-background">Updating Word preview</div></Show>',
      blocked: true,
    },
    {
      name: "word initial loading content",
      file: "src/components/DocxArtifactViewer.tsx",
      code: '<div role="status" class="flex h-full">Loading Word preview</div>',
      blocked: false,
    },
    {
      name: "file assistant unread notification inside workspace",
      file: "src/components/ArtifactsModal.tsx",
      code: '<div class="absolute inset-x-0 bottom-4"><Show when={props.hasUnread && props.lastAssistantMessage && !props.pending}><div class="mx-auto rounded-xl border bg-card shadow-xl"><p>{props.lastAssistantMessage}</p><button>Show more</button></div></Show></div>',
      blocked: true,
    },
    {
      name: "file assistant edit control with unread dot",
      file: "src/components/ArtifactsModal.tsx",
      code: '<div class="absolute inset-x-0 bottom-4"><button aria-label={props.hasUnread ? "Unread reply" : "Edit file"}>Edit<Show when={props.hasUnread}><span class="rounded-full bg-current" /></Show></button></div>',
      blocked: false,
    },
    {
      name: "anchored menu",
      file: "src/components/ArtifactsModal.tsx",
      code: "<PopoverContent><button>Copy</button></PopoverContent>",
      blocked: false,
    },
    {
      name: "inline field validation",
      file: "src/components/LiveMode.tsx",
      code: '<label>Name<input aria-invalid="true" /><span role="alert">A name is required</span></label>',
      blocked: false,
    },
  ]
  for (const fixture of fixtures) {
    const path = resolve(fixture.file ?? "src/notification-guard-fixture.tsx")
    const source = ts.createSourceFile(
      path,
      fixture.code,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    )
    const host = ts.createCompilerHost({ noLib: true, noResolve: true })
    host.getSourceFile = (name) => (name === path ? source : undefined)
    const program = ts.createProgram(
      [path],
      { noLib: true, noResolve: true, jsx: ts.JsxEmit.Preserve },
      host
    )
    const result = inspectSource(source, program.getTypeChecker())
    if (result.violations.length > 0 !== fixture.blocked)
      throw new Error(`Notification guard fixture failed: ${fixture.name}`)
  }
  const aliased = ts.createSourceFile(
    resolve("src/notification-guard-alias.tsx"),
    'import { toast as feedback } from "@/lib/toast"; import { DialogContent as Sheet } from "@/components/ui/dialog"; feedback.success("Saved"); <Sheet />',
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  const aliases = inspectSource(aliased).records
  if (
    !aliases.some(
      (entry) => entry.category === "toast" && entry.message === "Saved"
    ) ||
    !aliases.some((entry) => entry.category === "shared-dialog")
  )
    throw new Error("Notification guard must follow import aliases")
  console.log(`Notification guard fixtures: ${fixtures.length + 1} passed`)
}

if (import.meta.main) {
  verifyGuardFixtures()
  const inventory = buildNotificationInventory()
  if (process.argv.includes("--write")) {
    const output = resolve("docs/design/notification-catalog/inventory.json")
    mkdirSync(dirname(output), { recursive: true })
    const json = JSON.stringify(inventory, null, 2)
    writeFileSync(output, `${json}\n`)
    writeFileSync(
      resolve("docs/design/notification-catalog/inventory.js"),
      `window.DITTO_NOTIFICATION_INVENTORY = ${json.replaceAll("<", "\\u003c")};\n`
    )
    console.log(`Wrote ${relative(process.cwd(), output)}`)
  }
  console.log(
    JSON.stringify(
      {
        sourceFiles: inventory.sourceFiles,
        counts: inventory.counts,
        toastMethods: inventory.toastMethods,
        toastFiles: inventory.toastFiles,
        releaseNotes: inventory.releaseSummary,
        violations: inventory.violations.length,
      },
      null,
      2
    )
  )
  for (const violation of inventory.violations)
    console.error(`${violation.file}:${violation.line} ${violation.rule}`)
  if (inventory.violations.length) process.exitCode = 1
}

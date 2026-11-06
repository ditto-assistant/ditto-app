#!/usr/bin/env bun
/**
 * One scroll writer for the chat feed (DITTO-2108).
 *
 * `src/lib/chat/scrollController.ts` is the only code allowed to move the
 * feed (`.messages-scroll-view`). Every other programmatic scroll write in
 * `src/` must be listed in ALLOWED below with the scroller it moves and why
 * that scroller is not the feed. The check fails on:
 *
 *   - a scroll write that is not listed (a new writer, or a moved one);
 *   - a listed writer that no longer exists (keep the inventory honest);
 *   - any `scrollIntoView` in a file that renders feed rows, because scrolling
 *     a row into view scrolls the feed itself;
 *   - any write naming the feed's selector outside the controller;
 *   - any `focus()` in a file that renders feed rows without
 *     `{ preventScroll: true }`: focusing a node scrolls every scroller
 *     around it into view, the feed included. Move focus with preventScroll
 *     and ask the controller (revealElement) when the node must be seen.
 *
 * A scroll write is `x.scrollTop = / += / -=`, or a call to `x.scrollTo(`,
 * `x.scrollBy(`, `x.scroll(`, `x.scrollIntoView(` or
 * `x.scrollIntoViewIfNeeded(`. Entries match on file, kind and the receiver's
 * source text, not line numbers, so unrelated edits do not churn the list.
 *
 * Run: bun scripts/check-feed-scroll-writers.ts [--list]
 *   --list prints every write site found, for updating ALLOWED.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import ts from "typescript"

type Kind =
  | "scrollTop="
  | "scrollTo"
  | "scrollBy"
  | "scroll"
  | "scrollIntoView"
  | "scrollIntoViewIfNeeded"
  | "focus"

export type WriteSite = {
  file: string
  line: number
  kind: Kind
  receiver: string
}

type Allowed = {
  file: string
  kind: Kind
  /** The receiver's source text, or its start when `prefix` is set. */
  receiver: string
  prefix?: boolean
  /** What this moves, and why it is not the chat feed. */
  reason: string
}

const ROOT = resolve(import.meta.dir, "..")
const SOURCE_DIR = join(ROOT, "src")
const OWNER = "src/lib/chat/scrollController.ts"
const FEED_SELECTOR = "messages-scroll-view"
const SOURCE_EXTENSIONS = /\.[cm]?[jt]sx?$/
const SKIP_SOURCE =
  /(?:\.(?:test|spec|d)\.[cm]?[jt]sx?$|\/(?:__tests__|__snapshots__|test-fixtures)\/|\/test-setup\.)/
/** Files that render the feed or its rows: scrollIntoView here scrolls the feed. */
const FEED_ROW_FILES =
  /^src\/components\/(?:ChatFeed\.tsx|chat\/|chat-message\/)|^src\/lib\/chat\//

const CALL_KINDS = new Set<Kind>([
  "scrollTo",
  "scrollBy",
  "scroll",
  "scrollIntoView",
  "scrollIntoViewIfNeeded",
])

export const ALLOWED: Allowed[] = [
  // Inner scrollers inside a feed row. They move their own box, not the feed.
  {
    file: "src/components/chat-message/MessagePartsRenderer.tsx",
    kind: "scrollTop=",
    receiver: "box",
    reason: "a tool-details box following its own streaming tail",
  },
  {
    file: "src/components/chat-message/TraceNavigator.tsx",
    kind: "scrollTop=",
    receiver: "rows",
    reason: "the trace navigator's own row list, reset on page change",
  },
  {
    file: "src/components/chat-message/ImageCarousel.tsx",
    kind: "scrollTo",
    receiver: "containerRef",
    reason: "a horizontal image carousel inside a message",
  },
  {
    file: "src/components/chat/ThreadCompactionGhost.tsx",
    kind: "scrollTop=",
    receiver: "summaryBody",
    reason: "the compaction summary's own body",
  },
  {
    file: "src/components/modals/ModelSwitchModal.tsx",
    kind: "scrollIntoView",
    receiver: "document.getElementById(keyboardFamilyId(index))",
    reason: "the keyboard-selected model family inside the model picker list",
  },
  // Background restore after a modal closes. It skips the feed explicitly.
  {
    file: "src/lib/modal-accessibility.ts",
    kind: "scrollTop=",
    receiver: "element",
    reason: "restores background scrollers after a modal; excludes the feed",
  },
  // Simulator-only DevTools probes. They stand in for a user's finger and are
  // how the harness proves the controller yields to a touch.
  {
    file: "src/simulator/simulatorScrollProbe.ts",
    kind: "scrollTop=",
    receiver: "el",
    reason: "simulator probe: simulated user scrolls of the feed",
  },
  // Other surfaces with their own scrollers.
  {
    file: "src/components/shell/ConnectorChatSurface.tsx",
    kind: "scrollTop=",
    receiver: "anchor.scroller",
    reason: "the connector transcript, a separate scroller from the feed",
  },
  {
    file: "src/components/shell/ConnectorChatSurface.tsx",
    kind: "scrollTop=",
    receiver: "scrollRef",
    reason: "the connector transcript, a separate scroller from the feed",
  },
  {
    file: "src/components/shell/ConnectorChatSurface.tsx",
    kind: "scrollIntoView",
    receiver: "row",
    reason: "a connector transcript row, not a feed row",
  },
  {
    file: "src/components/shell/connectorScrollMemory.ts",
    kind: "scrollTop=",
    receiver: "scroller",
    reason: "the connector transcript's saved reading position",
  },
  {
    file: "src/components/LiveMode.tsx",
    kind: "scrollTop=",
    receiver: "transcriptRef",
    reason: "Live mode's own transcript",
  },
  {
    file: "src/components/LiveMode.tsx",
    kind: "scrollTop=",
    receiver: "notesRef",
    reason: "Live mode's notes panel",
  },
  {
    file: "src/components/LiveMode.tsx",
    kind: "scrollTop=",
    receiver: "transcriptContainerRef",
    reason: "Live mode's own transcript",
  },
  {
    file: "src/lib/scroll-reset-guard.ts",
    kind: "scrollTop=",
    receiver: "el",
    reason: "data-scroll-reset-guard lists (the model list); not the feed",
  },
  {
    file: "src/lib/scroll-reset-guard.ts",
    kind: "scrollTop=",
    receiver: "element",
    reason: "data-scroll-reset-guard lists (the model list); not the feed",
  },
  {
    file: "src/lib/preserveScroll.ts",
    kind: "scrollTop=",
    receiver: "sp",
    reason: "recipe and automation forms' own scroll parent",
  },
  {
    file: "src/catalog/catalog.tsx",
    kind: "scrollTop=",
    receiver: 'root.querySelector("main")!',
    reason: "the component catalog page",
  },
  {
    file: "src/catalog/catalog.tsx",
    kind: "scrollTop=",
    receiver: "parent",
    reason: "the component catalog page",
  },
  {
    file: "src/components/files/DocumentWorkspace.tsx",
    kind: "scrollTop=",
    receiver: "scrollOwner",
    reason: "the document workspace",
  },
  {
    file: "src/components/files/FilesSurface.tsx",
    kind: "scrollBy",
    receiver: "folderGrid",
    reason: "the files surface folder grid",
  },
  {
    file: "src/components/ArtifactsModal.tsx",
    kind: "scrollTop=",
    receiver: "listScrollRef",
    reason: "the artifacts list",
  },
  {
    file: "src/components/ArtifactsModal.tsx",
    kind: "scrollTop=",
    receiver: "el",
    reason: "an artifacts modal panel",
  },
  {
    file: "src/components/artifacts/DocumentAssistantSheet.tsx",
    kind: "scrollTop=",
    receiver: "conversation",
    reason: "the document assistant's own conversation",
  },
  {
    file: "src/components/artifacts/documentEditorEngine.ts",
    kind: "scrollTop=",
    receiver: "scrollOwner",
    reason: "the document editor",
  },
  {
    file: "src/components/artifacts/documentEditorEngine.ts",
    kind: "scrollIntoView",
    receiver: "transaction",
    reason: "a ProseMirror transaction, not a DOM scroll",
  },
  {
    file: "src/components/artifacts/documentEditorEngine.ts",
    kind: "scrollIntoView",
    receiver: "view.state.tr.replaceSelection(",
    prefix: true,
    reason: "a ProseMirror transaction, not a DOM scroll",
  },
  {
    file: "src/components/artifacts/createMarkdownEditorTools.ts",
    kind: "scrollTop=",
    receiver: "element",
    reason: "the markdown editor",
  },
  {
    file: "src/components/agent-tasks/AgentEventLog.tsx",
    kind: "scrollTo",
    receiver: "containerRef",
    reason: "the agent task event log",
  },
  {
    file: "src/components/agent-tasks/AgentJobsList.tsx",
    kind: "scrollTo",
    receiver: "scrollParent",
    reason: "the agent jobs list",
  },
  {
    file: "src/components/memories/AboutYouView.tsx",
    kind: "scrollIntoView",
    receiver: "document.getElementById(topicSectionId(group.topic.key))",
    reason: "the About you page",
  },
  {
    file: "src/components/modals/Settings/Settings.tsx",
    kind: "scrollTop=",
    receiver: "element",
    reason: "Settings panels",
  },
  {
    file: "src/components/modals/Settings/Settings.tsx",
    kind: "scrollTop=",
    receiver: "root",
    reason: "Settings panels",
  },
  {
    file: "src/components/modals/Settings/MobileSettingsSections.tsx",
    kind: "scrollTop=",
    receiver: "container",
    reason: "the mobile Settings section list",
  },
  {
    file: "src/components/modals/Settings/PreferencesTabContent.tsx",
    kind: "scrollTop=",
    receiver: "anchor.scroll",
    reason: "the Preferences tab",
  },
  {
    file: "src/components/modals/Settings/APIKeysTabContent.tsx",
    kind: "scrollIntoView",
    receiver: 'detailHeading?.closest(".usage-provider-disclosure")',
    reason: "the API keys tab",
  },
  {
    file: "src/components/QuickSearch.tsx",
    kind: "scrollIntoView",
    receiver: "selectedElement",
    reason: "the quick search result list",
  },
  {
    file: "src/components/RepoMentionPopover.tsx",
    kind: "scrollTop=",
    receiver: "listbox",
    reason: "the repository mention popover list",
  },
  {
    file: "src/components/shell/ContextRightPane.tsx",
    kind: "scrollTop=",
    receiver: "overviewRef",
    reason: "the context right pane",
  },
  {
    file: "src/components/code/CodeSurface.tsx",
    kind: "scrollTo",
    receiver: "mainScroller",
    reason: "the Code surface",
  },
  {
    file: "src/components/workflows/WorkflowsSurface.tsx",
    kind: "scrollIntoView",
    receiver: "editorAnchor()",
    reason: "the workflows editor",
  },
  {
    file: "src/components/workbook/WorkbookEditor.tsx",
    kind: "scrollIntoView",
    receiver:
      'document.querySelector<HTMLElement>(".workbook-grid .is-selected")',
    reason: "the workbook grid",
  },
  {
    file: "src/components/apps/AppCatalog.tsx",
    kind: "scrollIntoView",
    receiver: "connectionReview",
    reason: "the app catalog's connection review panel",
  },
  {
    file: "src/components/onboarding/OnboardingScreen.tsx",
    kind: "scrollTo",
    receiver: "mainRef",
    reason: "the onboarding screen",
  },
  {
    file: "src/components/workflows/SuggestedWorkflows.tsx",
    kind: "scrollIntoView",
    receiver: "row",
    reason: "the suggested workflows list",
  },
  {
    file: "src/components/workflows/WorkflowEditor.tsx",
    kind: "scrollIntoView",
    receiver: "tryStatusEl",
    reason: "the workflow editor, in its surface or its edit dialog",
  },
  {
    file: "src/components/workflows/WorkflowEditor.tsx",
    kind: "scrollIntoView",
    receiver: "allowButton",
    reason: "the workflow editor, in its surface or its edit dialog",
  },
]

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const full = join(directory, entry.name)
      if (entry.isDirectory()) return sourceFiles(full)
      return SOURCE_EXTENSIONS.test(full) && !SKIP_SOURCE.test(full)
        ? [full]
        : []
    })
    .sort()
}

/** Collapse whitespace so formatting changes do not churn ALLOWED. */
const normalize = (text: string): string =>
  text
    .replace(/\s+/g, " ")
    .replace(/\s*(\?\.|\.)\s*/g, "$1")
    .trim()

const receiverText = (node: ts.Expression, source: ts.SourceFile): string => {
  let expression = node
  while (ts.isParenthesizedExpression(expression))
    expression = expression.expression
  return normalize(expression.getText(source))
}

const isScrollTopTarget = (node: ts.Expression): ts.Expression | undefined => {
  if (ts.isPropertyAccessExpression(node) && node.name.text === "scrollTop")
    return node.expression
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    node.argumentExpression.text === "scrollTop"
  )
    return node.expression
  return undefined
}

/** `{ preventScroll: true }` (also with other options), and nothing else. */
const preventsScroll = (argument: ts.Expression | undefined): boolean =>
  !!argument &&
  ts.isObjectLiteralExpression(argument) &&
  argument.properties.some(
    (property) =>
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === "preventScroll" &&
      property.initializer.kind === ts.SyntaxKind.TrueKeyword
  )

export function findWriteSites(file: string, text: string): WriteSite[] {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const sites: WriteSite[] = []
  const lineOf = (node: ts.Node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken)
    ) {
      const target = isScrollTopTarget(node.left)
      if (target)
        sites.push({
          file,
          line: lineOf(node),
          kind: "scrollTop=",
          receiver: receiverText(target, source),
        })
    }
    if (
      FEED_ROW_FILES.test(file) &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "focus" &&
      !preventsScroll(node.arguments[0])
    ) {
      sites.push({
        file,
        line: lineOf(node),
        kind: "focus",
        receiver: receiverText(node.expression.expression, source),
      })
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      CALL_KINDS.has(node.expression.name.text as Kind)
    ) {
      sites.push({
        file,
        line: lineOf(node),
        kind: node.expression.name.text as Kind,
        receiver: receiverText(node.expression.expression, source),
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return sites
}

type Violation = { site: WriteSite; rule: string }

export function checkSites(
  sites: WriteSite[],
  allowed: Allowed[] = ALLOWED
): { violations: Violation[]; stale: Allowed[] } {
  const used = new Set<Allowed>()
  const violations: Violation[] = []
  for (const site of sites) {
    if (site.file === OWNER) continue
    if (site.kind === "focus") {
      violations.push({
        site,
        rule: "focus() inside the feed without { preventScroll: true } scrolls the feed; pass preventScroll, and ask scrollController (revealElement) if it must be seen",
      })
      continue
    }
    if (
      FEED_ROW_FILES.test(site.file) &&
      (site.kind === "scrollIntoView" || site.kind === "scrollIntoViewIfNeeded")
    ) {
      violations.push({
        site,
        rule: "scrollIntoView in a feed-row file scrolls the feed; ask scrollController instead",
      })
      continue
    }
    if (site.receiver.includes(FEED_SELECTOR)) {
      violations.push({
        site,
        rule: "writes the feed by its selector; only scrollController.ts may",
      })
      continue
    }
    const entry = allowed.find(
      (candidate) =>
        candidate.file === site.file &&
        candidate.kind === site.kind &&
        (candidate.prefix
          ? site.receiver.startsWith(normalize(candidate.receiver))
          : normalize(candidate.receiver) === site.receiver)
    )
    if (!entry) {
      violations.push({
        site,
        rule: "unlisted scroll write; route feed moves through scrollController.ts, or list this scroller in ALLOWED with why it is not the feed",
      })
      continue
    }
    used.add(entry)
  }
  const stale = allowed.filter((entry) => !used.has(entry))
  return { violations, stale }
}

function main(): number {
  const sites = sourceFiles(SOURCE_DIR).flatMap((full) =>
    findWriteSites(relative(ROOT, full), readFileSync(full, "utf8"))
  )
  if (process.argv.includes("--list")) {
    for (const site of sites)
      console.log(
        `${site.file}:${site.line}\t${site.kind}\t${JSON.stringify(site.receiver)}`
      )
    return 0
  }
  const { violations, stale } = checkSites(sites)
  const owned = sites.filter((site) => site.file === OWNER).length
  const focusSites = sites.filter((site) => site.kind === "focus").length
  for (const { site, rule } of violations)
    console.error(
      `${site.file}:${site.line}: ${site.kind} on ${site.receiver}: ${rule}`
    )
  for (const entry of stale)
    console.error(
      `stale ALLOWED entry: ${entry.file} ${entry.kind} on ${entry.receiver} matches no write; remove it`
    )
  console.log(
    `feed scroll writers: sites=${sites.length} owner=${owned} allowed=${sites.length - owned - violations.length} allowlist=${ALLOWED.length} feed-focus-without-preventScroll=${focusSites} violations=${violations.length} stale=${stale.length}`
  )
  return violations.length || stale.length ? 1 : 0
}

if (import.meta.main) process.exit(main())

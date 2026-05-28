import { ruleRegistry as defaultRuleRegistry } from "@faircopy/rules-default"
import { ruleRegistry as nlpRuleRegistry } from "@faircopy/rules-nlp"

export type FaircopySeverity = "off" | "warn" | "error"

type FaircopyRule = {
  readonly id: string
  readonly defaults?: Record<string, unknown>
  check(input: {
    text: string
    sourceMap: number[]
    filePath: string
    options: Record<string, unknown>
    meta?: Record<string, unknown>
  }): FaircopyRuleDiagnostic[]
}

type FaircopyRuleDiagnostic = {
  ruleId: string
  severity: FaircopySeverity
  message: string
  range: { start: number; end: number }
  help?: string
}

export type FaircopyDocumentRuleSetting = {
  severity: FaircopySeverity
  options?: Record<string, unknown>
}

export type FaircopyDocumentDiagnostic = {
  ruleId: string
  severity: FaircopySeverity
  message: string
  range: { start: number; end: number }
  startLine: number
  startColumn: number
  endLine: number
  endColumn: number
  snippet: string
  help?: string
}

export type FaircopyDocumentLintOptions = {
  filePath?: string
  rules?: Record<string, FaircopyDocumentRuleSetting>
  allowlistPhrases?: string[]
}

export const defaultFaircopyDocumentRules: Record<
  string,
  FaircopyDocumentRuleSetting
> = {
  "no-em-dash": {
    severity: "error",
  },
  "no-weasel-words": {
    severity: "warn",
    options: {
      words: ["actually", "truly", "really", "literally", "just"],
    },
  },
  "no-rhetorical-scaffolding": {
    severity: "warn",
  },
  "no-filter-words": {
    severity: "warn",
  },
  "no-hedge-words": {
    severity: "warn",
  },
  "no-weak-modals": {
    severity: "warn",
  },
}

const ruleRegistries = [defaultRuleRegistry, nlpRuleRegistry]

const resolveFaircopyRule = (ruleId: string): FaircopyRule | null => {
  const bareRuleId = ruleId.includes("/")
    ? ruleId.slice(ruleId.lastIndexOf("/") + 1)
    : ruleId

  for (const registry of ruleRegistries) {
    const rule = registry.get(bareRuleId) as FaircopyRule | undefined
    if (rule) return rule
  }
  return null
}

const lineColumnAtOffset = (source: string, offset: number) => {
  const before = source.slice(0, offset)
  const lines = before.split("\n")
  return {
    line: lines.length,
    column: (lines.at(-1) ?? "").length + 1,
  }
}

const snippetForRange = (source: string, start: number, end: number) => {
  const lineStart = source.lastIndexOf("\n", Math.max(0, start - 1)) + 1
  const nextLine = source.indexOf("\n", end)
  const lineEnd = nextLine === -1 ? source.length : nextLine
  return source.slice(lineStart, lineEnd).trim().replace(/\s+/g, " ")
}

const isAllowlisted = (
  source: string,
  diagnostic: FaircopyRuleDiagnostic,
  allowlistPhrases: string[]
) => {
  if (allowlistPhrases.length === 0) return false
  const hitText = source
    .slice(diagnostic.range.start, diagnostic.range.end)
    .toLowerCase()
  const context = snippetForRange(
    source,
    diagnostic.range.start,
    diagnostic.range.end
  ).toLowerCase()

  return allowlistPhrases.some((phrase) => {
    const normalizedPhrase = phrase.trim().toLowerCase()
    return (
      !!normalizedPhrase &&
      (hitText.includes(normalizedPhrase) || context.includes(normalizedPhrase))
    )
  })
}

export const lintFaircopyDocumentText = (
  source: string,
  options: FaircopyDocumentLintOptions = {}
): FaircopyDocumentDiagnostic[] => {
  if (!source.trim()) return []

  const sourceMap = Array.from({ length: source.length }, (_, index) => index)
  const rules = options.rules ?? defaultFaircopyDocumentRules
  const allowlistPhrases = options.allowlistPhrases ?? []
  const diagnostics: FaircopyDocumentDiagnostic[] = []

  for (const [ruleId, ruleSetting] of Object.entries(rules)) {
    if (ruleSetting.severity === "off") continue
    const rule = resolveFaircopyRule(ruleId)
    if (!rule) continue

    const ruleDiagnostics = rule.check({
      text: source,
      sourceMap,
      filePath: options.filePath ?? "artifact.md",
      options: { ...(rule.defaults ?? {}), ...(ruleSetting.options ?? {}) },
    })

    for (const diagnostic of ruleDiagnostics) {
      if (isAllowlisted(source, diagnostic, allowlistPhrases)) continue

      const start = lineColumnAtOffset(source, diagnostic.range.start)
      const end = lineColumnAtOffset(source, diagnostic.range.end)
      diagnostics.push({
        ...diagnostic,
        severity: ruleSetting.severity,
        startLine: start.line,
        startColumn: start.column,
        endLine: end.line,
        endColumn: end.column,
        snippet: snippetForRange(
          source,
          diagnostic.range.start,
          diagnostic.range.end
        ),
      })
    }
  }

  return diagnostics.sort((a, b) => a.range.start - b.range.start)
}

export const formatFaircopyDiagnosticsForAssistant = (
  diagnostics: FaircopyDocumentDiagnostic[],
  limit = 5
) =>
  diagnostics
    .slice(0, limit)
    .map(
      (diagnostic) =>
        `${diagnostic.severity}[${diagnostic.ruleId}] line ${diagnostic.startLine}: ${diagnostic.message} (${diagnostic.snippet})`
    )

export const blockingFaircopyDiagnostics = (
  diagnostics: FaircopyDocumentDiagnostic[]
) => diagnostics.filter((diagnostic) => diagnostic.severity === "error")

export const formatFaircopyDiagnosticsForModel = (
  diagnostics: FaircopyDocumentDiagnostic[]
) =>
  diagnostics.map((diagnostic) => ({
    rule_id: diagnostic.ruleId,
    severity: diagnostic.severity,
    message: diagnostic.message,
    start_line: diagnostic.startLine,
    start_column: diagnostic.startColumn,
    end_line: diagnostic.endLine,
    end_column: diagnostic.endColumn,
    snippet: diagnostic.snippet,
    help: diagnostic.help ?? null,
  }))

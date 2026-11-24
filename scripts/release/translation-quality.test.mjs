import { test } from "node:test"
import assert from "node:assert/strict"
import {
  findTranslationQualityIssues,
  localeKeyAtLine,
  parseBotTranslationSuggestion,
  translationValueProblem,
} from "./translation-quality.mjs"

test("catches foreign-script contamination including real PR #4415 and de.json bugs", () => {
  // Real PR #4380-#4415 blocker: Cyrillic fragment in zh-CN
  assert.match(
    translationValueProblem(
      "zh-CN",
      "Ditto uses Claude Haiku 5.5's capability details when deciding which messages Auto can handle, helping it account for what the model supports when routing your request.",
      "Ditto 会在判断哪些消息可由 Auto 处理时，参考 Claude Haiku 5.5 的能力详情，从而在路由您的请求时учиты模型所支持的功能。"
    ) ?? "",
    /Cyrillic/
  )

  // Real main de.json bug: CJK characters inside German
  assert.match(
    translationValueProblem(
      "de",
      "Export scope locked",
      "Exports范围 gesperrt"
    ) ?? "",
    /CJK/
  )

  // Cross-CJK contamination
  assert.match(
    translationValueProblem("zh-CN", "Open settings", "設定を開く") ?? "",
    /kana/
  )
  assert.match(
    translationValueProblem("ja", "Open settings", "설정 열기") ?? "",
    /Hangul/
  )
  assert.match(
    translationValueProblem("ko", "Open settings", "設定を開く") ?? "",
    /kana/
  )

  // Clean translations pass
  assert.equal(
    translationValueProblem(
      "zh-CN",
      "Ditto uses Claude Haiku 5.5's capability details when deciding which messages Auto can handle, helping it account for what the model supports when routing your request.",
      "Ditto 会在判断哪些消息可由 Auto 处理时，参考 Claude Haiku 5.5 的能力详情，从而在路由您的请求时考虑到模型所支持的功能。"
    ),
    null
  )
  assert.equal(
    translationValueProblem(
      "de",
      "Export scope locked",
      "Exportbereich gesperrt"
    ),
    null
  )
  assert.equal(
    translationValueProblem("ja", "Open settings", "設定を開く"),
    null
  )
  assert.equal(
    translationValueProblem("ko", "Open settings", "설정 열기"),
    null
  )

  // Script intentionally present in source is allowed
  assert.equal(
    translationValueProblem("es", "Example: Привет", "Ejemplo: Привет"),
    null
  )
})

test("enforces placeholder parity without false positives on numeric plural suffixes", () => {
  // Missing named placeholder
  assert.match(
    translationValueProblem(
      "es",
      "Earned {amount} this month",
      "Ganado este mes"
    ) ?? "",
    /missing placeholder \{amount\}/
  )

  // Unexpected/invented placeholder (PR #4304 class)
  assert.match(
    translationValueProblem(
      "es",
      "Earned {amount} this month",
      "Ganado {cantidad} este mes"
    ) ?? "",
    /unexpected placeholder \{cantidad\}/
  )

  // Double-brace placeholders
  assert.equal(
    translationValueProblem(
      "fr",
      "Hello {{name}}, {{count}} messages",
      "Bonjour {{name}}, {{count}} messages"
    ),
    null
  )
  assert.match(
    translationValueProblem("fr", "Hello {{name}}", "Bonjour {name}") ?? "",
    /unexpected placeholder \{name\}/
  )

  // Numeric plural suffix `{2}` omitted in CJK is valid
  assert.equal(
    translationValueProblem(
      "ja",
      "Uploading {0} of {1} file{2}",
      "{1}個のファイルのうち{0}個をアップロード中"
    ),
    null
  )

  // Missing positional placeholders like `{0}` or `{1}` are rejected in all locales
  assert.match(
    translationValueProblem(
      "es",
      "Uploading {0} of {1} files",
      "Subiendo {0} archivos"
    ) ?? "",
    /missing placeholder \{1\}/
  )
  assert.match(
    translationValueProblem(
      "ja",
      "Uploading {0} of {1} file{2}",
      "{1}個のファイルをアップロード中"
    ) ?? "",
    /missing placeholder \{0\}/
  )
})

test("findTranslationQualityIssues respects optional per-locale key filters", () => {
  const source = { Good: "Hello", Bad: "Export scope locked" }
  const targets = {
    de: { Good: "Hallo", Bad: "Exports范围 gesperrt" },
    es: { Good: "Hola", Bad: "Alcance bloqueado" },
  }
  assert.equal(findTranslationQualityIssues(source, targets).length, 1)
  assert.equal(
    findTranslationQualityIssues(source, targets, { de: ["Good"] }).length,
    0
  )
  assert.equal(
    findTranslationQualityIssues(source, targets, { de: ["Bad"] }).length,
    1
  )
})

test("localeKeyAtLine extracts exact JSON property key and fails closed", () => {
  const raw = [
    "{",
    '  "Hello": "你好",',
    '  "With \\"quotes\\"": "值"',
    "}",
  ].join("\n")
  assert.equal(localeKeyAtLine(raw, 2), "Hello")
  assert.equal(localeKeyAtLine(raw, 3), 'With "quotes"')
  assert.equal(localeKeyAtLine(raw, 1), null)
  assert.equal(localeKeyAtLine(raw, 99), null)
})

test("parseBotTranslationSuggestion accepts only strict single-key matching suggestions", () => {
  const key =
    "Ditto uses Claude Haiku 5.5's capability details when deciding which messages Auto can handle."
  const goodComment = [
    "**🟡 Medium · bug** — Fix Cyrillic fragment",
    "",
    "```suggestion",
    `  ${JSON.stringify(key)}: "Ditto 会参考 Claude Haiku 5.5 的能力详情。",`,
    "```",
  ].join("\n")
  assert.equal(
    parseBotTranslationSuggestion(goodComment, key),
    "Ditto 会参考 Claude Haiku 5.5 的能力详情。"
  )
  // Mismatched key rejected
  assert.equal(parseBotTranslationSuggestion(goodComment, "Other key"), null)
  // Multi-line suggestion rejected
  assert.equal(
    parseBotTranslationSuggestion(
      '```suggestion\n  "A": "1",\n  "B": "2",\n```',
      "A"
    ),
    null
  )
  // Blank value rejected
  assert.equal(
    parseBotTranslationSuggestion('```suggestion\n  "A": "  ",\n```', "A"),
    null
  )
  // Missing suggestion rejected
  assert.equal(parseBotTranslationSuggestion("Please fix this.", "A"), null)
})

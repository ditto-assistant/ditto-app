import { describe, expect, it } from "vitest"
import {
  headerPattern,
  validatePrTitle,
} from "../../scripts/release/commit-parser.mjs"
import { APP_VERSION } from "./appVersion"

describe("APP_VERSION", () => {
  it("is a strict X.Y.Z semver string", () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe("release commit header pattern", () => {
  const cases: Array<[string, { type: string; scope?: string }]> = [
    [
      "feat: run native chat through WebSocket commands (#2055)",
      { type: "feat" },
    ],
    [
      "fix(billing): handle RevenueCat ownership conflicts [backend:staging-2] (#2075)",
      { type: "fix", scope: "billing" },
    ],
    [
      "[backend:staging-3] feat(agent-tasks): harness picker — Ditto Code + Claude Code, Codex, Cursor (#1962) (#2060)",
      { type: "feat", scope: "agent-tasks" },
    ],
    ["[backend:prod] fix: preserve graph identity", { type: "fix" }],
    ["chore: add Faircopy copy linting (#2030)", { type: "chore" }],
    [
      "feat(models)!: drop legacy provider catalogs",
      { type: "feat", scope: "models" },
    ],
  ]

  it.each(cases)("parses %s", (title, expected) => {
    const match = headerPattern.exec(title)
    expect(match).not.toBeNull()
    expect(match?.[1]).toBe(expected.type)
    expect(match?.[2] ?? undefined).toBe(expected.scope)
  })

  const nonConventional = [
    "Show Ditto accounts linked to GitHub (#2014)",
    "Clear stale thread when switching graphs (#2000)",
    "[backend:staging-7] Add FeedbackApprovalCard for approval-gated feedback tool (#1956)",
    "feat run native chat", // missing colon
  ]

  it.each(nonConventional)("rejects %s", (title) => {
    expect(headerPattern.exec(title)).toBeNull()
  })
})

describe("validatePrTitle", () => {
  it("accepts conventional titles with optional leading bracket marker", () => {
    expect(validatePrTitle("feat: add thing").valid).toBe(true)
    expect(validatePrTitle("[backend:staging-3] fix(chat): thing").valid).toBe(
      true
    )
    expect(validatePrTitle("refactor(api)!: breaking change").valid).toBe(true)
  })

  it("rejects unknown types", () => {
    expect(validatePrTitle("feature: add thing").valid).toBe(false)
    expect(validatePrTitle("Feat: add thing").valid).toBe(false)
  })

  it("rejects titles without a conventional header", () => {
    expect(validatePrTitle("Add a feature").valid).toBe(false)
    expect(validatePrTitle("").valid).toBe(false)
  })

  it("rejects empty subjects", () => {
    expect(validatePrTitle("feat: ").valid).toBe(false)
  })
})

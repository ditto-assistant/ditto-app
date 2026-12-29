import { expect, test } from "bun:test"
import {
  parseCredentials,
  parsePrRef,
  shellQuote,
} from "./maestro-pr-credentials"
import {
  COMMENT_MARKER,
  encodeCommentState,
  renderComment,
} from "../preview-test-accounts"

const outcome = (handle: string, status = "ready") => ({
  handle,
  email: `pr42-${handle}@preview-test.heyditto.ai`,
  uid: `preview-pr42-${handle}`,
  planTier: "hero",
  status,
})

function comment(opts: { login?: string; password?: string } = {}): string {
  return [
    COMMENT_MARKER,
    encodeCommentState({
      pr: 42,
      uids: [],
      outcomes: [outcome("hero"), outcome("free")] as never,
    }),
    "## Preview test accounts",
    "",
    `Sign in at ${opts.login ?? "https://pr-42-app.heyditto.ai/login"} with any email below and this password:`,
    "",
    "```",
    opts.password ?? "Pv-example_pass",
    "```",
    "",
  ].join("\n")
}

test("parsePrRef accepts numbers and PR URLs", () => {
  expect(parsePrRef("3419")).toEqual({
    repo: "ditto-assistant/ditto-app",
    pr: 3419,
  })
  expect(parsePrRef("#7")).toEqual({ repo: "ditto-assistant/ditto-app", pr: 7 })
  expect(
    parsePrRef("https://github.com/ditto-assistant/console/pull/12/files")
  ).toEqual({ repo: "ditto-assistant/console", pr: 12 })
  expect(() => parsePrRef("not-a-pr")).toThrow()
})

test("parseCredentials reads the URL, the handle's email and the password", () => {
  expect(parseCredentials(comment(), "hero")).toEqual({
    appURL: "https://pr-42-app.heyditto.ai",
    email: "pr42-hero@preview-test.heyditto.ai",
    password: "Pv-example_pass",
  })
})

test("parseCredentials keeps an apiBase query on the app URL", () => {
  const login =
    "https://staging-app.heyditto.ai/login?apiBase=https://be-9-api.heyditto.ai"
  expect(parseCredentials(comment({ login }), "free").appURL).toBe(
    "https://staging-app.heyditto.ai?apiBase=https://be-9-api.heyditto.ai"
  )
})

test("parseCredentials fails closed", () => {
  expect(() => parseCredentials(comment(), "nobody")).toThrow(
    /ready: hero, free/
  )
  expect(() => parseCredentials("hello", "hero")).toThrow(/Not a preview/)
  expect(() =>
    parseCredentials(comment().replace(/```[\s\S]*```/, ""), "hero")
  ).toThrow(/backroom\.heyditto\.ai\/preview-logins\?scope=pr42/)
})

test("the missing-password error links the recorded scope, not the PR number", () => {
  const beComment = comment()
    .replace(/```[\s\S]*```/, "")
    .replace('{"pr":42,', '{"pr":42,"scope":"be4425",')
  expect(() => parseCredentials(beComment, "hero")).toThrow(
    /preview-logins\?scope=be4425/
  )
})

test("parseCredentials takes the Backroom password when the comment has none", () => {
  const withoutPassword = comment().replace(/```[\s\S]*```/, "")
  expect(
    parseCredentials(withoutPassword, "hero", " Pv-from_backroom ")
  ).toEqual({
    appURL: "https://pr-42-app.heyditto.ai",
    email: "pr42-hero@preview-test.heyditto.ai",
    password: "Pv-from_backroom",
  })
  // A supplied password wins over a legacy block in an old comment.
  expect(parseCredentials(comment(), "hero", "Pv-newer").password).toBe(
    "Pv-newer"
  )
})

test("parseCredentials resolves public-safe pr<N> comments without URLs or emails", () => {
  const publicBody = renderComment({
    pr: 42,
    scope: "pr42",
    apiURL: "https://pr-42-api.heyditto.ai",
    previewURL: "https://pr-42-app.heyditto.ai",
    backendBranch: "main",
    outcomes: [outcome("hero") as never, outcome("free") as never],
  })
  expect(publicBody).not.toContain("pr-42-app.heyditto.ai")
  expect(publicBody).not.toContain("@preview-test.heyditto.ai")
  expect(parseCredentials(publicBody, "hero", "Pv-from_backroom")).toEqual({
    appURL: "https://pr-42-app.heyditto.ai",
    email: "pr42-hero@preview-test.heyditto.ai",
    password: "Pv-from_backroom",
  })
})

test("shellQuote survives single quotes", () => {
  expect(shellQuote("a'b")).toBe("'a'\\''b'")
})

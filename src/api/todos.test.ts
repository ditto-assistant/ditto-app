import { expect, it, vi } from "vitest"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  exportTodoAudit,
  linkLabels,
  originalIssue,
  TodoHistorySchema,
  TodoLinkSchema,
} from "./todos"
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: vi.fn() }))
it("exports every audit page for one authenticated Space", async () => {
  const fetcher = vi.mocked(fetchDittoAPIOrThrow)
  fetcher
    .mockResolvedValueOnce({ events: [{ id: "11" }], nextBefore: "11" })
    .mockResolvedValueOnce({ events: [{ id: "10" }] })
  const signal = new AbortController().signal
  const file = await exportTodoAudit("app_eng_org", "user", signal)
  expect(fetcher).toHaveBeenLastCalledWith(
    "/api/v5/todos/audit?graph=app_eng_org&before=11",
    expect.anything(),
    { expectedUserID: "user", cache: "no-store", signal }
  )
  expect(JSON.parse(await file.text())).toEqual({
    graph: "app_eng_org",
    events: [{ id: "11" }, { id: "10" }],
  })
})
it("fails instead of endlessly requesting the same page", async () => {
  vi.mocked(fetchDittoAPIOrThrow).mockResolvedValue({
    events: [],
    nextBefore: "1",
  })
  await expect(
    exportTodoAudit("main", "user", new AbortController().signal)
  ).rejects.toThrow("Repeated audit cursor")
})

it("retains external comment metadata separately from the importer", () => {
  const source = {
    provider: "github",
    id: "repo/1",
    url: "https://github.com/org/repo/issues/32",
    author: "Jamie",
    artifactId: "abc",
    fileName: "shot.png",
  }
  const event = {
    at: "2026-12-01",
    actorUid: "importer",
    field: "comment",
    to: "Thanks",
    source,
  }
  expect(TodoHistorySchema.parse({ events: [event] }).events[0]).toEqual(event)
  expect(originalIssue(source)).toEqual({ ref: "repo#32", href: source.url })
})
it("only links matching provider origins and drops tracking parameters", () => {
  const source = {
    provider: "linear",
    id: "123",
    url: "https://linear.app/acme/issue/ENG-8?campaign=1",
  }
  expect(originalIssue(source)).toEqual({
    ref: "ENG-8",
    href: "https://linear.app/acme/issue/ENG-8",
  })
  for (const url of [
    "https://linear.app.example.org/acme/issue/ENG-8",
    "http://linear.app/acme/issue/ENG-8",
    "https://example.com@linear.app/acme/issue/ENG-8",
    "javascript:alert(1)",
    "https://linear.app/invite",
  ])
    expect(originalIssue({ ...source, url })).toBeUndefined()
})

const labelsOf = (...links: { url: string; ref?: string }[]) => [
  ...linkLabels(
    links.map((link, id) => TodoLinkSchema.parse({ ...link, id: `${id}` }))
  ).values(),
]
it("names a link by its ref or site while that is enough", () => {
  expect(
    labelsOf(
      { url: "https://www.example.com/a" },
      { url: "https://github.com/o/r/pull/4", ref: "o/r #4" },
      { url: "not a url" }
    )
  ).toEqual(["example.com", "o/r #4", "not a url"])
})
it("names links that would read the same by their address", () => {
  expect(
    labelsOf(
      { url: "https://example.com/" },
      { url: "https://example.com/a?b=1#c" },
      { url: "https://github.com/o/r/pull/4", ref: "o/r #4" },
      { url: "https://github.com/o/r/pull/4#issue-9", ref: "o/r #4" }
    )
  ).toEqual([
    "example.com/",
    "example.com/a?b=1#c",
    "github.com/o/r/pull/4",
    "github.com/o/r/pull/4#issue-9",
  ])
})
it("keeps long addresses short and distinct", () => {
  const long = `https://example.com/${"folder/".repeat(20)}`
  const [one, two] = labelsOf({ url: `${long}1` }, { url: `${long}2` })
  expect(one).toMatch(/^example\.com\/.*….*\/1$/)
  expect(two).toMatch(/^example\.com\/.*….*\/2$/)
  expect(one.length).toBeLessThanOrEqual(60)
  // Shortened the same way, so only the full address tells them apart.
  const middle = (n: number) => `${long}${n}/${"folder/".repeat(20)}`
  expect(labelsOf({ url: middle(1) }, { url: middle(2) })).toEqual([
    middle(1),
    middle(2),
  ])
})

import { expect, it, vi } from "vitest"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { exportTodoAudit, originalIssue, TodoHistorySchema } from "./todos"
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

/// <reference lib="dom" />
import { flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const KEY = "ditto:todo-drafts:v1"
/** The module as a page load finds it. */
const load = () => {
  vi.resetModules()
  return import("./todoDrafts")
}
beforeEach(() => sessionStorage.clear())
afterEach(() => sessionStorage.clear())

it("keeps drafts through a reload, each for its own account and to-do", async () => {
  const before = await load()
  before.updateTodoDraft("alice", "a", () => ({ comment: "Half" }))
  flush()

  const after = await load()
  expect(after.todoDraft("alice", "a")).toEqual({ comment: "Half" })
  expect(after.todoDraft("alice", "b")).toEqual({})
  expect(after.todoDraft("bob", "a")).toEqual({})
})

it("forgets one account's drafts, in storage too", async () => {
  const drafts = await load()
  for (const uid of ["alice", "bob"])
    drafts.updateTodoDraft(uid, "a", () => ({ comment: uid }))
  drafts.forgetTodoDrafts("alice")
  flush()
  expect(drafts.todoDraft("alice", "a")).toEqual({})
  expect((await load()).todoDraft("bob", "a")).toEqual({ comment: "bob" })
  expect(sessionStorage.getItem(KEY)).not.toContain("alice")
})

it("leaves nothing behind once the text is cleared", async () => {
  const drafts = await load()
  drafts.updateTodoDraft("alice", "a", () => ({ comment: "Half" }))
  drafts.updateTodoDraft("alice", "a", (kept) => ({ ...kept, comment: "" }))
  flush()
  expect(sessionStorage.getItem(KEY)).toBeNull()
})

it("still opens an edit kept before it had a due date", async () => {
  const edit = { title: "x", notes: "y", base: { title: "a", notes: "y" } }
  sessionStorage.setItem(KEY, JSON.stringify({ "alice/a": { edit } }))
  expect((await load()).todoDraft("alice", "a")).toEqual({ edit })
})

it.each([
  "not json",
  "[]",
  '{"alice/a":{"comment":1}}',
  '{"alice/a":{"edit":{"title":"x","notes":"y"}}}',
  '{"alice/a":{"comments":{"c":"x"}}}',
  '{"alice/a":{"comment":"Half","todo":{"graph":"main","id":"a"}}}',
  '{"alice/a":{"notAdded":[{"id":"1","todo":{}}]}}',
])("ignores a stored value it can't use: %s", async (stored) => {
  sessionStorage.setItem(KEY, stored)
  expect((await load()).todoDraft("alice", "a")).toEqual({})
})

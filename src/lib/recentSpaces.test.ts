import { beforeEach, expect, it, vi } from "vitest"
import { getRecentSpaces, rememberSpace } from "./recentSpaces"

beforeEach(() => localStorage.clear())

it("keeps the newest first, once each, and only a few", () => {
  for (const alias of ["a", "b", "a", "c"]) rememberSpace("me", alias)
  expect(getRecentSpaces("me")).toEqual(["c", "a", "b"])
  for (let index = 0; index < 20; index++) rememberSpace("me", `s${index}`)
  expect(getRecentSpaces("me")).toHaveLength(8)
  expect(getRecentSpaces("me")[0]).toBe("s19")
})

it("never shows one account's Spaces to another", () => {
  rememberSpace("me", "private")
  expect(getRecentSpaces("you")).toEqual([])
  rememberSpace(undefined, "nobody")
  expect(getRecentSpaces(undefined)).toEqual([])
})

it("carries on when storage is damaged or blocked", () => {
  localStorage.setItem("ditto:recent-spaces:me", "{not json")
  expect(getRecentSpaces("me")).toEqual([])
  const blocked = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new Error("blocked")
    })
  expect(() => rememberSpace("me", "a")).not.toThrow()
  blocked.mockRestore()
})

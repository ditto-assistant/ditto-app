import { expect, it } from "vitest"
import { activeTodoRoute, todoRoute, todoSpaceSupported } from "./todoRoute"
it("keeps Main canonical and rejects unsupported spaces", () => {
  expect(
    activeTodoRoute({
      alias: "main",
      ready: true,
      status: "main",
      kgID: "user_memories_alice",
    })
  ).toBe("/todos")
  expect(
    activeTodoRoute({
      alias: "bob",
      ready: true,
      status: "resolved",
      kgID: "user_memories_bob",
    })
  ).toBeUndefined()
  // Keeps the Space active in the shell; the board follows it.
  expect(
    activeTodoRoute({
      alias: "omni/team",
      ready: true,
      status: "resolved",
      kgID: "app_a_b",
    })
  ).toBe("/todos?graph=omni%2Fteam")
  expect(
    todoSpaceSupported({
      isMain: false,
      canRead: true,
      kgID: "user_memories_bob",
    })
  ).toBe(false)
  expect(
    todoSpaceSupported({ isMain: false, canRead: false, kgID: "app_a_b" })
  ).toBe(false)
  expect(todoRoute("app_a_b", "ENG-2")).toBe("/todos?space=app_a_b&issue=ENG-2")
  expect(todoRoute("main", "LIFE-2")).toBe("/todos?issue=LIFE-2")
  expect(todoRoute("main", "LIFE-2", "team")).toBe(
    "/todos?space=main&issue=LIFE-2&graph=team"
  )
})

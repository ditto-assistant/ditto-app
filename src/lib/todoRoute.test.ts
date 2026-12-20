import { expect, it } from "vitest"
import { activeTodoRoute, todoRoute, todoSpaceSupported } from "./todoRoute"
it("keeps Main canonical and rejects unsupported spaces", () => {
  expect(
    activeTodoRoute({
      ready: true,
      status: "main",
      kgID: "user_memories_alice",
    })
  ).toBe("/todos")
  expect(
    activeTodoRoute({
      ready: true,
      status: "resolved",
      kgID: "user_memories_bob",
    })
  ).toBeUndefined()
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
})

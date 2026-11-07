import { afterEach, expect, it } from "vitest"
import {
  clearTransitionInputs,
  rememberTransitionInput,
  takeTransitionInput,
  type TransitionInputScope,
} from "./draftSessionRetention"

afterEach(clearTransitionInputs)

it("retains pending input through resolution of the same workspace without sharing it with other scopes", () => {
  const loading: TransitionInputScope = {
    uid: "account-b",
    graphAlias: "work",
    graphReady: false,
    kgID: "",
    agentID: "thread",
    surface: "chat",
  }
  rememberTransitionInput(loading, "typed while loading")
  expect(
    takeTransitionInput({
      ...loading,
      uid: "account-c",
      graphReady: true,
      kgID: "kg-work",
    })
  ).toBeUndefined()
  expect(
    takeTransitionInput({
      ...loading,
      graphAlias: "other",
      graphReady: true,
      kgID: "kg-work",
    })
  ).toBeUndefined()
  expect(
    takeTransitionInput({
      ...loading,
      agentID: "other-thread",
      graphReady: true,
      kgID: "kg-work",
    })
  ).toBeUndefined()
  expect(
    takeTransitionInput({ ...loading, graphReady: true, kgID: "kg-work" })
  ).toBe("typed while loading")
  expect(
    takeTransitionInput({ ...loading, graphReady: true, kgID: "kg-work" })
  ).toBeUndefined()
})

it("does not resurrect older unresolved input after the resolved workspace received newer input", () => {
  const loading: TransitionInputScope = {
    uid: "account-b",
    graphAlias: "work",
    graphReady: false,
    kgID: "",
    agentID: "thread",
    surface: "chat",
  }
  const resolved = { ...loading, graphReady: true, kgID: "kg-work" }
  rememberTransitionInput(loading, "old text")
  rememberTransitionInput(resolved, "new text")
  expect(takeTransitionInput(resolved)).toBe("new text")
  expect(takeTransitionInput(resolved)).toBeUndefined()
})

import { afterEach, expect, it } from "vitest"
import { deleteApp, getApps, initializeApp } from "./mockFirebaseApp"

afterEach(async () => {
  await Promise.all([...getApps()].map(deleteApp))
})

it("cleans up a temporary trial app without removing the main simulator app", async () => {
  const main = initializeApp()
  const trial = initializeApp({}, "desktop-free-trial")

  await deleteApp(trial)

  expect(getApps()).toEqual([main])
  const retry = initializeApp({}, "desktop-free-trial")
  expect(getApps()).toEqual([main, retry])
})

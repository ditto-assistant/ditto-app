import { afterEach, describe, expect, it, vi } from "vitest"

async function load(search: string) {
  window.history.replaceState({}, "", `/${search}`)
  vi.resetModules()
  return await import("@/simulator/simulatorAuthSession")
}

afterEach(() => {
  window.sessionStorage.clear()
  window.history.replaceState({}, "", "/")
})

describe("simulatorAuthSession", () => {
  it("stays signed in by default and ignores sign-out", async () => {
    const session = await load("")
    expect(session.simulatorSignedIn()).toBe(true)
    session.simulatorSignOut()
    expect(session.simulatorSignedIn()).toBe(true)
  })

  it("starts signed out with ?simSignedOut=1 and notifies on sign-in and sign-out", async () => {
    const session = await load("?simSignedOut=1")
    const seen: boolean[] = []
    session.onSimulatorAuthChange((signedIn) => seen.push(signedIn))
    expect(session.simulatorSignedIn()).toBe(false)
    session.simulatorSignIn()
    expect(session.simulatorSignedIn()).toBe(true)
    session.simulatorSignOut()
    expect(session.simulatorSignedIn()).toBe(false)
    expect(seen).toEqual([true, false])
  })

  it("still follows sign-out after a reload that came after signing in", async () => {
    const first = await load("?simSignedOut=1")
    first.simulatorSignIn()
    const reloaded = await load("")
    expect(reloaded.simulatorSignedIn()).toBe(true)
    reloaded.simulatorSignOut()
    expect(reloaded.simulatorSignedIn()).toBe(false)
  })
})

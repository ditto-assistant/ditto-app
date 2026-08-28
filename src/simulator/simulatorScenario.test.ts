import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  isNewUserScenario,
  resetSimulatorScenarioCache,
  simulatorScenario,
} from "./simulatorScenario"

const setSearch = (search: string) => {
  window.history.replaceState(null, "", `/${search}`)
  resetSimulatorScenarioCache()
}

describe("simulator account scenarios", () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    setSearch("")
  })

  afterEach(() => {
    window.sessionStorage.clear()
    setSearch("")
  })

  it("keeps the established account by default", () => {
    expect(simulatorScenario()).toBe("default")
    expect(isNewUserScenario()).toBe(false)
  })

  it("switches to a fresh account from the query string", () => {
    setSearch("?scenario=new-user")
    expect(isNewUserScenario()).toBe(true)
  })

  it("survives a reload that drops the query string", () => {
    setSearch("?scenario=new-user")
    expect(isNewUserScenario()).toBe(true)

    // An OAuth-style redirect inside the tab loses the parameter; the scenario
    // must not silently revert to the established account mid-flow.
    setSearch("")
    expect(isNewUserScenario()).toBe(true)
  })

  it("returns to the established account when asked explicitly", () => {
    setSearch("?scenario=new-user")
    expect(isNewUserScenario()).toBe(true)

    setSearch("?scenario=default")
    expect(isNewUserScenario()).toBe(false)
  })

  it("ignores an unrecognized scenario name", () => {
    setSearch("?scenario=nonsense")
    expect(simulatorScenario()).toBe("default")
  })
})

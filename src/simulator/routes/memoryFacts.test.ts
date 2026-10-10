import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The real API module against the simulator dispatchers, as the simulator
// build aliases them, so every reply goes through the schema the app parses.
const sim = vi.hoisted(() => {
  type Table = Record<string, (...args: never[]) => unknown>
  const api: Table = {}
  const forward =
    (name: string) =>
    (...args: never[]) =>
      api[name]!(...args)
  return { api, forward }
})
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: sim.forward("fetchDittoAPI"),
  fetchDittoAPIOrThrow: sim.forward("fetchDittoAPIOrThrow"),
  parseDittoErrorResponse: sim.forward("parseDittoErrorResponse"),
}))

import {
  MEMORY_FACTS_UNAVAILABLE_CODE,
  MemoryFactListSchema,
  memoryFactsPath,
  removeMemoryFact,
  saveMemoryFact,
} from "@/api/memoryFacts"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getErrorCode } from "@/types/errors"
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import { SIMULATOR_USER_ID as uid } from "../simulatorConfig"
import { resetSimulatorFlags, setSimulatorFlags } from "../simulatorFlags"
import { resetSimulatorMemoryFacts } from "./memoryFacts"

Object.assign(sim.api, simulatorFetchDittoAPI)

const list = () =>
  fetchDittoAPIOrThrow(memoryFactsPath(uid), MemoryFactListSchema)
const values = async (topic: string) =>
  (await list()).facts.filter((f) => f.topic === topic).map((f) => f.value)

beforeEach(() => {
  resetSimulatorFlags()
  resetSimulatorMemoryFacts()
})
afterEach(() => resetSimulatorFlags())

describe("memory facts simulator routes", () => {
  it("lists the seeded facts with the topic vocabulary", async () => {
    const { topics, facts } = await list()
    expect(topics.map((t) => t.key)).toContain("home")
    expect(topics.find((t) => t.key === "health")?.multiple).toBe(true)
    expect(facts.find((f) => f.topic === "home")).toMatchObject({
      entity: "self",
      value: "Denver",
      origin: "extracted",
    })
  })

  it("a new value replaces a one-value topic and is the person's own", async () => {
    const saved = await saveMemoryFact(uid, {
      topic: "home",
      entity: "",
      value: " Boulder ",
    })
    expect(saved.ok).toMatchObject({
      entity: "self",
      value: "Boulder",
      origin: "user",
    })
    expect(await values("home")).toEqual(["Boulder"])
  })

  it("a several-values topic keeps them side by side, and one can be removed", async () => {
    await saveMemoryFact(uid, {
      topic: "health",
      entity: "me",
      value: "peanut allergy",
    })
    expect(await values("health")).toEqual(["asthma", "peanut allergy"])

    const asthma = (await list()).facts.find((f) => f.value === "asthma")!
    expect((await removeMemoryFact(uid, asthma.id)).err).toBeUndefined()
    expect(await values("health")).toEqual(["peanut allergy"])
  })

  it("rejects an unknown topic, an empty value and an unknown id", async () => {
    expect(
      (await saveMemoryFact(uid, { topic: "salary", entity: "", value: "1" }))
        .err
    ).toBeDefined()
    expect(
      (await saveMemoryFact(uid, { topic: "home", entity: "", value: "  " }))
        .err
    ).toBeDefined()
    expect((await removeMemoryFact(uid, "nope")).err).toBeDefined()
  })

  it("memory_facts off: every route answers 404", async () => {
    setSimulatorFlags({ memory_facts: false })
    const listed = await fetchDittoAPI(
      memoryFactsPath(uid),
      MemoryFactListSchema
    )
    expect(getErrorCode(listed.err)).toBe(MEMORY_FACTS_UNAVAILABLE_CODE)
    const saved = await saveMemoryFact(uid, {
      topic: "home",
      entity: "",
      value: "Denver",
    })
    expect(getErrorCode(saved.err)).toBe(MEMORY_FACTS_UNAVAILABLE_CODE)
    const removed = await removeMemoryFact(uid, "sim-fact-home")
    expect(getErrorCode(removed.err)).toBe(MEMORY_FACTS_UNAVAILABLE_CODE)
  })
})

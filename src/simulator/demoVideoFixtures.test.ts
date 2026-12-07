/**
 * The demo-video fixtures (.agents/skills/demo-video/examples) stay behind
 * their scenario or `?demo`, so the default simulator is unchanged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  DEMO_AUSTIN_PAIR,
  DEMO_AUSTIN_SUBJECT,
  demoMemoryPersonaActive,
  demoPersonaAboutMeReply,
  demoPersonaGraph,
  demoPersonaSubjects,
  isDemoPersonaPair,
} from "./demoMemoryPersona"
import {
  DEMO_CHATGPT_IMPORTED_PAIRS,
  demoChatGPTImported,
  demoChatGPTSeedMemories,
} from "./demoChatGPTImport"
import {
  isShareMemoryFriendScenario,
  isShareMemoryScenario,
  shareMemoryTurn,
} from "./scenarios/shareMemory"
import { isWorkflowQuestionsScenario } from "./scenarios/workflowQuestions"
import {
  isWorkflowsDocsScenario,
  resetSimulatorScenarioCache,
  simulatorScenario,
} from "./simulatorScenario"
import type { PromptOptions } from "./streams/simulatePrompt"

const setSearch = (search: string) => {
  window.sessionStorage.clear()
  window.history.replaceState(null, "", `/${search}`)
  resetSimulatorScenarioCache()
}

describe("demo-video scenarios", () => {
  beforeEach(() => setSearch(""))
  afterEach(() => setSearch(""))

  it("registers share-memory, share-memory-friend and workflow-questions", () => {
    setSearch("?scenario=share-memory")
    expect(simulatorScenario()).toBe("share-memory")
    expect(isShareMemoryScenario()).toBe(true)
    expect(isShareMemoryFriendScenario()).toBe(false)

    setSearch("?scenario=share-memory-friend")
    expect(simulatorScenario()).toBe("share-memory-friend")
    expect(isShareMemoryScenario()).toBe(true)
    expect(isShareMemoryFriendScenario()).toBe(true)

    setSearch("?scenario=workflow-questions")
    expect(simulatorScenario()).toBe("workflow-questions")
    expect(isWorkflowQuestionsScenario()).toBe(true)
    // It is the workflows-docs account plus two workflows.
    expect(isWorkflowsDocsScenario()).toBe(true)
  })

  it("leaves the default account out of every demo scenario", () => {
    expect(simulatorScenario()).toBe("default")
    expect(isShareMemoryScenario()).toBe(false)
    expect(isWorkflowQuestionsScenario()).toBe(false)
    expect(isWorkflowsDocsScenario()).toBe(false)
  })
})

describe("demo memory persona", () => {
  beforeEach(() => setSearch(""))
  afterEach(() => setSearch(""))

  it("is off without ?demo", () => {
    expect(demoMemoryPersonaActive()).toBe(false)
    expect(isDemoPersonaPair(DEMO_AUSTIN_PAIR)).toBe(false)
  })

  it("is on with ?demo", () => {
    setSearch("?demo")
    expect(demoMemoryPersonaActive()).toBe(true)
    expect(isDemoPersonaPair(DEMO_AUSTIN_PAIR)).toBe(true)
  })

  it("drops a deleted memory from the about-me answer", () => {
    const ask = "What do you know about me?"
    const kept = demoPersonaAboutMeReply(ask, () => false)
    const deleted = demoPersonaAboutMeReply(
      ask,
      (id) => id === DEMO_AUSTIN_PAIR
    )
    expect(kept?.text).toContain("Austin")
    expect(kept?.recalled).toContain(DEMO_AUSTIN_PAIR)
    expect(deleted?.text).not.toContain("Austin")
    expect(deleted?.recalled).not.toContain(DEMO_AUSTIN_PAIR)
    expect(demoPersonaAboutMeReply("hello", () => false)).toBeNull()
  })
})

describe("?demo ChatGPT import", () => {
  it("answers from the imported history once the import is in", () => {
    const ask = "What do you know about me?"
    const before = demoPersonaAboutMeReply(ask, () => false)
    const after = demoPersonaAboutMeReply(ask, () => false, {
      chatGPTImported: true,
    })
    expect(before?.text).not.toContain("ChatGPT")
    expect(after?.text).toContain("ChatGPT history")
    expect(after?.text).toContain("Fernway")
    expect(after?.recalled.slice(0, 3)).toEqual(
      DEMO_CHATGPT_IMPORTED_PAIRS.map((pair) => pair.id)
    )
    expect(demoChatGPTSeedMemories(after?.recalled ?? [])).toHaveLength(3)
  })

  it("previews and commits two years of chats only in ?demo", async () => {
    const { passportRoutes, resetSimulatorPassportJobs } =
      await import("./routes/connectionsPassport")
    const { createRouter } = await import("./routes/router")
    const run = async (search: string) => {
      setSearch(search)
      resetSimulatorPassportJobs()
      const call = createRouter(passportRoutes)
      const form = new FormData()
      form.set("file", new Blob(["{}"]), "export.zip")
      const job = call("/api/v5/passport/import?vendor=chatgpt", "POST", form)
        ?.body as { id: string }
      const preview = call(`/api/v5/passport/jobs/${job.id}`, "GET", null)
        ?.body as { counts: { memories: number }; sample: { title: string }[] }
      call(`/api/v5/passport/jobs/${job.id}/commit`, "POST", {})
      const done = call(`/api/v5/passport/jobs/${job.id}`, "GET", null)
        ?.body as { status: string; skipped: number }
      return { preview, done, imported: demoChatGPTImported() }
    }
    const demo = await run("?demo")
    expect(demo.preview.counts.memories).toBe(842)
    expect(demo.preview.sample[0]?.title).toBe("Fernway onboarding critique")
    expect(demo.done).toMatchObject({ status: "done", skipped: 0 })
    expect(demo.imported).toBe(true)
    const plain = await run("")
    expect(plain.preview.counts.memories).toBe(128)
    expect(plain.done.skipped).toBe(4)
    expect(plain.imported).toBe(false)
  })
})

describe("share-memory chat turn", () => {
  const QUESTION = "Where did Maya say to eat in Alfama?"
  let n = 0
  const record = () => ({ id: `pair-${++n}` })
  const run = async (subscribed: boolean, input = QUESTION) => {
    const opts = { input, sessionId: "s" } as unknown as PromptOptions
    const turn = shareMemoryTurn(opts, input, record, () => subscribed)
    await vi.runAllTimersAsync()
    return turn
  }

  beforeEach(() => {
    vi.useFakeTimers()
    setSearch("")
  })
  afterEach(() => {
    vi.useRealTimers()
    setSearch("")
  })

  it("does nothing outside the scenario", async () => {
    expect(await run(true)).toBeUndefined()
  })

  it("answers from Maya's Space only once Sam subscribes", async () => {
    setSearch("?demo&scenario=share-memory-friend")
    const before = await run(false)
    const after = await run(true)
    expect(before).toMatch(/couldn't find/)
    expect(after).toContain("Tasca Sete Andorinhas")
    expect(after).not.toBe(before)
  })

  it("leaves Sam's other questions to the default stream", async () => {
    setSearch("?scenario=share-memory-friend")
    expect(await run(true, "What's the weather?")).toBeUndefined()
  })
})

describe("share-memory friendships", () => {
  afterEach(() => {
    setSearch("")
    vi.resetModules()
  })

  // The fixture is built when the module loads, so each side loads it fresh.
  const friendsOf = async (search: string) => {
    setSearch(search)
    vi.resetModules()
    const { z } = await import("zod")
    const { fetchDittoAPI } = await import("./mockFetchDittoAPI")
    const { SIMULATOR_USER_ID } = await import("./simulatorConfig")
    const result = await fetchDittoAPI(
      `/api/v4/users/${SIMULATOR_USER_ID}/friends`,
      z.unknown()
    )
    if (result.err) throw result.err
    // Each friendship's other person.
    return (result.ok as Array<{ friend: { username: string } | null }>).map(
      (friendship) => friendship.friend?.username
    )
  }

  it("gives Sam Maya as a friend, never himself", async () => {
    const sam = await friendsOf("?demo&scenario=share-memory-friend")
    expect(sam).toContain("mayarivera")
    expect(sam).not.toContain("sampatel")
    expect(sam).not.toContain(undefined)
  })

  it("gives Maya Sam as an accepted friend", async () => {
    const maya = await friendsOf("?demo&scenario=share-memory")
    expect(maya).toContain("sampatel")
    expect(maya).not.toContain("mayarivera")
  })
})

describe("demo memory persona after a delete", () => {
  const austinGone = (id: string) => id === DEMO_AUSTIN_PAIR

  it("reads the whole new city in any case", () => {
    const ask = (text: string) =>
      demoPersonaAboutMeReply(text, austinGone)?.text ?? ""
    expect(
      ask("I moved to New York in May. What do you know about me?")
    ).toContain("living in New York with")
    expect(ask("i moved to denver, what do you know about me now?")).toContain(
      "living in Denver with"
    )
    expect(ask("What do you know about me? I moved to denver ")).toContain(
      "living in Denver with"
    )
  })

  it("drops a subject whose only memory is deleted, from lists and the graph", () => {
    const titles = (rows: { subjectText: string }[]) =>
      rows.map((row) => row.subjectText)
    expect(titles(demoPersonaSubjects(() => false))).toContain("Austin")
    expect(titles(demoPersonaSubjects(austinGone))).not.toContain("Austin")

    const graph = demoPersonaGraph(new URLSearchParams(), austinGone)
    expect(graph.nodes.map((node) => node.id)).not.toContain(
      DEMO_AUSTIN_SUBJECT
    )
    for (const edge of graph.edges as { src: string; dst: string }[]) {
      expect(edge.src).not.toBe(DEMO_AUSTIN_SUBJECT)
      expect(edge.dst).not.toBe(DEMO_AUSTIN_SUBJECT)
    }
  })
})

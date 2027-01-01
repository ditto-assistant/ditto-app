import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SessionSchema } from "@/api/sessions"
import { fetchWithDittoHeaders } from "./mockFetch"
import { fetchDittoAPI } from "./mockFetchDittoAPI"
import {
  handleMockAgentSettings,
  isMockAgentSettingsPath,
} from "./mockAgentSettings"
import { simulatorChatAgentRows, simulatorSessions } from "./mockChatState"
import { restoreSimulatorSessionMetadata } from "./simulatorSessionMetadata"
import { restoreSimulatorSessionTitles } from "./simulatorSessionTitles"
import {
  clearSimulatorOverrides,
  setSimulatorOverride,
} from "./simulatorOverrides"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

const base = `/api/v3/users/${SIMULATOR_USER_ID}/sessions`
const trainsURL = `/api/v4/users/${SIMULATOR_USER_ID}/thought-trains`
const mainId = "sim-agent-research-main"
const sessions = structuredClone(simulatorSessions)
const agents = structuredClone(simulatorChatAgentRows)
const initialTrains = JSON.stringify(
  (handleMockAgentSettings(trainsURL)!.body as { thought_trains: unknown })
    .thought_trains
)
let network: ReturnType<typeof vi.fn>

beforeEach(() => {
  const saved = new Map([["ditto-simulator-thought-trains", initialTrains]])
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  })
  network = vi.fn(() => {
    throw new Error("Unexpected real API fallthrough")
  })
  vi.stubGlobal("fetch", network)
})
afterEach(() => {
  expect(network).not.toHaveBeenCalled()
  clearSimulatorOverrides()
  vi.unstubAllGlobals()
  simulatorSessions.splice(
    0,
    simulatorSessions.length,
    ...structuredClone(sessions)
  )
  simulatorChatAgentRows.splice(
    0,
    simulatorChatAgentRows.length,
    ...structuredClone(agents)
  )
})

describe("canonical simulator agent configuration", () => {
  it("serves native and connected full main sessions, never a collection or current child", async () => {
    for (const id of [mainId, "external:inference-sim-ep"]) {
      const path = `${base}/${encodeURIComponent(id)}`
      const result = await fetchDittoAPI(path, SessionSchema)
      expect(result.err).toBeUndefined()
      expect(result.ok).toMatchObject({ id, threadKind: "main" })
      const raw = await fetchWithDittoHeaders(path)
      expect(SessionSchema.parse(await raw.json())).toEqual(result.ok)
    }
    const research = await fetchWithDittoHeaders(`${base}/${mainId}`)
    expect((await research.json()).metadata).toMatchObject({
      description: "Synthesize research with primary-source evidence.",
      thought_train_id: 71001,
      allowed_tools: ["search_memory"],
    })
  })

  it("does not leak another graph or synthesize a missing main session", async () => {
    for (const path of [
      `${base}/${mainId}?kg=app_sim_research`,
      `${base}/missing`,
      `${base.replace(SIMULATOR_USER_ID, "other-user")}/${mainId}`,
    ]) {
      expect((await fetchWithDittoHeaders(path)).status).toBe(404)
    }
    expect(isMockAgentSettingsPath(`${trainsURL}/unimplemented-route`)).toBe(
      false
    )
  })

  it("replays exact title/config writes on reload and mirrors main-name propagation without changing children", async () => {
    const before = structuredClone(simulatorSessions)
    const metadata = {
      ...before.find((row) => row.id === mainId)!.metadata,
      description: "Updated evidence policy",
    }
    const saved = await fetchWithDittoHeaders(`${base}/${mainId}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: "Evidence agent",
        allowedTools: [],
        metadata,
      }),
    })
    expect(saved.status).toBe(200)
    const reloaded = structuredClone(before)
    restoreSimulatorSessionTitles(reloaded)
    restoreSimulatorSessionMetadata(reloaded)
    expect(reloaded.find((row) => row.id === mainId)).toMatchObject({
      title: "Evidence agent",
      metadata: { ...metadata, allowed_tools: [] },
    })
    expect(reloaded.filter((row) => row.id !== mainId)).toEqual(
      before.filter((row) => row.id !== mainId)
    )
    expect(
      simulatorChatAgentRows.find((row) => row.id === "sim-chat-agent")?.name
    ).toBe("Evidence agent")
    await fetchWithDittoHeaders(`${base}/sim-agent-research-t1`, {
      method: "PATCH",
      body: JSON.stringify({ title: "Child only" }),
    })
    expect(
      simulatorChatAgentRows.find((row) => row.id === "sim-chat-agent")?.name
    ).toBe("Evidence agent")
    expect(
      simulatorSessions.find((row) => row.id === mainId)?.metadata
    ).toEqual({ ...metadata, allowed_tools: [] })
  })

  it("replaces metadata wholesale but preserves connector fields when supplied and maps allowedTools separately", async () => {
    const id = "external:inference-sim-ep"
    const original = simulatorSessions.find((row) => row.id === id)!
    const metadata = {
      ...original.metadata,
      description: "Review pull requests",
    }
    const updated = await fetchDittoAPI(
      `${base}/${encodeURIComponent(id)}`,
      SessionSchema,
      {
        method: "PATCH",
        body: {
          title: "Code reviewer",
          metadata,
          allowedTools: ["search_memory"],
        },
      }
    )
    expect(updated.ok?.metadata).toEqual({
      ...metadata,
      allowed_tools: ["search_memory"],
    })
    expect(simulatorChatAgentRows.find((row) => row.id === id)?.name).toBe(
      "Code reviewer"
    )
    const replaced = await fetchWithDittoHeaders(`${base}/${mainId}`, {
      method: "PATCH",
      body: JSON.stringify({ metadata: { description: "Whole replacement" } }),
    })
    expect((await replaced.json()).metadata).toEqual({
      description: "Whole replacement",
      // The server keeps the tool list through a metadata replace.
      allowed_tools: ["search_memory"],
    })
  })

  it("returns stable saved item IDs, persists add/delete, and creates an empty agent's context", async () => {
    const initial = await (await fetchWithDittoHeaders(trainsURL)).json()
    expect(initial.thought_trains[0]).toMatchObject({
      id: 71001,
      items: [
        { id: 71002, item_type: "subject" },
        { id: 71003, item_type: "note" },
      ],
    })
    const created = await (
      await fetchWithDittoHeaders(trainsURL, {
        method: "POST",
        body: JSON.stringify({ name: "Coding context" }),
      })
    ).json()
    const body = {
      item_type: "note",
      reference_id: "new-note",
      label: "Review tests",
      content: "Review tests",
    }
    const item = await (
      await fetchWithDittoHeaders(`${trainsURL}/${created.id}/items`, {
        method: "POST",
        body: JSON.stringify(body),
      })
    ).json()
    expect(item).toEqual({ ...body, id: expect.any(Number) })
    expect(item.id).not.toBe(created.id)
    const persisted = JSON.parse(
      localStorage.getItem("ditto-simulator-thought-trains")!
    )
    expect(
      persisted.find((train: { id: number }) => train.id === created.id).items
    ).toEqual([item])
    const edited = {
      label: "Review tests first",
      content: "Review tests first",
    }
    expect(
      (
        await fetchWithDittoHeaders(
          `${trainsURL}/${created.id}/items/${item.id}/content`,
          { method: "PATCH", body: JSON.stringify(edited) }
        )
      ).status
    ).toBe(204)
    const afterEdit = await (await fetchWithDittoHeaders(trainsURL)).json()
    expect(
      afterEdit.thought_trains.find(
        (train: { id: number }) => train.id === created.id
      ).items
    ).toEqual([{ ...item, ...edited }])
    expect(
      (
        await fetchWithDittoHeaders(
          `${trainsURL}/${created.id}/items/${item.id}`,
          { method: "DELETE" }
        )
      ).status
    ).toBe(204)
    const reloaded = await (await fetchWithDittoHeaders(trainsURL)).json()
    expect(
      reloaded.thought_trains.find(
        (train: { id: number }) => train.id === created.id
      ).items
    ).toEqual([])
    expect(
      (
        await fetchWithDittoHeaders(`${trainsURL}/999/items`, {
          method: "POST",
          body: JSON.stringify(body),
        })
      ).status
    ).toBe(404)
  })

  it("fails a raw context write once without mutation, then supports retry and load errors", async () => {
    const path = `${trainsURL}/71001/items`
    setSimulatorOverride(path, {
      method: "POST",
      status: 503,
      times: 1,
      body: { error: "Unavailable" },
    })
    const options = {
      method: "POST",
      body: JSON.stringify({
        item_type: "note",
        reference_id: "retry-note",
        label: "Retry note",
      }),
    }
    expect((await fetchWithDittoHeaders(path, options)).status).toBe(503)
    const before = await (await fetchWithDittoHeaders(trainsURL)).json()
    expect(before.thought_trains[0].items).toHaveLength(2)
    expect((await fetchWithDittoHeaders(path, options)).status).toBe(201)
    const after = await (await fetchWithDittoHeaders(trainsURL)).json()
    expect(after.thought_trains[0].items).toHaveLength(3)
    setSimulatorOverride(trainsURL, { method: "GET", status: 503, times: 1 })
    expect((await fetchWithDittoHeaders(trainsURL)).status).toBe(503)
    expect((await fetchWithDittoHeaders(trainsURL)).status).toBe(200)
  })
})

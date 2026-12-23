import { afterEach, describe, expect, it } from "vitest"
import { ConnectorThreadMemorySavingSchema } from "@/api/connectors"
import {
  muteSimulatorThread,
  simulatorSessions,
  unmuteSimulatorThread,
} from "./mockChatState"
import { fetchDittoAPI } from "./mockFetchDittoAPI"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

const connected = () => {
  const session = simulatorSessions.find(
    (row) => row.type === "external" && row.metadata?.provider
  )
  if (!session) throw new Error("simulator has no connected chat")
  return session
}

const url = (id: string) =>
  `/api/v5/users/${SIMULATOR_USER_ID}/connector-threads/${encodeURIComponent(id)}/memory-saving`

const put = (id: string, body: unknown) =>
  fetchDittoAPI(url(id), ConnectorThreadMemorySavingSchema, {
    method: "PUT",
    body,
  })

describe("memory-saving simulator mock", () => {
  afterEach(() => localStorage.clear())

  it("accepts a JSON string body, as fetch sends it", async () => {
    const { id } = connected()
    const off = await put(id, JSON.stringify({ enabled: false }))
    expect(off.err).toBeUndefined()
    expect(off.ok).toMatchObject({ sessionId: id, memorySaving: false })
    const on = await put(id, JSON.stringify({ enabled: true }))
    expect(on.ok).toMatchObject({ memorySaving: true, catchUpQueued: true })
  })

  it("accepts an object body", async () => {
    const { id } = connected()
    const result = await put(id, { enabled: false })
    expect(result.ok).toMatchObject({ memorySaving: false })
  })

  it("keeps the 400 for malformed or non-boolean bodies", async () => {
    const { id } = connected()
    for (const body of ["{not json", JSON.stringify({ enabled: "yes" })]) {
      const result = await put(id, body)
      expect(result.ok).toBeUndefined()
      expect(result.err).toBeDefined()
    }
  })

  it("refuses enabling saving while muted with 409 and persists explicit disable across unmute", async () => {
    const { id } = connected()
    await put(id, { enabled: true })
    muteSimulatorThread({ sessionId: id, scope: "until_revoked" })

    const refused = await put(id, { enabled: true })
    expect(refused.ok).toBeUndefined()
    expect(refused.err).toBeDefined()

    const disabled = await put(id, { enabled: false })
    expect(disabled.err).toBeUndefined()
    expect(disabled.ok).toMatchObject({
      sessionId: id,
      memorySaving: false,
      catchUpQueued: false,
    })

    unmuteSimulatorThread(id)
    expect(connected().memorySaving).toBe(false)
    await put(id, { enabled: true })
  })
})

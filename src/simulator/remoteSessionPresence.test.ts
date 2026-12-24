import { describe, expect, it } from "vitest"
import { z } from "zod"
import {
  CommandCatalogSchema,
  SessionControlSchema,
  SubmitTurnResponseSchema,
} from "@/api/sessionControl"
import { fetchDittoAPIOrThrow } from "./mockFetchDittoAPI"

describe("simulator remote session presence", () => {
  it("does not include query parameters in directory or launch IDs", async () => {
    const directory = await fetchDittoAPIOrThrow(
      "/api/v5/sessions/active?graphKgId=",
      z.object({
        sessions: z.array(
          z.object({ sessionId: z.string(), online: z.boolean() })
        ),
      })
    )
    expect(directory.sessions).toContainEqual({
      sessionId: "deadbeef-8886-4f4e-9462-ca5a0978cc5b",
      online: false,
    })
    const offline = await fetchDittoAPIOrThrow(
      "/api/v5/sessions/deadbeef-8886-4f4e-9462-ca5a0978cc5b?graphKgId=&controlId=deadbeef-8886-4f4e-9462-ca5a0978cc5b",
      SessionControlSchema
    )
    expect(offline.online).toBe(false)
    expect(offline.host?.online).toBe(true)
  })
  it("routes the active-named session command catalog independently of the directory", async () => {
    const commands = await fetchDittoAPIOrThrow(
      "/api/v5/sessions/active/commands",
      CommandCatalogSchema
    )
    expect(commands.mode).toBe("tui")
    expect(commands.commands.length).toBeGreaterThan(0)
  })
  it("resolves raw launch IDs separately from the device connection", async () => {
    const online = await fetchDittoAPIOrThrow(
      "/api/v5/sessions/9e9a93c3-8886-4f4e-9462-ca5a0978cc5b",
      SessionControlSchema
    )
    const offline = await fetchDittoAPIOrThrow(
      "/api/v5/sessions/deadbeef-8886-4f4e-9462-ca5a0978cc5b",
      SessionControlSchema
    )
    expect(online.online).toBe(true)
    expect(offline.host?.online).toBe(true)
    expect(offline.online).toBe(false)
  })

  it("lists the disconnected session and does not queue rejected delivery", async () => {
    const directory = await fetchDittoAPIOrThrow(
      "/api/v5/sessions/active",
      z.object({
        sessions: z.array(
          z.object({ sessionId: z.string(), online: z.boolean() })
        ),
      })
    )
    expect(directory.sessions).toContainEqual({
      sessionId: "deadbeef-8886-4f4e-9462-ca5a0978cc5b",
      online: false,
    })
    const result = await fetchDittoAPIOrThrow(
      "/api/v5/sessions/deadbeef-8886-4f4e-9462-ca5a0978cc5b/turns",
      SubmitTurnResponseSchema,
      {
        method: "POST",
        body: { text: "synthetic offline turn", attachmentIds: [] },
      }
    )
    expect(result).toMatchObject({ status: "host_offline", queued: false })
  })
})

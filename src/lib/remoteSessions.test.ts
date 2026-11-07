import { describe, expect, it } from "vitest"
import type { Session } from "@/api/sessions"
import { remoteSessionId, sessionConnectionLabel } from "./remoteSessions"

const session = (
  metadata: Session["metadata"],
  id = "external:inference-cc6e95a1206b"
) => ({ id, metadata }) as Session

describe("remote session identity", () => {
  it("addresses a shared Router transcript by its host launch id", () => {
    const row = session({
      kind: "inference_endpoint",
      inference: { session: "dfd1e0b3-195e-4268-a9fa-b59b38b81a31" },
    })
    expect(remoteSessionId(row)).toBe("dfd1e0b3-195e-4268-a9fa-b59b38b81a31")
    expect(sessionConnectionLabel(row)).toBe("Router")
  })
  it("keeps endpoint main threads and Ditto Code tasks out of host control", () => {
    expect(
      remoteSessionId(session({ inference: { session: "" } }))
    ).toBeUndefined()
    expect(
      remoteSessionId(
        session({
          codeTask: { jobId: "job" },
          inference: { session: "launch" },
        })
      )
    ).toBeUndefined()
    expect(remoteSessionId(undefined)).toBeUndefined()
  })
  it("keeps native Channels distinct from Router sessions and passive MCP history", () => {
    const row = session({
      remoteControl: {
        sessionId: "native-launch",
        inference: "native",
        transport: "channels",
      },
    })
    row.threadKind = "mcp_session"
    expect(remoteSessionId(row)).toBe("native-launch")
    expect(sessionConnectionLabel(row)).toBe("MCP only · Channels")
    expect(
      remoteSessionId({
        ...row,
        metadata: { inference: { session: "legacy-mcp-key" } },
        threadKind: "mcp_session",
      })
    ).toBeUndefined()
    expect(
      sessionConnectionLabel({
        ...row,
        metadata: { inference: { session: "legacy-mcp-key" } },
        threadKind: "mcp_session",
      })
    ).toBe("MCP session")
  })
})

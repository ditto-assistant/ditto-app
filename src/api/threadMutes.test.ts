import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  listMutedThreads,
  listThreadMuteAudit,
  muteThread,
  unmuteThread,
} from "./threadMutes"

const fetchDittoAPIMock = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => fetchDittoAPIMock(...args),
}))

describe("threadMutes API client", () => {
  beforeEach(() => {
    fetchDittoAPIMock.mockReset()
  })

  it("lists muted threads with optional filters", async () => {
    fetchDittoAPIMock.mockResolvedValue({
      ok: {
        mutedThreads: [
          {
            sessionId: "muted:github:acme/repo#42",
            source: "github",
            sourceThreadId: "acme/repo#42",
            label: "GitHub PR #42 notifications",
            scope: "until_revoked",
            active: true,
            mutedBy: "agent",
            changedAt: "2026-12-08T18:00:00Z",
          },
        ],
      },
    })

    const res = await listMutedThreads(
      { source: "github", includeExpired: true },
      { uid: "user-1" } as never
    )

    expect(res.ok).toHaveLength(1)
    expect(res.ok?.[0]?.sessionId).toBe("muted:github:acme/repo#42")
    const [urlBuilder, , options] = fetchDittoAPIMock.mock.calls[0]
    expect(
      typeof urlBuilder === "function" ? urlBuilder("user-1") : urlBuilder
    ).toBe(
      "/api/v5/users/user-1/muted-threads?source=github&include_expired=true"
    )
    expect(options).toEqual(expect.objectContaining({ method: "GET" }))
  })

  it("mutes a thread with target and scope", async () => {
    fetchDittoAPIMock.mockResolvedValue({
      ok: {
        mutedThread: {
          sessionId: "muted:slack:C123:1730000000.000100",
          source: "slack",
          sourceThreadId: "C123:1730000000.000100",
          scope: "until_time",
          mutedUntil: "2026-12-09T18:00:00Z",
          active: true,
          mutedBy: "user",
          changedAt: "2026-12-08T18:00:00Z",
        },
        auditId: "audit-1",
      },
    })

    const res = await muteThread(
      {
        source: "slack",
        sourceThreadId: "C123:1730000000.000100",
        scope: "until_time",
        mutedUntil: "2026-12-09T18:00:00Z",
        label: "CI alerts thread",
      },
      { uid: "user-1" } as never
    )

    expect(res.ok?.auditId).toBe("audit-1")
    const [urlBuilder, , options] = fetchDittoAPIMock.mock.calls[0]
    expect(
      typeof urlBuilder === "function" ? urlBuilder("user-1") : urlBuilder
    ).toBe("/api/v5/users/user-1/muted-threads")
    expect(options).toEqual(
      expect.objectContaining({
        method: "POST",
        body: expect.objectContaining({
          source: "slack",
          sourceThreadId: "C123:1730000000.000100",
          scope: "until_time",
          mutedUntil: "2026-12-09T18:00:00Z",
        }),
      })
    )
  })

  it("unmutes a thread immediately via DELETE", async () => {
    fetchDittoAPIMock.mockResolvedValue({
      ok: {
        sessionId: "external:slack-C123",
        unmuted: true,
        auditId: "audit-2",
      },
    })

    const res = await unmuteThread("external:slack-C123", "user requested", {
      uid: "user-1",
    } as never)

    expect(res.ok?.unmuted).toBe(true)
    const [urlBuilder, , options] = fetchDittoAPIMock.mock.calls[0]
    expect(
      typeof urlBuilder === "function" ? urlBuilder("user-1") : urlBuilder
    ).toBe(
      "/api/v5/users/user-1/muted-threads/external%3Aslack-C123?reason=user%20requested"
    )
    expect(options).toEqual(expect.objectContaining({ method: "DELETE" }))
  })

  it("fetches sanitized audit entries", async () => {
    fetchDittoAPIMock.mockResolvedValue({
      ok: {
        entries: [
          {
            id: "audit-1",
            sessionId: "external:slack-C123",
            action: "muted",
            scope: "until_revoked",
            actor: "agent",
            createdAt: "2026-12-08T18:00:00Z",
          },
        ],
      },
    })

    const res = await listThreadMuteAudit(
      { sessionId: "external:slack-C123", limit: 10 },
      { uid: "user-1" } as never
    )

    expect(res.ok).toHaveLength(1)
    expect(res.ok?.[0]?.action).toBe("muted")
  })

  it("handles empty successful responses for list endpoints", async () => {
    fetchDittoAPIMock.mockResolvedValue({ ok: undefined })

    const mutesRes = await listMutedThreads({}, { uid: "user-1" } as never)
    expect(mutesRes).toEqual({ ok: [] })

    const auditRes = await listThreadMuteAudit({}, { uid: "user-1" } as never)
    expect(auditRes).toEqual({ ok: [] })
  })
})

import { afterEach, describe, expect, it, vi } from "vitest"
import {
  discoverAndIndexAgentTraces,
  FLAG_DESKTOP_AGENT_TRACE_BACKUP,
  getAgentTraceBackupStatus,
  runEncryptedAgentTraceBackup,
  searchLocalAgentTraces,
} from "./agentTraceBackup"

describe("agentTraceBackup renderer client", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("exports the canonical desktop_agent_trace_backup flag name", () => {
    expect(FLAG_DESKTOP_AGENT_TRACE_BACKUP).toBe("desktop_agent_trace_backup")
  })

  it("fails closed with flag_disabled and makes zero IPC calls when flag is OFF", async () => {
    const statusSpy = vi.fn()
    const indexSpy = vi.fn()
    const searchSpy = vi.fn()
    const backupSpy = vi.fn()
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      agentTraceBackup: {
        status: statusSpy,
        discoverAndIndex: indexSpy,
        search: searchSpy,
        backupNow: backupSpy,
        wipeLocal: vi.fn(),
      },
    }

    expect(await getAgentTraceBackupStatus({ flagEnabled: false })).toEqual({
      ok: false,
      code: "flag_disabled",
    })
    expect(await discoverAndIndexAgentTraces({ flagEnabled: false })).toEqual({
      ok: false,
      code: "flag_disabled",
    })
    expect(
      await searchLocalAgentTraces({ flagEnabled: false, query: "test" })
    ).toEqual({
      ok: false,
      code: "flag_disabled",
    })
    expect(
      await runEncryptedAgentTraceBackup({
        flagEnabled: false,
        userId: "u1",
        apiBase: "https://api.heyditto.ai",
        authToken: "tok",
      })
    ).toEqual({
      ok: false,
      code: "flag_disabled",
    })

    expect(statusSpy).not.toHaveBeenCalled()
    expect(indexSpy).not.toHaveBeenCalled()
    expect(searchSpy).not.toHaveBeenCalled()
    expect(backupSpy).not.toHaveBeenCalled()
  })

  it("returns unsupported_web on browsers without Electron bridge", async () => {
    expect(await getAgentTraceBackupStatus({ flagEnabled: true })).toEqual({
      ok: false,
      code: "unsupported_web",
    })
  })

  it("rejects untrusted non-Ditto API origins before invoking Electron IPC", async () => {
    const backupSpy = vi.fn()
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      agentTraceBackup: {
        status: vi.fn(),
        discoverAndIndex: vi.fn(),
        search: vi.fn(),
        backupNow: backupSpy,
        wipeLocal: vi.fn(),
      },
    }

    for (const badOrigin of [
      "https://evil.example.com",
      "https://api.heyditto.ai.evil.com",
      "http://api.heyditto.ai",
      "https://user:pass@api.heyditto.ai",
    ]) {
      expect(
        await runEncryptedAgentTraceBackup({
          flagEnabled: true,
          userId: "u1",
          apiBase: badOrigin,
          authToken: "secret-token",
        })
      ).toEqual({
        ok: false,
        code: "invalid_input",
      })
    }
    expect(backupSpy).not.toHaveBeenCalled()
  })
})

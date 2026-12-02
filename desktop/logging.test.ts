import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  DesktopFileLogger,
  formatDesktopLogDetail,
  sanitizeDesktopLogValue,
} from "./logging"

describe("desktop logging", () => {
  it("redacts query strings and fragments from URLs", () => {
    expect(
      sanitizeDesktopLogValue(
        "Blocked https://assistant.heyditto.ai/__/auth/handler?code=abc&state=xyz#id_token=secret"
      )
    ).toBe(
      "Blocked https://assistant.heyditto.ai/__/auth/handler?[redacted]#[redacted]"
    )
  })

  it("removes URL userinfo from messages and error stacks", () => {
    const error = new Error(
      "Failed https://person:p%40ssword@example.com/api?token=secret"
    )
    error.stack = "at http://alice:other-secret@example.com/path#token"
    const formatted = formatDesktopLogDetail(error)
    expect(formatted).toContain("https://example.com/api?[redacted]")
    expect(formatted).toContain("http://example.com/path#[redacted]")
    for (const secret of ["person", "p%40ssword", "alice", "other-secret"]) {
      expect(formatted).not.toContain(secret)
    }
  })

  it("redacts common secret assignments outside URLs", () => {
    expect(
      sanitizeDesktopLogValue(
        "access_token=abc refresh-token=def api_key=ghi session_id=jkl"
      )
    ).toBe(
      "access_token=[redacted] refresh-token=[redacted] api_key=[redacted] session_id=[redacted]"
    )
  })

  it("redacts common secret headers outside URLs", () => {
    expect(
      sanitizeDesktopLogValue(
        "Authorization: Bearer abc\nCookie: session=def\nSet-Cookie: refresh=ghi"
      )
    ).toBe(
      "Authorization: [redacted]\nCookie: [redacted]\nSet-Cookie: [redacted]"
    )
  })

  it("formats errors without leaking URL credentials from messages or stacks", () => {
    const error = new Error(
      "Failed https://example.com/callback?token=abc&state=xyz"
    )
    error.stack =
      "Error: token=abc\n    at https://example.com/source.js?api_key=secret:1:1"

    const formatted = formatDesktopLogDetail(error)

    expect(formatted).toContain("https://example.com/callback?[redacted]")
    expect(formatted).toContain("token=[redacted]")
    expect(formatted).toContain("https://example.com/source.js?[redacted]")
    expect(formatted).not.toContain("abc")
    expect(formatted).not.toContain("secret")
  })

  it("formats unknown values through the same sanitizer", () => {
    expect(formatDesktopLogDetail("state=oauth-state")).toBe("state=[redacted]")
  })

  it("deduplicates identical bursts within the window and rotates oversized logs", () => {
    const dir = mkdtempSync(join(tmpdir(), "ditto-desktop-log-"))
    try {
      const logPath = join(dir, "desktop.log")
      let nowMs = Date.parse("2026-12-02T10:00:00.000Z")
      const logger = new DesktopFileLogger({
        getLogPath: () => logPath,
        maxBytes: 400,
        dedupeWindowMs: 60_000,
        now: () => nowMs,
      })

      for (let i = 0; i < 100; i += 1) {
        logger.log(
          "Residential egress link failed",
          new Error("Residential egress tunnel disconnected.")
        )
        nowMs += 100
      }

      const firstPass = readFileSync(logPath, "utf8")
      expect(
        firstPass.match(/Residential egress link failed/g)?.length ?? 0
      ).toBe(1)

      // Advancing past dedupeWindowMs emits the suppressed count once.
      nowMs += 60_000
      logger.log(
        "Residential egress link failed",
        new Error("Residential egress tunnel disconnected.")
      )
      const secondPass = readFileSync(logPath, "utf8")
      expect(secondPass).toContain("suppressed 99 identical repeats")

      // Distinct entries exceeding maxBytes trigger rotation to desktop.log.1.
      for (let i = 0; i < 6; i += 1) {
        logger.log(
          `Distinct error ${i}`,
          new Error(`Detail payload ${i} `.repeat(8))
        )
      }
      expect(existsSync(`${logPath}.1`)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

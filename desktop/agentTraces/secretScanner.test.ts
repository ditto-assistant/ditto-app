import { describe, expect, it } from "vitest"
import {
  scanAndRedactSecrets,
  scanAndRedactSecretsIncremental,
} from "./secretScanner"

describe("scanAndRedactSecrets", () => {
  it("redacts API keys, GitHub PATs, AWS keys, PEM blocks, JWTs, and DB URLs", () => {
    const sample = [
      "export OPENAI_API_KEY=sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz123456",
      "export ANTHROPIC_API_KEY=sk-ant-api03-1234567890abcdefghijklmnop",
      "gh auth token: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890",
      "fine-grained: github_pat_11ABCDEFG_0123456789abcdefghijklmno",
      "aws key: AKIAIOSFODNN7EXAMPLE",
      "db: postgres://admin:Sup3rSecretPw!@db.internal.local:5432/prod",
      "jwt: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
      "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC\n-----END PRIVATE KEY-----",
      "ditto key: ditto_mcp_abcdef0123456789abcdef0123456789",
    ].join("\n")

    const result = scanAndRedactSecrets(sample)

    expect(result.donationQuarantined).toBe(true)
    expect(result.findingCount).toBeGreaterThanOrEqual(9)
    expect(result.redactedText).not.toContain("sk-proj-")
    expect(result.redactedText).not.toContain("sk-ant-")
    expect(result.redactedText).not.toContain("ghp_")
    expect(result.redactedText).not.toContain("github_pat_")
    expect(result.redactedText).not.toContain("AKIAIOSFODNN7EXAMPLE")
    expect(result.redactedText).not.toContain("Sup3rSecretPw!")
    expect(result.redactedText).not.toContain(
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"
    )
    expect(result.redactedText).not.toContain(
      "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC"
    )
    expect(result.redactedText).not.toContain("ditto_mcp_")
    expect(result.redactedText).toContain("[REDACTED:PRIVATE_KEY_BLOCK]")
    expect(result.redactedText).toContain("[REDACTED:GITHUB_TOKEN]")
    expect(result.redactedText).toContain("[REDACTED:AWS_ACCESS_KEY]")
  })

  it("leaves ordinary code and prose untouched without false positives", () => {
    const clean = [
      "Fixed the race condition in pkg/services/resourcebilling/storage.go",
      "Commit sha: 3236262b6c and file path /Users/dev/project/src/index.ts",
      "The token expired after 30 minutes so we refreshed the session.",
    ].join("\n")

    const result = scanAndRedactSecrets(clean)
    expect(result.findingCount).toBe(0)
    expect(result.donationQuarantined).toBe(false)
    expect(result.redactedText).toBe(clean)
  })

  it("flags high-entropy tokens in credential context", () => {
    const line = "signing_secret: 9f8e7d6c5b4a39281726354453627180a9b8c7d6"
    const result = scanAndRedactSecrets(line)
    expect(result.findingCount).toBeGreaterThanOrEqual(1)
    expect(result.donationQuarantined).toBe(true)
    expect(result.redactedText).not.toContain(
      "9f8e7d6c5b4a39281726354453627180a9b8c7d6"
    )
  })

  it("incrementally scans large newline-dense text without dropping boundary PEM blocks", () => {
    const filler = "normal trace line\n".repeat(400)
    const pem =
      "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj\n-----END PRIVATE KEY-----\n"
    const big =
      filler +
      pem +
      filler +
      "token: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890\n"
    const res = scanAndRedactSecretsIncremental(big, 4096)
    expect(res.findingCount).toBe(2)
    expect(res.redactedText).not.toContain("MIIEvQIBADAN")
    expect(res.redactedText).not.toContain("ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ")
    expect(res.redactedText).toContain("[REDACTED:PRIVATE_KEY_BLOCK]")
    expect(res.redactedText).toContain("[REDACTED:GITHUB_TOKEN]")
  })

  it("never splits a credential inside an oversized >64 KiB single line and stays window-bounded", () => {
    const prefix = "a".repeat(4090)
    const token = "ghp_OversizedLineBoundarySecret1234567890"
    const suffix = "b".repeat(70_000)
    const singleLongLine = `${prefix}${token}${suffix}`
    const windowSizes: number[] = []
    const res = scanAndRedactSecretsIncremental(singleLongLine, 4096, (len) =>
      windowSizes.push(len)
    )
    expect(res.findingCount).toBe(1)
    expect(res.redactedText).not.toContain("ghp_OversizedLineBoundarySecret")
    expect(res.redactedText).toContain("[REDACTED:GITHUB_TOKEN]")
    // Must process in multiple bounded windows instead of scanning the full 74 KiB at once.
    expect(windowSizes.length).toBeGreaterThan(10)
    expect(Math.max(...windowSizes)).toBeLessThanOrEqual(4096 + 8192)
  })

  it("redacts credential assignments with inner separators and values longer than 512 chars", () => {
    const innerSep = "client_secret: 12345678=supersecretvalue"
    const innerRes = scanAndRedactSecrets(innerSep)
    expect(innerRes.findingCount).toBe(1)
    expect(innerRes.redactedText).not.toContain("supersecretvalue")

    const longBareTail = "TAILSECRET999999"
    const longBare = `api_key=1${"x".repeat(600)}${longBareTail}`
    const bareRes = scanAndRedactSecrets(longBare)
    expect(bareRes.findingCount).toBe(1)
    expect(bareRes.redactedText).not.toContain(longBareTail)

    const longQuotedTail = "QUOTEDTAIL888888"
    const longQuoted = `password: "1${"y".repeat(600)}${longQuotedTail}"`
    const quotedRes = scanAndRedactSecrets(longQuoted)
    expect(quotedRes.findingCount).toBe(1)
    expect(quotedRes.redactedText).not.toContain(longQuotedTail)
  })

  it("treats := as one separator so ordinary Go assignments are not falsely flagged", () => {
    const benign = 'password := "hello"'
    const benignRes = scanAndRedactSecrets(benign)
    expect(benignRes.findingCount).toBe(0)
    expect(benignRes.donationQuarantined).toBe(false)
    expect(benignRes.redactedText).toBe(benign)

    const secret = 'password := "hunter2!secret"'
    const secretRes = scanAndRedactSecrets(secret)
    expect(secretRes.findingCount).toBe(1)
    expect(secretRes.donationQuarantined).toBe(true)
    expect(secretRes.redactedText).not.toContain("hunter2")
  })

  it("never leaks quoted or comma/semicolon credential values straddling window cuts", () => {
    const quotedSecret = "QUOTED_BOUNDARY_SECRET_987654"
    const quotedLine = `${"a ".repeat(2040)}password = "alpha beta gamma ${quotedSecret}" ${"b ".repeat(2040)}`
    const quotedWindows: number[] = []
    const quotedRes = scanAndRedactSecretsIncremental(quotedLine, 4096, (len) =>
      quotedWindows.push(len)
    )
    expect(quotedRes.findingCount).toBeGreaterThanOrEqual(1)
    expect(quotedRes.redactedText).not.toContain(quotedSecret)
    expect(Math.max(...quotedWindows)).toBeLessThanOrEqual(8192)

    const unquotedTail = "SEMI_SECRET_43210"
    const unquotedLine = `${"x ".repeat(2042)}api_key=part1,part2;${unquotedTail} ${"y ".repeat(2040)}`
    const unquotedWindows: number[] = []
    const unquotedRes = scanAndRedactSecretsIncremental(
      unquotedLine,
      4096,
      (len) => unquotedWindows.push(len)
    )
    expect(unquotedRes.findingCount).toBeGreaterThanOrEqual(1)
    expect(unquotedRes.redactedText).not.toContain(unquotedTail)
    expect(Math.max(...unquotedWindows)).toBeLessThanOrEqual(8192)

    // Oversized (>1 window) quoted credential assignment still redacts end-to-end.
    const hugeTail = "HUGE_QUOTED_TAIL_55555"
    const hugeLine = `${"p ".repeat(50)}password = "${"secretWord9 ".repeat(900)}${hugeTail}" after_marker`
    const hugeWindows: number[] = []
    const hugeRes = scanAndRedactSecretsIncremental(hugeLine, 4096, (len) =>
      hugeWindows.push(len)
    )
    expect(hugeRes.findingCount).toBeGreaterThanOrEqual(1)
    expect(hugeRes.redactedText).not.toContain(hugeTail)
    expect(hugeRes.redactedText).toContain("after_marker")
    expect(Math.max(...hugeWindows)).toBeLessThanOrEqual(8192)
  })

  it("redacts continuation windows of long closed and unclosed private-key PEM blocks", () => {
    const bodyMarker = "SENSITIVEKEYBODYMARKER7777"
    const longBody = `${"QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB\n".repeat(700)}${bodyMarker}\n`
    const closedPem = `before\n-----BEGIN RSA PRIVATE KEY-----\n${longBody}-----END RSA PRIVATE KEY-----\nafter_closed`
    const closedWindows: number[] = []
    const closedRes = scanAndRedactSecretsIncremental(closedPem, 4096, (len) =>
      closedWindows.push(len)
    )
    expect(closedRes.findingCount).toBe(1)
    expect(closedRes.redactedText).not.toContain(bodyMarker)
    expect(closedRes.redactedText).not.toContain("QUFBQUFB")
    expect(closedRes.redactedText).toContain("before")
    expect(closedRes.redactedText).toContain("after_closed")
    expect(Math.max(...closedWindows)).toBeLessThanOrEqual(4096 + 64)

    const unclosedPem = `prefix\n-----BEGIN PRIVATE KEY-----\n${longBody}`
    const unclosedWindows: number[] = []
    const unclosedRes = scanAndRedactSecretsIncremental(
      unclosedPem,
      4096,
      (len) => unclosedWindows.push(len)
    )
    expect(unclosedRes.findingCount).toBe(1)
    expect(unclosedRes.redactedText).not.toContain(bodyMarker)
    expect(unclosedRes.redactedText).not.toContain("QUFBQUFB")
    expect(unclosedRes.redactedText).toContain("prefix")
    expect(Math.max(...unclosedWindows)).toBeLessThanOrEqual(4096 + 64)
  })

  it("never leaks PEM body when header starts inside newline snap extension or credential wraps a PEM block", () => {
    // 1. Header starts just after window boundary (4096) but before the line's newline.
    const snapBodyMarker = "SNAP_PEM_BODY_SECRET_112233"
    const prefix = "a".repeat(4120)
    const snappedPem = `${prefix} -----BEGIN RSA PRIVATE KEY-----\n${"QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB\n".repeat(200)}${snapBodyMarker}\n-----END RSA PRIVATE KEY-----\nafter_snap`
    const snapRes = scanAndRedactSecretsIncremental(snappedPem, 4096)
    expect(snapRes.findingCount).toBeGreaterThanOrEqual(1)
    expect(snapRes.redactedText).not.toContain(snapBodyMarker)
    expect(snapRes.redactedText).not.toContain("QUFBQUFB")
    expect(snapRes.redactedText).toContain("after_snap")

    // 2. Quoted credential begins before a PEM block and its closing quote lies past the PEM END marker.
    const credPrefix = "CRED_PREFIX_SECRET_9911"
    const credSuffix = "CRED_SUFFIX_SECRET_8822"
    const wrapped = `${"z ".repeat(2000)}password = "${credPrefix} -----BEGIN RSA PRIVATE KEY----- ${"QUFBQUFB".repeat(600)} -----END RSA PRIVATE KEY----- ${"tail ".repeat(900)}${credSuffix}" trailing_safe`
    const wrappedRes = scanAndRedactSecretsIncremental(wrapped, 4096)
    expect(wrappedRes.findingCount).toBeGreaterThanOrEqual(1)
    expect(wrappedRes.redactedText).not.toContain(credPrefix)
    expect(wrappedRes.redactedText).not.toContain(credSuffix)
    expect(wrappedRes.redactedText).toContain("trailing_safe")
  })
})

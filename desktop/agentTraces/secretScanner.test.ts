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
})

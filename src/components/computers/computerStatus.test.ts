import { describe, expect, it } from "vitest"
import type { Computer } from "@/api/computers"
import {
  computerPresenceMeta,
  computerSubtitle,
  keyAlgorithmLabel,
  shortKeyFingerprint,
} from "./computerStatus"

const identityT = ((text: string, vars?: Record<string, unknown>) => {
  if (!vars) return text
  return text.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
    String(vars[key] ?? "")
  )
}) as Parameters<typeof computerPresenceMeta>[1]

function makeComputer(overrides: Partial<Computer>): Computer {
  return {
    id: "host:11111111-1111-4111-8111-111111111111",
    hostId: "11111111-1111-4111-8111-111111111111",
    kind: "local",
    name: "MacBook Pro",
    displayName: "MacBook Pro",
    platform: "darwin",
    presence: "online",
    online: true,
    enabled: true,
    selected: false,
    capabilities: {
      screen: true,
      input: true,
      browserCdp: false,
      shell: false,
    },
    ...overrides,
  }
}

describe("computerStatus", () => {
  it("reports specific missing macOS permissions", () => {
    const missingScreen = makeComputer({
      presence: "permissions_needed",
      capabilities: {
        screen: false,
        input: true,
        browserCdp: false,
        shell: false,
        permissions: { screenRecording: false, accessibility: true },
      },
    })
    expect(computerPresenceMeta(missingScreen, identityT)).toEqual({
      tone: "warn",
      label: "Screen Recording off",
    })

    const missingBoth = makeComputer({
      presence: "permissions_needed",
      capabilities: {
        screen: false,
        input: false,
        browserCdp: false,
        shell: false,
        permissions: { screenRecording: false, accessibility: false },
      },
    })
    expect(computerPresenceMeta(missingBoth, identityT)).toEqual({
      tone: "warn",
      label: "Screen Recording & Accessibility off",
    })
  })

  it("describes cloud egress and open-window state clearly", () => {
    const cloud = makeComputer({
      id: "cloud:0f4d8c3a-51be-4a62-9a14-27c68b11e301",
      hostId: undefined,
      kind: "cloud",
      name: "Cloud computer",
      displayName: "Cloud computer",
      presence: "running",
      cloud: {
        available: true,
        running: true,
        egress: { mode: "desktop", hostName: "MacBook Pro" },
      },
    })
    expect(computerSubtitle(cloud, identityT)).toBe("Running · Via MacBook Pro")
    expect(computerSubtitle(cloud, identityT, { browserIsOpen: true })).toBe(
      "Open in a window · Via MacBook Pro"
    )
    const recovering = makeComputer({
      ...cloud,
      presence: "recovering",
    })
    expect(
      computerSubtitle(recovering, identityT, { browserIsOpen: true })
    ).toBe("Open in a window · Recovering · Via MacBook Pro")
  })

  it("formats fingerprints and key algorithms", () => {
    expect(
      shortKeyFingerprint(
        "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      )
    ).toBe("01234567…89abcdef")
    expect(keyAlgorithmLabel("secure-enclave-p256", identityT)).toBe(
      "Secure Enclave (P-256)"
    )
  })
})

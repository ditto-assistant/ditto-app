import { describe, expect, it } from "vitest"
import type { ComposioApp } from "@/api/composio"
import {
  describeGoogleWorkspace,
  GOOGLE_WORKSPACE_SLUGS,
  isGoogleWorkspaceSlug,
  summarizeGoogleWorkspace,
} from "./googleWorkspace"

const app = (
  slug: string,
  overrides: Partial<ComposioApp> = {}
): ComposioApp => ({
  slug,
  name: slug,
  description: "",
  categories: [],
  toolCount: 10,
  triggerCount: 0,
  authSchemes: ["OAUTH2"],
  noAuth: false,
  iconUrl: "https://icons.example/icon.png",
  source: "composio",
  connections: [],
  connectionStatus: "available",
  maxConnections: 10,
  ...overrides,
})

const connected = (slug: string, email: string): ComposioApp =>
  app(slug, {
    connectionStatus: "connected",
    connections: [
      {
        id: `ca_${slug}`,
        status: "ACTIVE",
        alias: email,
        identity: { email, name: "" },
      },
    ],
  })

describe("summarizeGoogleWorkspace", () => {
  it("orders the bundle the way the dialog offers it, not the way the catalog returns it", () => {
    const summary = summarizeGoogleWorkspace([
      app("googlesheets"),
      app("gmail"),
      app("googledrive"),
    ])

    expect(summary.apps.map((entry) => entry.slug)).toEqual([
      "gmail",
      "googledrive",
      "googlesheets",
    ])
  })

  it("ignores apps outside the bundle, so a stale catalog page cannot pad it", () => {
    const summary = summarizeGoogleWorkspace([app("gmail"), app("notion")])

    expect(summary.apps.map((entry) => entry.slug)).toEqual(["gmail"])
  })

  it("preselects only what is missing, which is the whole point of the bundle", () => {
    const summary = summarizeGoogleWorkspace([
      connected("gmail", "peyton@heyditto.ai"),
      app("googlecalendar"),
      app("googledrive"),
    ])

    expect(summary.connectedSlugs).toEqual(["gmail"])
    expect(summary.suggestedSlugs).toEqual(["googlecalendar", "googledrive"])
  })

  it("reports one Google identity per account, not one per service", () => {
    const summary = summarizeGoogleWorkspace([
      connected("gmail", "peyton@heyditto.ai"),
      connected("googledrive", "peyton@heyditto.ai"),
      connected("googlecalendar", "work@heyditto.ai"),
    ])

    expect(summary.accounts).toEqual(["peyton@heyditto.ai", "work@heyditto.ai"])
  })

  it("surfaces a broken Google connection so the row can ask for attention", () => {
    const summary = summarizeGoogleWorkspace([
      connected("gmail", "peyton@heyditto.ai"),
      app("googledrive", { connectionStatus: "needs_attention" }),
    ])

    expect(summary.needsAttention).toBe(true)
  })

  it("says which service needs review and why", () => {
    const t = ((message: string, values: Record<string, unknown> = {}) =>
      message.replace(/\{\{(\w+)\}\}/g, (_, key) =>
        String(values[key])
      )) as Parameters<typeof describeGoogleWorkspace>[1]
    const broken = (slug: string, name: string) =>
      app(slug, {
        name,
        connectionStatus: "needs_attention",
        connections: [{ id: "ca_1", status: "EXPIRED", alias: "" }],
      })
    const gmail = broken("gmail", "Gmail")
    const one = summarizeGoogleWorkspace([gmail, app("googledocs")])
    expect(describeGoogleWorkspace(one, t)).toBe("Gmail: Sign-in expired.")
    expect(one.suggestedSlugs).toEqual([])
    expect(
      describeGoogleWorkspace(
        summarizeGoogleWorkspace([broken("googledrive", "Drive"), gmail]),
        t
      )
    ).toBe("Needs review: Gmail, Drive.")
  })

  it("names the one account privately and counts each account once", () => {
    const t = ((message: string, values?: Record<string, unknown>) =>
      message.replace(/\{\{(\w+)\}\}/g, (_, key) =>
        String(values?.[key])
      )) as Parameters<typeof describeGoogleWorkspace>[1]
    const summary = summarizeGoogleWorkspace([
      connected("googlesuper", "me@example.com"),
      connected("gmail", "Me@example.com"),
    ])
    const line = (...firstAccounts: string[]) =>
      describeGoogleWorkspace(summary, t, { firstAccounts })
    expect(line("ME@example.com")).toBe("m••••@example.com")
    expect(line("work@example.com")).toBe("2 accounts")
  })

  it("recognizes exactly the bundled slugs", () => {
    for (const slug of GOOGLE_WORKSPACE_SLUGS) {
      expect(isGoogleWorkspaceSlug(slug)).toBe(true)
    }
    expect(isGoogleWorkspaceSlug("googlesuper")).toBe(true)
    expect(isGoogleWorkspaceSlug("youtube")).toBe(false)
    expect(isGoogleWorkspaceSlug("notion")).toBe(false)
  })
})

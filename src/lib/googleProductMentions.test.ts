import { describe, expect, it } from "vitest"
import type { ComposioApp } from "@/api/composio"
import type { TranslateFn } from "@/i18n"
import {
  googleProductMentionOptions,
  isGoogleMentionSlug,
} from "@/lib/googleProductMentions"
import {
  mentionAllowedByPolicy,
  mentionToolPolicy,
} from "@/lib/mentionToolPolicy"

const t = ((text: string) => text) as unknown as TranslateFn
const app = (slug: string) =>
  ({ slug, name: slug, iconUrl: `/icons/${slug}` }) as ComposioApp
const older = {
  isConnected: true,
  gmailEnabled: true,
  calendarEnabled: false,
  docsEnabled: false,
  sheetsEnabled: false,
  driveEnabled: true,
}
const labels = (...args: Parameters<typeof googleProductMentionOptions>) =>
  googleProductMentionOptions(...args).map((option) => option.label)

describe("googleProductMentionOptions", () => {
  it("offers every product through the one Google sign-in", () => {
    const options = googleProductMentionOptions(
      [app("googlesuper")],
      undefined,
      t
    )
    expect(options.map((option) => option.label)).toEqual([
      "Gmail",
      "Google Calendar",
      "Google Drive",
      "Google Docs",
      "Google Sheets",
      "Google Slides",
      "Google Meet",
      "Google Tasks",
    ])
    expect(options[0].contextMention).toEqual({
      type: "app",
      id: "gmail",
      token: "@app:gmail",
    })
  })

  it("offers only what the older connection has switched on", () => {
    expect(labels([], older, t)).toEqual(["Gmail", "Google Drive"])
    expect(labels([], { ...older, isConnected: false }, t)).toEqual([])
  })

  it("lists a product once when several connections have it", () => {
    const all = labels(
      [app("googlesuper"), app("googledrive"), app("googletasks")],
      older,
      t
    )
    expect(all).toHaveLength(8)
    expect(new Set(all).size).toBe(8)
  })

  it("leaves other Google apps to their own row", () => {
    expect(labels([app("googlephotos")], undefined, t)).toEqual([])
    expect(isGoogleMentionSlug("googlephotos")).toBe(false)
    expect(isGoogleMentionSlug("googlesuper")).toBe(true)
  })
})

describe("a restricted agent's Google mentions", () => {
  const policyFor = (name: string, connectionId: string, product?: string) =>
    mentionToolPolicy([name], [{ name, connectionId, product } as never])
  const allows = (id: string, policy: ReturnType<typeof mentionToolPolicy>) =>
    mentionAllowedByPolicy({ kind: "app", id }, policy)

  it("allows a product through the one sign-in's tools", () => {
    const policy = policyFor(
      "composio__googlesuper__fetch_emails",
      "googlesuper"
    )
    expect(allows("gmail", policy)).toBe(true)
    expect(allows("notion", policy)).toBe(false)
  })

  it("allows only the one sign-in's products it has tools for", () => {
    const gmail = policyFor(
      "composio__googlesuper__fetch_emails",
      "googlesuper",
      "gmail"
    )
    expect(allows("gmail", gmail)).toBe(true)
    expect(allows("googlecalendar", gmail)).toBe(false)
    expect(allows("googledrive", gmail)).toBe(false)
    // An action of no product, such as one for contacts.
    const contacts = policyFor(
      "composio__googlesuper__get_contacts",
      "googlesuper",
      ""
    )
    expect(allows("gmail", contacts)).toBe(false)
  })

  it("allows only the older connection's products it may use", () => {
    const policy = policyFor("calendar_list_events", "google-workspace")
    expect(allows("googlecalendar", policy)).toBe(true)
    expect(allows("gmail", policy)).toBe(false)
  })
})

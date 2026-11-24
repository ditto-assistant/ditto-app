import { afterEach, describe, expect, it } from "vitest"
import {
  clearProgressAppIconCache,
  resolveProgressAppIcon,
} from "./progressAppIcons"

describe("resolveProgressAppIcon", () => {
  afterEach(() => {
    clearProgressAppIconCache()
  })

  it("resolves and caches bundled Google Workspace & connector SVGs", () => {
    const drive = resolveProgressAppIcon("googledrive")
    const docs = resolveProgressAppIcon("google-docs")
    const slack = resolveProgressAppIcon("slack")

    expect(drive.label).toBe("Google Drive")
    expect(drive.svg).toContain("<svg")
    expect(docs.slug).toBe("googledocs")
    expect(docs.svg).toContain("<svg")
    expect(slack.label).toBe("Slack")
    expect(resolveProgressAppIcon("googledrive")).toBe(drive)
  })

  it("resolves catalog logos when provided and falls back cleanly otherwise", () => {
    const unknownBeforeCatalog = resolveProgressAppIcon("jira")
    expect(unknownBeforeCatalog.svg).toContain("<svg")

    const withCatalog = resolveProgressAppIcon("jira", (slug) =>
      slug === "jira"
        ? { name: "Jira", logo: "https://cdn.example.com/jira.svg" }
        : undefined
    )
    expect(withCatalog.label).toBe("Jira")
    expect(withCatalog.imageUrl).toBe("https://cdn.example.com/jira.svg")
    expect(withCatalog.svg).toContain("<svg")

    // Catalog refresh picks up updated/rotated logo URLs immediately.
    const refreshed = resolveProgressAppIcon("jira", (slug) =>
      slug === "jira"
        ? { name: "Jira Cloud", logo: "https://cdn.example.com/jira-v2.svg" }
        : undefined
    )
    expect(refreshed.label).toBe("Jira Cloud")
    expect(refreshed.imageUrl).toBe("https://cdn.example.com/jira-v2.svg")
  })
})

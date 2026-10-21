import { describe, expect, it } from "vitest"
import { mergeDirectoryEntries } from "./connectorDirectory"
const app = (name: string) => ({ name, slug: name.toLowerCase() })
const entry = (name: string) => ({ app: app(name) })
describe("alphabetical connector pagination", () => {
  it("holds later native entries until the provider cursor reaches them", () => {
    const entries = ["Zulip", "Airtable", "GitHub", "Asana"].map(entry)
    expect(
      mergeDirectoryEntries(entries, [
        { apps: ["Airtable", "Asana"].map(app), hasNextPage: true },
      ]).map((row) => row.app.name)
    ).toEqual(["Airtable", "Asana"])
    expect(
      mergeDirectoryEntries(entries, [
        { apps: ["Airtable", "Asana"].map(app), hasNextPage: false },
      ]).map((row) => row.app.name)
    ).toEqual(["Airtable", "Asana", "GitHub", "Zulip"])
  })
  it("merges healthy and issue pages only through their shared frontier", () => {
    const entries = ["Zoom", "GitHub", "Slack", "Airtable", "Linear"].map(entry)
    expect(
      mergeDirectoryEntries(entries, [
        { apps: ["Airtable", "Linear"].map(app), hasNextPage: true },
        { apps: ["GitHub", "Slack"].map(app), hasNextPage: true },
      ]).map((row) => row.app.name)
    ).toEqual(["Airtable", "GitHub", "Linear"])
    expect(
      mergeDirectoryEntries(entries, [
        { apps: ["Airtable", "Linear"].map(app), hasNextPage: false },
        { apps: ["GitHub", "Slack"].map(app), hasNextPage: true },
      ]).map((row) => row.app.name)
    ).toEqual(["Airtable", "GitHub", "Linear", "Slack"])
  })
  it("waits for the first source page without inventing an ordering boundary", () => {
    expect(
      mergeDirectoryEntries(
        [entry("GitHub")],
        [{ apps: [], hasNextPage: true }]
      )
    ).toEqual([])
  })
})

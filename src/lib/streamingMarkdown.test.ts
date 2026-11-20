import { describe, expect, it } from "vitest"
import { closeStreamingMarkdown } from "./streamingMarkdown"

describe("closeStreamingMarkdown", () => {
  it.each([
    ["**Day tw", "**Day tw**"],
    ["Try *this", "Try *this*"],
    ["Run `npm ins", "Run `npm ins`"],
    ["Gone ~~soon", "Gone ~~soon~~"],
    ["***both", "***both***"],
    ["See [the guide](https://exa", "See the guide"],
    ["See [the gu", "See the gu"],
    ["Pic ![alt](https://img", "Pic "],
    ["Ends with a marker **", "Ends with a marker "],
    ["Bold **word", "Bold **word**"],
  ])("closes %j", (input, expected) => {
    expect(closeStreamingMarkdown(input)).toBe(expected)
  })

  it("closes an open code fence instead of guessing inside it", () => {
    expect(closeStreamingMarkdown("Here:\n```ts\nconst a = **b")).toBe(
      "Here:\n```ts\nconst a = **b\n```"
    )
  })

  it("leaves finished markdown and literal symbols alone", () => {
    for (const done of [
      "**Done** and `code` and [link](https://x.y)",
      "* bullet one\n* bullet two",
      "Use `a * b` to multiply",
      "Escaped \\*star",
      "```\nfenced\n```\nafter",
      "Pipe it: cat log | grep error",
    ]) {
      expect(closeStreamingMarkdown(done)).toBe(done)
    }
  })

  it("holds a table back until its delimiter row is complete", () => {
    expect(closeStreamingMarkdown("Plan\n\n| Area | Owner |")).toBe("Plan\n\n")
    expect(closeStreamingMarkdown("Plan\n\n| Area | Owner |\n| --- | --")).toBe(
      "Plan\n\n"
    )
    const ready = "| Area | Owner |\n| --- | --- |\n| Billing | Maya"
    expect(closeStreamingMarkdown(ready)).toBe(ready)
  })

  it("holds back the table row that is still being written", () => {
    const table = "| Area | Owner |\n| :-- | --- |\n| Billing | Maya |"
    expect(closeStreamingMarkdown(`${table}\n| Sup`)).toBe(table)
    expect(closeStreamingMarkdown(`${table}\n| Support | Ra |`)).toBe(table)
    // A row is done once a newline follows it.
    expect(closeStreamingMarkdown(`${table}\n| Support | Ravi |\n`)).toBe(
      `${table}\n| Support | Ravi |\n`
    )
  })

  it("shows a table whose delimiter cells use fewer than three dashes", () => {
    for (const ready of [
      "| Area | Owner |\n| :-- | --: |\n| Billing | Maya",
      "| Area | Owner |\n|-|:-:|\n| Billing | Maya",
    ]) {
      expect(closeStreamingMarkdown(ready)).toBe(ready)
    }
    expect(closeStreamingMarkdown("Plan\n\n| Area | Owner |\n| :-- | -")).toBe(
      "Plan\n\n"
    )
  })

  it("drops a list marker whose item has not arrived", () => {
    expect(closeStreamingMarkdown("1. Freeze scope\n2.")).toBe(
      "1. Freeze scope"
    )
  })

  it("only repairs the paragraph still being written", () => {
    expect(closeStreamingMarkdown("Old ** stray\n\nNew **bold")).toBe(
      "Old ** stray\n\nNew **bold**"
    )
  })
})

import { describe, expect, it } from "vitest"
import { removeDuplicateArtifactLinks } from "./removeDuplicateArtifactLinks"

const id = "11111111-1111-4111-8111-111111111111"
const link = `[output](ditto://artifact/${id})`
const ids = new Set([id])
describe("generated artifact link deduplication", () => {
  it("preserves prose labels and unrelated links", () => {
    expect(
      removeDuplicateArtifactLinks(
        `Here is ${link}; [help](https://example.com).`,
        ids
      )
    ).toBe("Here is output; [help](https://example.com).")
  })
  it("leaves inline and fenced code unchanged beside matching prose", () => {
    const input = `${link}\n\n\`${link}\`\n\n\`\`\`markdown\n${link}\n\`\`\`\n`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(
      input.replace(link, "output")
    )
  })
  it("preserves code inside a list and transforms only real links", () => {
    const input = `- \`${link}\` and ${link}\n`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(
      `- \`${link}\` and output\n`
    )
  })
  it("rewrites table headers and cells while preserving code, images and table syntax", () => {
    const input = `| ${link} | Code |\n| :--- | ---: |\n| ${link} | \`${link}\` |\n| ![image](ditto://artifact/${id}) | [help](https://example.com) |\n`
    const expected = `| output | Code |\n| :--- | ---: |\n| output | \`${link}\` |\n| ![image](ditto://artifact/${id}) | [help](https://example.com) |\n`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(expected)
  })

  it("rewrites multiline and nested quotes without touching quoted fenced code", () => {
    const input = `> intro\n> ${link}\n>\n> > nested ${link}\n>\n> ~~~markdown\n> ${link}\n> ~~~\n`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(
      `> intro\n> output\n>\n> > nested output\n>\n> ~~~markdown\n> ${link}\n> ~~~\n`
    )
  })

  it("preserves lazy quote continuation prefixes while removing its link", () => {
    expect(
      removeDuplicateArtifactLinks(`> intro\ncontinued ${link}\n`, ids)
    ).toBe("> intro\ncontinued output\n")
  })

  it("drops matching internal autolinks but retains ordinary labels and unrelated links", () => {
    const other = "22222222-2222-4222-8222-222222222222"
    const input = `Result <ditto://artifact/${id}> and ${link}; <ditto://artifact/${other}>; <https://example.com>.`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(
      `Result  and output; <ditto://artifact/${other}>; <https://example.com>.`
    )
  })
})

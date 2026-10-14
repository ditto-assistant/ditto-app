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

  it("keeps following lines quoted when removing a multiline link destination", () => {
    const input = `> [artifact](\nditto://artifact/${id}\n> )\n> trailing\n`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(
      "> artifact\n> trailing\n"
    )
  })

  it("drops matching internal autolinks but retains ordinary labels and unrelated links", () => {
    const other = "22222222-2222-4222-8222-222222222222"
    const input = `Result <ditto://artifact/${id}> and ${link}; <ditto://artifact/${other}>; <https://example.com>.`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(
      `Result  and output; <ditto://artifact/${other}>; <https://example.com>.`
    )
  })
  it("removes a list item whose only content was a duplicate autolink", () => {
    const autolink = `<ditto://artifact/${id}>`
    expect(removeDuplicateArtifactLinks(`- ${autolink}\n`, ids)).toBe("")
    expect(
      removeDuplicateArtifactLinks(`- ${autolink}\n- Keep this\n`, ids)
    ).toBe("- Keep this\n")
  })
  it("does not create a hard line break when dropping a trailing autolink", () => {
    expect(
      removeDuplicateArtifactLinks(
        `Result  <ditto://artifact/${id}>\nnext`,
        ids
      )
    ).toBe("Result\nnext")
  })
  it("resolves document references in single and multiline quotes", () => {
    const definition = `[result]: ditto://artifact/${id}\n`
    for (const quote of [
      "> [output][result]",
      "> intro\n> [output][result]",
      "> > [output][result]",
    ]) {
      expect(
        removeDuplicateArtifactLinks(`${quote}\n\n${definition}`, ids)
      ).toBe(`${quote.replace("[output][result]", "output")}\n\n${definition}`)
    }
  })

  it("resolves document references in table headers and cells", () => {
    const input = `| [output][result] | Code |\n| --- | --- |\n| [output][result] | \`[output][result]\` |\n\n[result]: ditto://artifact/${id}\n`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(
      `| output | Code |\n| --- | --- |\n| output | \`[output][result]\` |\n\n[result]: ditto://artifact/${id}\n`
    )
  })

  it("does not pair code delimiters across table cells", () => {
    const input = `| A | B | C |\n| --- | --- | --- |\n| \` | ${link} | \` |\n`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(
      `| A | B | C |\n| --- | --- | --- |\n| \` | output | \` |\n`
    )
  })
  it("preserves escaped table pipes, optional edge pipes and ignored extra cells", () => {
    const input = `A | B\n--- | ---\n${link} | \`left\\|right\` | ${link}\n\n| A | B |\n| --- | --- |\n| [left\\|right](ditto://artifact/${id}) | \`left\\|right\` |\n`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(
      `A | B\n--- | ---\noutput | \`left\\|right\` | ${link}\n\n| A | B |\n| --- | --- |\n| left\\|right | \`left\\|right\` |\n`
    )
  })

  it("preserves reference links inside quoted fenced code", () => {
    const input = `> [output][result]\n>\n> ~~~markdown\n> [output][result]\n> ~~~\n\n[result]: ditto://artifact/${id}\n`
    expect(removeDuplicateArtifactLinks(input, ids)).toBe(
      input.replace("> [output][result]", "> output")
    )
  })
})

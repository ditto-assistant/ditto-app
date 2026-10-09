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
})

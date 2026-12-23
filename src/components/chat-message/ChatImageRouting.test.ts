import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const renderer = readFileSync(
  resolve("src/components/chat-message/MessagePartsRenderer.tsx"),
  "utf8"
)
const carousel = readFileSync(
  resolve("src/components/chat-message/ImageCarousel.tsx"),
  "utf8"
)
const styles = readFileSync(
  resolve("src/components/MarkdownRenderer.css"),
  "utf8"
)

describe("chat image click routing", () => {
  /**
   * Clicking an image in the transcript used to always open the legacy zoom
   * lightbox, even for images the backend had materialized as artifacts — so
   * the same file opened one way from Files and another way from chat.
   */
  it("sends artifact-backed images to the file previewer", () => {
    const helper = renderer.match(
      /const openImagePart = \(image: ContentV2\): void => \{[^}]+\}/s
    )?.[0]

    expect(helper).toBeDefined()
    expect(helper).toContain("viewArtifact(image.artifactId)")
    expect(helper).toContain("handleImageClick(image.content)")
  })

  it("routes every transcript image entry point through that decision", () => {
    expect(renderer).toContain("openImagePart(image)")
    expect(renderer).toContain("onImageClick={openImagePart}")
    // The generated-image frame resolves its own artifact id and agent.
    expect(renderer).toContain("viewArtifact(imageArtifactId, agentId)")
  })

  it("hands the carousel the part rather than a bare URL", () => {
    expect(carousel).toContain("onImageClick: (image: ContentV2) => void")
    expect(carousel).toContain("props.onImageClick(image)")
  })
})

describe("quote copy affordance", () => {
  it("gives touch pointers a 44px target without resizing the chip", () => {
    const rule = styles.match(
      /@media \(pointer: coarse\) \{\s*\.quote-copy-button::after \{[^}]+\}/s
    )?.[0]

    expect(rule).toBeDefined()
    expect(rule).toContain("width: 44px")
    expect(rule).toContain("height: 44px")
    expect(styles).toContain("min-width: 28px")
  })
})

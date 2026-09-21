import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { ComposerMentionOverlay } from "./ComposerMentionOverlay"

describe("ComposerMentionOverlay", () => {
  it("reserves the textarea's exact mention text width for an app chip", () => {
    render(() => (
      <ComposerMentionOverlay
        message="Ask @GitHub next"
        mentions={[
          {
            displayToken: "@GitHub",
            mention: { type: "app", id: "github", token: "@app:github" },
          },
        ]}
        scrollTop={0}
      />
    ))

    expect(
      screen.getByTestId("composer-mention-reservation")
    ).toHaveTextContent("@GitHub")
  })
})

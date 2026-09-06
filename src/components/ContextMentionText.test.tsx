import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import { ContextMentionText } from "./ContextMentionText"

describe("ContextMentionText", () => {
  it("renders serialized queue app mentions with the shared label and icon", () => {
    render(() => (
      <ContextMentionText text="@app:googledrive review this folder" />
    ))

    const mention = screen.getByLabelText("App: Google Drive")
    expect(mention).toHaveTextContent("Google Drive")
    expect(mention).not.toHaveTextContent("@app:")
    expect(mention.querySelector("svg")).toBeInTheDocument()
    expect(screen.getByText(/review this folder/)).toBeInTheDocument()
  })

  it("uses the bundled LinkedIn icon outside the composer", () => {
    render(() => <ContextMentionText text="Search @app:linkedin" />)

    const mention = screen.getByLabelText("App: LinkedIn")
    expect(mention).toHaveTextContent("LinkedIn")
    expect(
      mention.querySelector('svg rect[fill="#0A66C2"]')
    ).toBeInTheDocument()
  })

  it("renders repository mentions as safe GitHub links", () => {
    render(() => (
      <ContextMentionText text="Check @repo:ditto-assistant/ditto-app" />
    ))

    expect(
      screen.getByLabelText("GitHub repository: ditto-assistant/ditto-app")
    ).toHaveAttribute("href", "https://github.com/ditto-assistant/ditto-app")
  })
})

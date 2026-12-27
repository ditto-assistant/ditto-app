import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"

import {
  type ArtifactDetailsData,
  ArtifactDetailsDialog,
} from "./ArtifactDetailsDialog"

// The Subjects section fetches; this suite is about the dialog's own layout.
vi.mock("./ArtifactSubjectsSection", () => ({
  ArtifactSubjectsSection: () => <div data-testid="subjects" />,
}))

const data: ArtifactDetailsData = {
  kind: "file",
  title: "AGENTS.md",
  fields: [
    { label: "Type", value: "Markdown" },
    { label: "Path", value: "notes/ditto-app/AGENTS.md", mono: true },
  ],
  agentId: "main",
  artifactId: "artifact-1",
}

const dialogContent = () =>
  document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!

describe("ArtifactDetailsDialog", () => {
  /**
   * A file that produced a dozen paragraph-length subjects pushed this centred
   * dialog past both edges of a phone screen: the title and close button ended
   * up off-viewport and nothing scrolled. The height cap and the scrollable
   * body below are what keep it reachable.
   */
  it("caps its height and scrolls the body instead of the whole dialog", () => {
    render(() => <ArtifactDetailsDialog data={data} onClose={() => {}} />)

    const content = dialogContent()
    expect(content.className).toContain("max-h-[85dvh]")
    expect(content.className).toContain("overflow-hidden")

    const body = content.querySelector(".overflow-y-auto")
    expect(body).not.toBeNull()
    expect(body!.querySelector("dl")).not.toBeNull()
    expect(body!.querySelector('[data-testid="subjects"]')).not.toBeNull()
  })

  it("keeps the header outside the scrolling region so it stays reachable", () => {
    render(() => <ArtifactDetailsDialog data={data} onClose={() => {}} />)

    const body = dialogContent().querySelector(".overflow-y-auto")!
    expect(body.contains(screen.getByText("AGENTS.md"))).toBe(false)
  })

  // DITTO-972: a project's address comes from metadata a Space member can set.
  it("links web addresses only, and shows anything else as text", () => {
    const script = "javascript:alert(1)"
    const page = "data:text/html,hi"
    const site = "https://example.com/app"
    render(() => (
      <ArtifactDetailsDialog
        data={{
          ...data,
          fields: [script, page, site].map((href) => ({
            label: "URL",
            value: href,
            href,
          })),
        }}
        onClose={() => {}}
      />
    ))
    expect(screen.getAllByRole("link")).toHaveLength(1)
    expect(screen.getByRole("link", { name: site })).toHaveAttribute(
      "href",
      site
    )
    expect(screen.getByText(script)).toBeInTheDocument()
    expect(screen.getByText(page)).toBeInTheDocument()
  })

  it("omits the subjects section when the descriptor has no ids", () => {
    render(() => (
      <ArtifactDetailsDialog
        data={{ ...data, agentId: undefined, artifactId: undefined }}
        onClose={() => {}}
      />
    ))

    expect(dialogContent().querySelector('[data-testid="subjects"]')).toBeNull()
  })
})

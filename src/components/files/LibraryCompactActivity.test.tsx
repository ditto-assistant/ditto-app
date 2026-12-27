import { flush } from "solid-js"
import { render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { LibraryCompactActivity } from "./Library"
import type { LibraryEntry } from "./libraryModel"

const now = Date.parse("2026-10-09T06:00:00Z")
const entry: LibraryEntry = {
  source: "ditto",
  key: "qa",
  name: "QA",
  fileType: "document",
  activityAt: now - 120_000,
  activityKind: "updated",
  artifact: {} as AgentArtifact,
}

describe("compact Library activity announcement", () => {
  it("names the full activity and updates the Favorite announcement", () => {
    const [favorite, setFavorite] = createSignal(false)
    const { container } = render(() => (
      <LibraryCompactActivity entry={entry} now={now} favorite={favorite()} />
    ))
    const status = screen.getByRole("img", { name: "Updated 2m ago" })
    expect(status).toHaveAttribute("title", "Updated 2m ago")
    expect(status).toHaveTextContent("2m")
    expect(container.querySelector(".library-card-favorite-mark")).toBeNull()
    setFavorite(true)
    flush()
    expect(screen.getByRole("img", { name: "Favorite, Updated 2m ago" })).toBe(
      status
    )
    expect(
      container.querySelector(".library-card-favorite-mark")
    ).toHaveAttribute("aria-hidden", "true")
    setFavorite(false)
    flush()
    expect(screen.getByRole("img", { name: "Updated 2m ago" })).toBe(status)
  })

  it("shows the size while the Library is sorted by size", () => {
    const sized = { ...entry, artifact: { sizeBytes: 672 } as AgentArtifact }
    render(() => (
      <LibraryCompactActivity entry={sized} now={now} favorite showSize />
    ))
    expect(
      screen.getByRole("img", { name: "Favorite, 672 B" })
    ).toHaveTextContent("672 B")
  })
})

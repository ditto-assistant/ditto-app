import { render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { describe, expect, it } from "vitest"
import type { ChatProgressState } from "@/lib/chatProgress"
import AgentProgressLine from "./AgentProgressLine"

describe("AgentProgressLine", () => {
  it("renders overlapping app icons to the left of the single-line summary", () => {
    render(() => (
      <AgentProgressLine
        progress={{
          summary: "Checking Drive and Docs",
          icons: ["googledrive", "googledocs"],
          phase: "tools",
          seq: 1,
          updateId: 1,
          at: Date.now(),
        }}
      />
    ))

    const line = screen.getByTestId("chat-progress-line")
    expect(line).toHaveAttribute("role", "status")
    const icons = screen.getByTestId("chat-progress-icons")
    expect(icons).toHaveAttribute("data-count", "2")
    expect(
      screen.getByTestId("chat-progress-icon-googledrive")
    ).toBeInTheDocument()
    expect(
      screen.getByTestId("chat-progress-icon-googledocs")
    ).toBeInTheDocument()
    expect(screen.getByTestId("chat-progress-summary")).toHaveTextContent(
      "Checking Drive and Docs"
    )
  })

  it("renders cleanly without icons and rolls from one update to the next", () => {
    const [progress, setProgress] = createSignal<ChatProgressState>({
      summary: "Thinking it through",
      icons: [],
      phase: "thinking",
      seq: 1,
      updateId: 1,
      at: Date.now(),
    })

    render(() => <AgentProgressLine progress={progress()} />)
    expect(screen.queryByTestId("chat-progress-icons")).toBeNull()
    expect(screen.getByTestId("chat-progress-summary")).toHaveTextContent(
      "Thinking it through"
    )

    setProgress({
      summary: "Opening the webpage",
      icons: ["computer"],
      phase: "tools",
      seq: 2,
      updateId: 2,
      at: Date.now(),
    })
    flush()
    expect(screen.getByTestId("chat-progress-icons")).toHaveAttribute(
      "data-count",
      "1"
    )
    expect(screen.getByTestId("chat-progress-summary")).toHaveTextContent(
      "Opening the webpage"
    )
  })
})

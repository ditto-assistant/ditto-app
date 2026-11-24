import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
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

    const { container } = render(() => (
      <AgentProgressLine progress={progress()} />
    ))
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
    expect(
      container.querySelector(".chat-progress-text-out")?.textContent
    ).toBe("Thinking it through")
  })

  it("refreshes catalog iconUrl reactively when composio-apps loads after mount", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <AgentProgressLine
          progress={{
            summary: "Checking Acme CRM",
            icons: ["acmecrm"],
            phase: "tools",
            seq: 1,
            updateId: 1,
            at: Date.now(),
          }}
        />
      </QueryClientProvider>
    ))
    const badge = screen.getByTestId("chat-progress-icon-acmecrm")
    expect(badge.querySelector("img")).toBeNull()

    queryClient.setQueryData(["composio-apps", "all"], {
      apps: [
        {
          slug: "acmecrm",
          name: "Acme CRM",
          iconUrl: "https://cdn.example.com/acmecrm.svg",
        },
      ],
    })
    flush()
    const img = screen
      .getByTestId("chat-progress-icon-acmecrm")
      .querySelector("img")
    expect(img).not.toBeNull()
    expect(img?.getAttribute("src")).toBe("https://cdn.example.com/acmecrm.svg")

    // Catalog refresh with a rotated iconUrl must immediately update the badge.
    queryClient.setQueryData(["composio-apps", "all"], {
      apps: [
        {
          slug: "acmecrm",
          name: "Acme CRM",
          iconUrl: "https://cdn.example.com/acmecrm-v2.svg",
        },
      ],
    })
    flush()
    const updatedImg = screen
      .getByTestId("chat-progress-icon-acmecrm")
      .querySelector("img")
    expect(updatedImg?.getAttribute("src")).toBe(
      "https://cdn.example.com/acmecrm-v2.svg"
    )
  })
})

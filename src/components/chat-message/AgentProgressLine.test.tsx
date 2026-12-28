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
    // The light passes over the same words, which are read out only once.
    const copy = container.querySelector(".chat-progress-light > span")
    expect(copy).toHaveAttribute("data-text", "Opening the webpage")
    expect(copy?.textContent).toBe("")
    expect(copy?.closest("[aria-hidden='true']")).not.toBeNull()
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

  it("renders a progress bar, step counter, and time expectation when structured scan fields are present", () => {
    const [progress, setProgress] = createSignal<ChatProgressState>({
      summary: "Connecting to your Gmail inbox",
      detail: "First inbox scan usually takes 15–30 seconds",
      icons: ["gmail"],
      phase: "tools",
      step: 1,
      total: 4,
      seq: 1,
      updateId: 1,
      at: Date.now(),
    })

    render(() => <AgentProgressLine progress={progress()} />)

    expect(screen.getByTestId("chat-progress-line")).toHaveClass("has-detail")
    expect(screen.getByTestId("chat-progress-step")).toHaveTextContent("1/4")
    const bar = screen.getByTestId("chat-progress-bar")
    expect(bar).toHaveAttribute("role", "progressbar")
    expect(bar).toHaveAttribute("aria-valuenow", "1")
    expect(bar).toHaveAttribute("aria-valuemax", "4")
    expect(screen.getByTestId("chat-progress-detail")).toHaveTextContent(
      "First inbox scan usually takes 15–30 seconds"
    )

    const width1 = parseInt(
      screen.getByTestId("chat-progress-bar-fill").style.width,
      10
    )

    setProgress({
      summary: "Scanned 184 emails, finding your apps",
      detail: "First inbox scan usually takes 15–30 seconds",
      icons: ["gmail"],
      phase: "tools",
      step: 3,
      total: 4,
      seq: 3,
      updateId: 3,
      at: Date.now(),
    })
    flush()

    expect(screen.getByTestId("chat-progress-step")).toHaveTextContent("3/4")
    expect(screen.getByTestId("chat-progress-summary")).toHaveTextContent(
      "Scanned 184 emails, finding your apps"
    )
    const width3 = parseInt(
      screen.getByTestId("chat-progress-bar-fill").style.width,
      10
    )
    expect(width3).toBeGreaterThan(width1)
  })

  it("renders an indeterminate progress bar when detail is present without step/total", () => {
    render(() => (
      <AgentProgressLine
        progress={{
          summary: "Connecting to your Gmail inbox",
          detail: "First inbox scan usually takes 15–30 seconds",
          icons: ["gmail"],
          phase: "tools",
          updateId: 0,
          at: 0,
        }}
      />
    ))
    const bar = screen.getByTestId("chat-progress-bar")
    expect(bar).toHaveAttribute("data-indeterminate", "true")
    expect(bar).not.toHaveAttribute("aria-valuenow")
    expect(screen.queryByTestId("chat-progress-step")).toBeNull()
    expect(screen.getByTestId("chat-progress-detail")).toHaveTextContent(
      "First inbox scan usually takes 15–30 seconds"
    )
  })

  it("clamps aria-valuenow and step pill when step exceeds total", () => {
    render(() => (
      <AgentProgressLine
        progress={{
          summary: "Found 3 apps, reading key threads",
          detail: "Almost ready — pulling highlights from your inbox",
          icons: ["gmail", "linear"],
          phase: "tools",
          step: 9,
          total: 4,
          seq: 5,
          updateId: 5,
          at: Date.now(),
        }}
      />
    ))
    const bar = screen.getByTestId("chat-progress-bar")
    expect(bar).toHaveAttribute("aria-valuenow", "4")
    expect(bar).toHaveAttribute("aria-valuemax", "4")
    expect(screen.getByTestId("chat-progress-step")).toHaveTextContent("4/4")
  })

  it("keeps ordinary single-line progress free of progress bar and detail chrome", () => {
    render(() => (
      <AgentProgressLine
        progress={{
          summary: "Checking your calendar",
          icons: ["googlecalendar"],
          phase: "tools",
          seq: 1,
          updateId: 1,
          at: Date.now(),
        }}
      />
    ))
    expect(screen.getByTestId("chat-progress-line")).not.toHaveClass(
      "has-detail"
    )
    expect(screen.queryByTestId("chat-progress-bar")).toBeNull()
    expect(screen.queryByTestId("chat-progress-step")).toBeNull()
    expect(screen.queryByTestId("chat-progress-detail")).toBeNull()
  })
})

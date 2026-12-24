import { flush } from "solid-js"
import { describe, expect, it } from "vitest"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { ExcludedToolsPill } from "./ExcludedToolsPill"

describe("ExcludedToolsPill", () => {
  it("renders nothing when excludedToolGroups and revokedTools are absent or empty", () => {
    const { container: absent } = render(() => <ExcludedToolsPill />)
    expect(absent.textContent).toBe("")

    const { container: empty } = render(() => (
      <ExcludedToolsPill excludedToolGroups={[]} revokedTools={[]} />
    ))
    expect(empty.textContent).toBe("")
  })

  it("renders an understated skipped-for-this-turn pill and expands removed tool details", () => {
    render(() => (
      <ExcludedToolsPill
        excludedToolGroups={["web_search"]}
        revokedTools={["read_links", "search_web"]}
      />
    ))

    const trigger = screen.getByTestId("excluded-tools-trigger")
    expect(trigger).toHaveTextContent("Skipped for this turn: Web search")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).not.toHaveAttribute("aria-controls")
    expect(screen.queryByTestId("excluded-tools-details")).toBeNull()

    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    const details = screen.getByTestId("excluded-tools-details")
    expect(trigger).toHaveAttribute("aria-controls", details.id)
    expect(details).toHaveTextContent("Web search")
    expect(details).toHaveTextContent("read_links, search_web")

    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).not.toHaveAttribute("aria-controls")
    expect(screen.queryByTestId("excluded-tools-details")).toBeNull()
  })

  it("summarizes multiple excluded tool groups with an overflow count", () => {
    render(() => (
      <ExcludedToolsPill
        excludedToolGroups={["web_search", "calendar", "email_outbound"]}
        revokedTools={[
          "calendar_list_events",
          "gmail_send",
          "read_links",
          "search_web",
        ]}
      />
    ))

    const trigger = screen.getByTestId("excluded-tools-trigger")
    expect(trigger).toHaveTextContent(
      "Skipped for this turn: Web search, Calendar +1"
    )
    fireEvent.click(trigger)
    flush()
    const details = screen.getByTestId("excluded-tools-details")
    expect(details).toHaveTextContent("Sending email")
  })

  it("falls back cleanly to revokedTools when excludedToolGroups is omitted", () => {
    render(() => <ExcludedToolsPill revokedTools={["search_web"]} />)
    expect(screen.getByTestId("excluded-tools-trigger")).toHaveTextContent(
      "Skipped for this turn: Search Web"
    )
  })
})

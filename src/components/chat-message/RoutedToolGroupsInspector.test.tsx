import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import { RoutedToolGroupsInspector } from "./RoutedToolGroupsInspector"

afterEach(cleanup)

describe("RoutedToolGroupsInspector", () => {
  it("renders nothing when groups metadata is absent or empty", () => {
    const { container: absent } = render(() => <RoutedToolGroupsInspector />)
    expect(absent.textContent).toBe("")

    const { container: empty } = render(() => (
      <RoutedToolGroupsInspector groups={[]} />
    ))
    expect(empty.textContent).toBe("")
  })

  it("displays active/expanded tool groups as pills and toggles collapsed groups", () => {
    render(() => (
      <RoutedToolGroupsInspector
        groups={[
          {
            server: "github",
            active: 8,
            total: 25,
            expanded: true,
            reason: "mentioned",
          },
          {
            server: "calendar",
            active: 2,
            total: 20,
            expanded: false,
            reason: "shortlisted",
          },
          {
            server: "jira",
            active: 0,
            total: 18,
            expanded: false,
            reason: "collapsed",
          },
          {
            server: "slack",
            active: 0,
            total: 22,
            expanded: false,
            reason: "collapsed",
          },
        ]}
      />
    ))

    const pills = screen.getAllByTestId("routed-tool-group-pill")
    expect(pills).toHaveLength(2)
    expect(pills[0]).toHaveTextContent("github")
    expect(pills[0]).toHaveTextContent("8/25")
    expect(pills[0]).toHaveAttribute("data-expanded", "true")
    expect(pills[1]).toHaveTextContent("calendar")
    expect(pills[1]).toHaveTextContent("2/20")

    // Collapsed groups stay hidden until toggled.
    expect(screen.queryByTestId("routed-tool-groups-collapsed")).toBeNull()
    const collapsedTrigger = screen.getByTestId(
      "routed-tool-groups-collapsed-trigger"
    )
    expect(collapsedTrigger).toHaveTextContent("2 collapsed")

    fireEvent.click(collapsedTrigger)
    flush()
    const collapsedList = screen.getByTestId("routed-tool-groups-collapsed")
    expect(collapsedList).toHaveTextContent("jira")
    expect(collapsedList).toHaveTextContent("(18)")
    expect(collapsedList).toHaveTextContent("slack")
    expect(collapsedList).toHaveTextContent("(22)")
  })
})

/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AutomationTool } from "@/api/automations"
import { ToolAccessMatrix } from "./ToolAccessMatrix"

function makeToolkitTools(
  toolkit: string,
  count: number,
  group = "composio"
): AutomationTool[] {
  const prefix = toolkit.toLowerCase().replace(/\s+/g, "_")
  return Array.from({ length: count }, (_, index) => ({
    name: `${prefix}_action_${index + 1}`,
    label: `${toolkit} Action ${index + 1}`,
    group,
    toolkit,
    requiresApproval: index % 2 === 0,
  }))
}

describe("ToolAccessMatrix", () => {
  afterEach(() => cleanup())

  // DITTO-3122: Loading state must never display the empty-filter copy at the
  // same time as "Loading your tools…".
  it("hides 'No tools match your filter.' while loading or errored", () => {
    const view = render(() => (
      <ToolAccessMatrix
        catalog={[]}
        loading
        allowed=""
        autoApprove=""
        onAllowedChange={vi.fn()}
        onAutoApproveChange={vi.fn()}
      />
    ))
    expect(screen.getByText("Loading your tools…")).toBeInTheDocument()
    expect(screen.queryByText("No tools match your filter.")).toBeNull()
    view.unmount()

    render(() => (
      <ToolAccessMatrix
        catalog={[]}
        error
        allowed=""
        autoApprove=""
        onAllowedChange={vi.fn()}
        onAutoApproveChange={vi.fn()}
      />
    ))
    expect(screen.getByText("Couldn't load tools.")).toBeInTheDocument()
    expect(screen.queryByText("No tools match your filter.")).toBeNull()
  })

  // DITTO-3122: Large multi-app catalogs collapse non-priority third-party
  // sections and paginate open sections so thousands of tools never dump a
  // multi-megabyte checkbox tree into the DOM on open.
  it("groups large catalogs by toolkit, collapses non-priority apps, and paginates open groups", () => {
    const catalog: AutomationTool[] = [
      {
        name: "search_memory",
        label: "Search memory",
        group: "built-in",
        requiresApproval: false,
      },
      ...makeToolkitTools("Slack", 5),
      ...makeToolkitTools("Notion", 60),
      ...makeToolkitTools("Linear", 50),
    ]

    render(() => (
      <ToolAccessMatrix
        catalog={catalog}
        allByDefault
        priorityToolkits={["slack"]}
        allowed=""
        autoApprove=""
        onAllowedChange={vi.fn()}
        onAutoApproveChange={vi.fn()}
      />
    ))

    // Priority toolkit (Slack) and core built-ins start expanded.
    expect(
      screen.getByRole("checkbox", { name: "Allow Slack Action 1" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("checkbox", { name: "Allow Search memory" })
    ).toBeInTheDocument()

    // Non-priority connected apps start collapsed with disclosure buttons.
    const notionToggle = screen.getByRole("button", { name: /Notion/i })
    expect(notionToggle).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.queryByRole("checkbox", { name: "Allow Notion Action 1" })
    ).toBeNull()
    expect(
      screen.queryByRole("checkbox", { name: "Allow Linear Action 1" })
    ).toBeNull()

    // Expanding Notion renders the first page (40 tools) and a "Show more" button.
    fireEvent.click(notionToggle)
    flush()
    expect(notionToggle).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByRole("checkbox", { name: "Allow Notion Action 1" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("checkbox", { name: "Allow Notion Action 45" })
    ).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /Show 20 more/i }))
    flush()
    expect(
      screen.getByRole("checkbox", { name: "Allow Notion Action 45" })
    ).toBeInTheDocument()
  })

  it("auto-expands matching toolkits when filtering and shows empty state only on settled zero matches", () => {
    const catalog: AutomationTool[] = [
      ...makeToolkitTools("Slack", 10),
      ...makeToolkitTools("Linear", 60),
    ]

    render(() => (
      <ToolAccessMatrix
        catalog={catalog}
        allByDefault
        priorityToolkits={["slack"]}
        allowed=""
        autoApprove=""
        onAllowedChange={vi.fn()}
        onAutoApproveChange={vi.fn()}
      />
    ))

    expect(
      screen.queryByRole("checkbox", { name: "Allow Linear Action 1" })
    ).toBeNull()

    const filter = screen.getByRole("textbox", { name: "Filter tools" })
    fireEvent.input(filter, { target: { value: "Linear Action 12" } })
    flush()
    expect(
      screen.getByRole("checkbox", { name: "Allow Linear Action 12" })
    ).toBeInTheDocument()

    fireEvent.input(filter, { target: { value: "definitely-not-a-tool" } })
    flush()
    expect(screen.getByText("No tools match your filter.")).toBeInTheDocument()
  })

  it("renders every tool without pagination when the catalog is at or below the collapse threshold", () => {
    const catalog: AutomationTool[] = makeToolkitTools("Slack", 45)

    render(() => (
      <ToolAccessMatrix
        catalog={catalog}
        allByDefault
        priorityToolkits={["slack"]}
        allowed=""
        autoApprove=""
        onAllowedChange={vi.fn()}
        onAutoApproveChange={vi.fn()}
      />
    ))

    expect(
      screen.getByRole("checkbox", { name: "Allow Slack Action 1" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("checkbox", { name: "Allow Slack Action 45" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Show .* more/i })).toBeNull()
  })

  it("keeps pagination active when a broad filter matches many tools in a large catalog", () => {
    const catalog: AutomationTool[] = [
      ...makeToolkitTools("Slack", 10),
      ...makeToolkitTools("Linear", 60),
    ]

    render(() => (
      <ToolAccessMatrix
        catalog={catalog}
        allByDefault
        priorityToolkits={["slack"]}
        allowed=""
        autoApprove=""
        onAllowedChange={vi.fn()}
        onAutoApproveChange={vi.fn()}
      />
    ))

    const filter = screen.getByRole("textbox", { name: "Filter tools" })
    fireEvent.input(filter, { target: { value: "Linear Action" } })
    flush()

    expect(
      screen.getByRole("checkbox", { name: "Allow Linear Action 1" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("checkbox", { name: "Allow Linear Action 45" })
    ).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /Show 20 more/i }))
    flush()
    expect(
      screen.getByRole("checkbox", { name: "Allow Linear Action 45" })
    ).toBeInTheDocument()
  })

  // DITTO-5370: "web search" found nothing although "Search the web" is listed.
  it("finds the words of a filter in any order", () => {
    const tool = (name: string, label: string): AutomationTool => ({
      name,
      label,
      group: "built-in",
      requiresApproval: false,
    })
    render(() => (
      <ToolAccessMatrix
        catalog={[
          tool("google_search", "Search the web"),
          tool("read_links", "Read web pages"),
          ...makeToolkitTools("Slack", 1),
        ]}
        allowed="none"
        autoApprove=""
        onAllowedChange={vi.fn()}
        onAutoApproveChange={vi.fn()}
      />
    ))
    const filter = (value: string) => {
      fireEvent.input(screen.getByRole("textbox", { name: "Filter tools" }), {
        target: { value },
      })
      flush()
      return screen
        .queryAllByRole("checkbox", { name: /^Allow / })
        .map((box) => box.getAttribute("aria-label"))
    }
    expect(filter(" web  SEARCH ")).toEqual(["Allow Search the web"])
    expect(filter("action slack")).toEqual(["Allow Slack Action 1"])
    expect(filter("web slack")).toEqual([])
  })

  // DITTO-5371: Auto-run could be ticked on a tool the run never gets.
  it("offers Auto-run only on allowed tools and counts only those", () => {
    const [allowed, setAllowed] = createSignal("none")
    const [auto, setAuto] = createSignal("slack_action_1")
    render(() => (
      <ToolAccessMatrix
        catalog={makeToolkitTools("Slack", 3)}
        allowed={allowed()}
        autoApprove={auto()}
        onAllowedChange={setAllowed}
        onAutoApproveChange={setAuto}
      />
    ))
    const autoRun = (n: number) =>
      screen.getByLabelText<HTMLInputElement>(`Auto-run Slack Action ${n}`)
    const count = () => screen.queryByText(/^\d+ auto-run$/)?.textContent
    expect(autoRun(1)).toBeDisabled()
    expect(autoRun(1).checked).toBe(false)
    expect(count()).toBeUndefined()

    fireEvent.click(screen.getByLabelText("Allow Slack Action 1"))
    flush()
    expect(autoRun(1)).toBeEnabled()
    expect(autoRun(1).checked).toBe(true)
    expect(autoRun(3)).toBeDisabled()
    expect(count()).toBe("1 auto-run")

    fireEvent.click(autoRun(1))
    flush()
    expect(auto()).toBe("")
    expect(count()).toBeUndefined()
  })

  // DITTO-1478: an allowlist of ["none"] gives a run no tools, whatever else
  // is listed; an empty one gives it every tool.
  describe("the no-tools entry", () => {
    const catalog = makeToolkitTools("Slack", 3)
    const mount = (initial: string, allByDefault = false) => {
      const [allowed, setAllowed] = createSignal(initial)
      render(() => (
        <ToolAccessMatrix
          catalog={catalog}
          allByDefault={allByDefault}
          allowed={allowed()}
          autoApprove=""
          onAllowedChange={setAllowed}
          onAutoApproveChange={vi.fn()}
        />
      ))
      const box = (n: number) =>
        screen.getByLabelText<HTMLInputElement>(`Allow Slack Action ${n}`)
      const toggle = (n: number) => {
        fireEvent.click(box(n))
        flush()
      }
      return { allowed, box, toggle }
    }

    it("goes away when a tool is picked, so the run really gets the tool", () => {
      const { allowed, toggle } = mount("none")
      expect(screen.queryByLabelText("Allow none")).toBeNull()
      expect(screen.getByText("No tools allowed")).toBeInTheDocument()
      toggle(2)
      expect(allowed()).toBe("slack_action_2")
    })

    it.each([false, true])(
      "comes back when the last tool is unpicked, instead of allowing every tool (all by default: %s)",
      (allByDefault) => {
        const { allowed, box, toggle } = mount("slack_action_1", allByDefault)
        toggle(1)
        expect(allowed()).toBe("none")
        expect(box(1).checked).toBe(false)
        expect(screen.queryByText("All tools allowed")).toBeNull()
      }
    )

    it("shows tools saved beside it as off, which is how they run", () => {
      const { allowed, box, toggle } = mount("slack_action_1, none")
      expect(box(1).checked).toBe(false)
      toggle(1)
      expect(allowed()).toBe("slack_action_1")
      expect(box(1).checked).toBe(true)
    })

    it("gives only the picked tool when it is the only one listed", () => {
      const onAllowedChange = vi.fn()
      render(() => (
        <ToolAccessMatrix
          catalog={[]}
          allByDefault
          allowed="none, retired_tool"
          autoApprove=""
          onAllowedChange={onAllowedChange}
          onAutoApproveChange={vi.fn()}
        />
      ))
      fireEvent.click(screen.getByLabelText(/^Allow /))
      flush()
      expect(onAllowedChange).toHaveBeenCalledExactlyOnceWith("retired_tool")
    })

    it("stays apart from an empty list, which allows every tool", () => {
      const { allowed, toggle } = mount("")
      expect(screen.getByText("All tools allowed")).toBeInTheDocument()
      toggle(1)
      expect(allowed()).toBe("slack_action_1")
    })
  })
})

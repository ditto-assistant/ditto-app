import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import type { AgentToolsResponse } from "@/api/agentTools"
import {
  type AgentToolMode,
  AgentToolPicker,
} from "@/components/threads/AgentToolPicker"

const memberCatalog: AgentToolsResponse = {
  workspaceKind: "company",
  personalConnectionPolicy: "deny",
  companyId: "company-1",
  companyRole: "member",
  tools: [],
  connections: [
    {
      id: "descript-1",
      name: "Descript",
      description: "Video editing",
      group: "mcp",
      accessStatus: "requestable",
    },
  ],
}

function openDisclosure(button: HTMLElement) {
  expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true)
  fireEvent.click(button)
  flush()
  expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(false)
  expect(button).toHaveAttribute("aria-expanded", "true")
  expect(fireEvent.keyDown(button, { key: " " })).toBe(true)
}

describe("AgentToolPicker filters", () => {
  it.each([
    ["ditto", /Ditto tools/, "Find a tool"],
    ["app", /Connected apps/, "Find an app or action"],
  ] as const)(
    "prevents implicit form submission from the %s filter",
    async (group, heading, name) => {
      const submit = vi.fn()
      const tools = Array.from({ length: 7 }, (_, i) => ({
        name: `tool_${i}`,
        label: `Tool ${i}`,
        group,
        connectionId: "",
        connectionName: "",
        personalConnection: false,
        description: "",
        available: true,
        blockedReason: "",
      }))
      render(() => (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <AgentToolPicker
            catalog={{ ...memberCatalog, tools, connections: [] }}
            loading={false}
            error={false}
            mode="custom"
            selected={["tool_0"]}
            onModeChange={vi.fn()}
            onSelectedChange={vi.fn()}
          />
          <button type="submit">Create agent</button>
        </form>
      ))
      openDisclosure(screen.getByRole("button", { name: heading }))
      if (group === "app")
        openDisclosure(screen.getByRole("button", { expanded: false }))
      const filter = await screen.findByRole("textbox", { name })
      fireEvent.input(filter, { target: { value: "Tool 2" } })
      const enter = (options: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
          ...options,
        })
        fireEvent(filter, event)
        return event.defaultPrevented
      }
      expect(enter({ isComposing: true })).toBe(false)
      expect(enter({ keyCode: 229 })).toBe(true)
      expect(enter()).toBe(true)
      expect(filter).toHaveValue("Tool 2")
      expect(submit).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole("button", { name: "Create agent" }))
      expect(submit).toHaveBeenCalledOnce()
    }
  )
})

describe("AgentToolPicker search", () => {
  const appTool = (
    app: string,
    name: string,
    label: string,
    access: "read_only" | "write" | "destructive"
  ) => ({
    name,
    label,
    description: `${label} in the workspace`,
    group: "composio",
    connectionId: app.toLowerCase(),
    connectionName: app,
    personalConnection: true,
    access,
    available: true,
    blockedReason: "",
  })
  const appTools = [
    appTool("Confluence", "confluence_get_page", "Get page", "read_only"),
    appTool("Confluence", "confluence_create_page", "Create page", "write"),
    appTool(
      "Confluence",
      "confluence_delete_page",
      "Delete page",
      "destructive"
    ),
    appTool("Jira", "jira_get_issue", "Get issue", "read_only"),
    appTool("Jira", "jira_create_issue", "Create issue", "write"),
    appTool("Jira", "jira_delete_issue", "Delete issue", "destructive"),
    appTool("Jira", "jira_delete_comment", "Delete comment", "destructive"),
  ]
  const dittoTools = [
    "create_workflow",
    "run_workflow",
    "search_web",
    "search_x",
    "save_memory",
    "create_space",
    "read_links",
  ].map((name) => ({
    name,
    label: name.replaceAll("_", " "),
    description: "",
    group: "ditto",
    connectionId: "",
    connectionName: "",
    personalConnection: false,
    available: true,
    blockedReason: "",
  }))

  /** Renders the picker as its editor does, keeping what was chosen. */
  function renderPicker(
    tools: AgentToolsResponse["tools"],
    initial: string[],
    source: RegExp
  ) {
    const [selected, setSelected] = createSignal(initial)
    render(() => (
      <AgentToolPicker
        catalog={{
          ...memberCatalog,
          workspaceKind: "personal",
          tools,
          connections: [],
        }}
        loading={false}
        error={false}
        mode="custom"
        selected={selected()}
        onModeChange={vi.fn()}
        onSelectedChange={setSelected}
      />
    ))
    openDisclosure(screen.getByRole("button", { name: source }))
    const search = (value: string) => {
      fireEvent.input(screen.getByRole("textbox"), { target: { value } })
      flush()
    }
    const press = (name: string | RegExp) => {
      fireEvent.click(screen.getByRole("button", { name }))
      flush()
    }
    const actions = () =>
      screen
        .queryAllByRole("button", { name: /^(Enable|Disable) / })
        .map((button) =>
          button.getAttribute("aria-label")?.replace(/^\w+ /, "")
        )
    return { selected, search, press, actions }
  }
  const names = (tools: { name: string }[]) => tools.map((tool) => tool.name)

  it("clears and selects only the tools a search found", () => {
    const { selected, search, press } = renderPicker(
      dittoTools,
      names(dittoTools),
      /Ditto tools/
    )
    search("workflow")
    press("Clear matching (2)")
    expect(selected()).toEqual(names(dittoTools.slice(2)))
    press("Select matching (2)")
    expect(new Set(selected())).toEqual(new Set(names(dittoTools)))

    search("nothing like this")
    expect(
      screen.getByRole("button", { name: "Select matching (0)" })
    ).toBeDisabled()

    search("")
    press("Clear")
    expect(selected()).toEqual([])
  })

  it("clears and selects only the app actions a search found", () => {
    const { selected, search, press } = renderPicker(
      appTools,
      [],
      /Connected apps/
    )
    search("delete")
    press("Select matching (3)")
    expect(selected()).toEqual([
      "confluence_delete_page",
      "jira_delete_issue",
      "jira_delete_comment",
    ])
    press("Clear matching (3)")
    expect(selected()).toEqual([])
  })

  it("shows found actions at once, whatever the word order", () => {
    const { search, press, actions } = renderPicker(
      appTools,
      [],
      /Connected apps/
    )
    expect(actions()).toEqual([])
    expect(screen.getByText("Access levels")).toBeInTheDocument()

    search("delete")
    expect(actions()).toEqual(["Delete page", "Delete issue", "Delete comment"])
    // The levels cover every action, so they step aside for the matches.
    expect(screen.queryByText("Access levels")).toBeNull()

    search("issue create")
    expect(actions()).toEqual(["Create issue"])
    search("jira delete")
    expect(actions()).toEqual(["Delete issue", "Delete comment"])

    // An app can still be closed, until the search changes.
    press(/^Jira/)
    expect(actions()).toEqual([])
    search("delete jira")
    expect(actions()).toEqual(["Delete issue", "Delete comment"])

    search("")
    expect(actions()).toEqual([])
  })

  it("keeps an app found by its name alone closed", () => {
    const { search, press, actions } = renderPicker(
      appTools,
      [],
      /Connected apps/
    )
    search("jira")
    expect(screen.queryByRole("button", { name: /^Confluence/ })).toBeNull()
    expect(actions()).toEqual([])
    press(/^Jira/)
    expect(actions()).toHaveLength(4)
  })
})

it("lets tool access options stack and wrap beside the checkmark", () => {
  render(() => (
    <AgentToolPicker
      catalog={memberCatalog}
      loading={false}
      error={false}
      mode="all"
      selected={[]}
      onModeChange={vi.fn()}
      onSelectedChange={vi.fn()}
    />
  ))
  expect(screen.getByRole("radiogroup", { name: "Tool access" })).toHaveClass(
    "grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))]"
  )
  for (const label of ["All tools", "Limited access"]) {
    expect(screen.getByText(label).parentElement).toHaveClass(
      "min-w-0",
      "[overflow-wrap:anywhere]"
    )
  }
})

describe("Tool access keyboard navigation", () => {
  it.each(["tool", "source"])(
    "keeps focus when toggling a %s",
    async (kind) => {
      const [selected, setSelected] = createSignal([
        "search_memory",
        "get_partner_guide",
      ])
      const catalog = {
        ...memberCatalog,
        connections: [],
        tools: [
          {
            name: "search_memory",
            label: "Search memory",
            group: "mcp",
            connectionId: "memory",
            connectionName: "Memory",
            personalConnection: false,
            description: "",
            available: true,
            blockedReason: "",
          },
        ],
      }
      render(() => (
        <AgentToolPicker
          catalog={catalog}
          loading={false}
          error={false}
          mode="custom"
          selected={selected()}
          onModeChange={vi.fn()}
          onSelectedChange={setSelected}
        />
      ))
      fireEvent.click(screen.getByRole("button", { name: /^Memory/ }))
      const control =
        kind === "source"
          ? screen.getByRole("switch", { name: "Memory" })
          : await screen.findByRole("button", { name: "Disable Search memory" })
      control.focus()
      fireEvent.click(control)
      flush()
      expect(selected()).toEqual(["get_partner_guide"])
      expect(control).toHaveFocus()
      expect(screen.queryByText(/partner guide/i)).not.toBeInTheDocument()
    }
  )

  it.each([
    ["ArrowLeft", "ArrowRight"],
    ["ArrowDown", "ArrowUp"],
    ["Home", "End"],
  ])(
    "moves focus and selection with %s and %s without resetting the subset",
    (first, second) => {
      const [mode, setMode] = createSignal<AgentToolMode>("custom")
      const selected = vi.fn()
      render(() => (
        <AgentToolPicker
          catalog={memberCatalog}
          loading={false}
          error={false}
          mode={mode()}
          selected={["search_web"]}
          onModeChange={setMode}
          onSelectedChange={selected}
        />
      ))
      const all = screen.getByRole("radio", { name: /All tools/ })
      const limited = screen.getByRole("radio", { name: /Limited access/ })
      limited.focus()
      expect.soft(all.tabIndex).toBe(-1)
      expect(limited.tabIndex).toBe(0)
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        const event = new KeyboardEvent("keydown", {
          key: first,
          bubbles: true,
          cancelable: true,
          ...ime,
        })
        fireEvent(limited, event)
        flush()
        expect(event.defaultPrevented).toBe(false)
        expect(limited).toHaveFocus()
        expect(limited).toHaveAttribute("aria-checked", "true")
      }
      fireEvent.keyDown(limited, { key: first })
      flush()
      expect(all).toHaveFocus()
      expect(all).toHaveAttribute("aria-checked", "true")
      expect(all.tabIndex).toBe(0)
      expect(limited.tabIndex).toBe(-1)
      fireEvent.keyDown(all, { key: second })
      flush()
      expect(limited).toHaveFocus()
      expect(limited).toHaveAttribute("aria-checked", "true")
      expect(all.tabIndex).toBe(-1)
      expect(limited.tabIndex).toBe(0)
      expect(selected).not.toHaveBeenCalled()
    }
  )
})

describe("AgentToolPicker company MCP access", () => {
  it("lets a partner select a catalogued partner tool", async () => {
    const selected = vi.fn()
    render(() => (
      <AgentToolPicker
        catalog={{
          workspaceKind: "personal",
          personalConnectionPolicy: "allow_all",
          companyId: "",
          companyRole: "",
          connections: [],
          tools: [
            {
              name: "get_partner_guide",
              label: "Get Partner Guide",
              description: "Read the guide",
              group: "partner",
              connectionId: "partner",
              connectionName: "Partner tools",
              personalConnection: false,
              available: true,
              blockedReason: "",
              access: "read_only",
            },
          ],
        }}
        loading={false}
        error={false}
        mode="custom"
        selected={[]}
        onModeChange={() => undefined}
        onSelectedChange={selected}
      />
    ))

    fireEvent.click(screen.getByRole("button", { name: /Partner tools/ }))
    fireEvent.click(
      await screen.findByRole("button", { name: "Enable Get Partner Guide" })
    )
    expect(selected).toHaveBeenCalledWith(["get_partner_guide"])
  })

  it("keeps a revoked partner selection removable without naming the tool", async () => {
    const selected = vi.fn()
    render(() => (
      <AgentToolPicker
        catalog={{ ...memberCatalog, connections: [] }}
        loading={false}
        error={false}
        mode="custom"
        selected={["get_partner_guide"]}
        onModeChange={() => undefined}
        onSelectedChange={selected}
      />
    ))

    fireEvent.click(screen.getByRole("button", { name: /Unavailable/ }))
    expect(screen.queryByText(/partner guide/i)).not.toBeInTheDocument()
    fireEvent.click(
      await screen.findByRole("button", { name: "Disable Unavailable" })
    )
    expect(selected).toHaveBeenCalledWith([])
  })

  it("preserves the name of an unrelated unavailable MCP tool", async () => {
    render(() => (
      <AgentToolPicker
        catalog={{ ...memberCatalog, connections: [] }}
        loading={false}
        error={false}
        mode="custom"
        selected={["example__list_partner_invoices"]}
        onModeChange={() => undefined}
        onSelectedChange={() => undefined}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: /Unavailable/ }))
    expect(
      await screen.findByRole("button", {
        name: /Disable example\s+list partner invoices/,
      })
    ).toBeInTheDocument()
  })

  it("distinguishes multiple unavailable partner selections", async () => {
    const selected = vi.fn()
    render(() => (
      <AgentToolPicker
        catalog={{ ...memberCatalog, connections: [] }}
        loading={false}
        error={false}
        mode="custom"
        selected={[
          "get_partner_guide",
          "example__list_partner_invoices",
          "get_partner_pipeline",
        ]}
        onModeChange={() => undefined}
        onSelectedChange={selected}
      />
    ))
    fireEvent.click(screen.getByRole("button", { name: /Unavailable/ }))
    expect(
      await screen.findByRole("button", { name: "Disable Unavailable (1)" })
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Disable Unavailable (2)" })
    )
    expect(selected).toHaveBeenCalledWith([
      "get_partner_guide",
      "example__list_partner_invoices",
    ])
    expect(
      screen.queryByText(/partner guide|partner pipeline/i)
    ).not.toBeInTheDocument()
  })

  it("lets a company member request a personal MCP connection", () => {
    const request = vi.fn()
    render(() => (
      <AgentToolPicker
        catalog={memberCatalog}
        loading={false}
        error={false}
        mode="all"
        selected={[]}
        onModeChange={() => undefined}
        onSelectedChange={() => undefined}
        onRequestConnection={request}
      />
    ))

    fireEvent.click(
      screen.getByRole("button", { name: "Request access for Descript" })
    )
    expect(request).toHaveBeenCalledWith("descript-1")
  })

  it("shows pending requests without offering a second request", () => {
    render(() => (
      <AgentToolPicker
        catalog={{
          ...memberCatalog,
          connections: [
            { ...memberCatalog.connections[0], accessStatus: "pending" },
          ],
        }}
        loading={false}
        error={false}
        mode="all"
        selected={[]}
        onModeChange={() => undefined}
        onSelectedChange={() => undefined}
      />
    ))

    expect(screen.getByText("Pending")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Request access for Descript" })
    ).not.toBeInTheDocument()
  })

  it("does not offer requests to a company workspace guest", () => {
    render(() => (
      <AgentToolPicker
        catalog={{ ...memberCatalog, companyRole: "" }}
        loading={false}
        error={false}
        mode="all"
        selected={[]}
        onModeChange={() => undefined}
        onSelectedChange={() => undefined}
      />
    ))

    expect(
      screen.queryByRole("button", { name: "Request access for Descript" })
    ).not.toBeInTheDocument()
  })

  it("prevents overlapping access requests", () => {
    render(() => (
      <AgentToolPicker
        catalog={{
          ...memberCatalog,
          connections: [
            ...memberCatalog.connections,
            {
              ...memberCatalog.connections[0],
              id: "linear-1",
              name: "Linear",
            },
          ],
        }}
        loading={false}
        error={false}
        mode="all"
        selected={[]}
        onModeChange={() => undefined}
        onSelectedChange={() => undefined}
        requestingConnectionId="descript-1"
      />
    ))

    expect(
      screen.getByRole("button", { name: "Request access for Linear" })
    ).toBeDisabled()
  })

  it("keeps owner MCP tools subject to the per-agent selector", () => {
    const selected = vi.fn()
    render(() => (
      <AgentToolPicker
        catalog={{
          workspaceKind: "company",
          personalConnectionPolicy: "deny",
          companyId: "company-1",
          companyRole: "owner",
          connections: [
            {
              id: "descript-1",
              name: "Descript",
              description: "Video editing",
              group: "mcp",
              accessStatus: "available",
            },
          ],
          tools: [
            {
              name: "descript__edit_video",
              label: "Edit Video",
              description: "Edit a video",
              group: "mcp",
              connectionId: "descript-1",
              connectionName: "Descript",
              personalConnection: true,
              available: true,
              blockedReason: "",
            },
          ],
        }}
        loading={false}
        error={false}
        mode="custom"
        selected={["descript__edit_video"]}
        onModeChange={() => undefined}
        onSelectedChange={selected}
      />
    ))

    expect(
      screen.getByText(
        /As the company owner, your MCP connections are available/
      )
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("switch", { name: "Descript" }))
    expect(selected).toHaveBeenCalledWith([])
  })

  it("groups Ditto Space tools under the Spaces category", async () => {
    const selected = vi.fn()
    render(() => (
      <AgentToolPicker
        catalog={{
          workspaceKind: "personal",
          personalConnectionPolicy: "allow_all",
          companyId: "",
          companyRole: "",
          connections: [],
          tools: [
            {
              name: "create_space",
              label: "Create Space",
              description: "Create a new space",
              group: "ditto",
              connectionId: "",
              connectionName: "",
              personalConnection: false,
              available: true,
              blockedReason: "",
            },
            {
              name: "update_space",
              label: "Update Space",
              description: "Update a space",
              group: "ditto",
              connectionId: "",
              connectionName: "",
              personalConnection: false,
              available: true,
              blockedReason: "",
            },
          ],
        }}
        loading={false}
        error={false}
        mode="custom"
        selected={[]}
        onModeChange={() => undefined}
        onSelectedChange={selected}
      />
    ))

    openDisclosure(screen.getByRole("button", { name: /Ditto tools/ }))
    openDisclosure(await screen.findByRole("button", { name: /Spaces/ }))
    fireEvent.click(
      await screen.findByRole("button", { name: "Enable Create Space" })
    )
    expect(selected).toHaveBeenCalledWith(["create_space"])
  })

  it("names each built-in app's source and switch after the app", () => {
    const selected = vi.fn()
    const tool = (
      name: string,
      connectionId: string,
      connectionName: string
    ) => ({
      name,
      label: name,
      description: "",
      group: "ditto",
      connectionId,
      connectionName,
      personalConnection: Boolean(connectionId),
      available: true,
      blockedReason: "",
    })
    render(() => (
      <AgentToolPicker
        catalog={{
          workspaceKind: "personal",
          personalConnectionPolicy: "allow_all",
          companyId: "",
          companyRole: "",
          connections: [],
          tools: [
            tool("search_web", "", ""),
            tool("slack_send", "slack", "Slack"),
            tool("save_chats", "chat_memory", "Chat memory"),
          ],
        }}
        loading={false}
        error={false}
        mode="custom"
        selected={["search_web", "slack_send", "save_chats"]}
        onModeChange={() => undefined}
        onSelectedChange={selected}
      />
    ))

    expect(
      screen
        .getAllByRole("switch")
        .map((element) => element.getAttribute("aria-label"))
    ).toEqual(["Ditto tools", "Slack", "Chat memory"])
    expect(screen.getAllByText("Ditto tools")).toHaveLength(1)
    fireEvent.click(screen.getByRole("switch", { name: "Slack" }))
    expect(selected).toHaveBeenCalledWith(["search_web", "save_chats"])
  })
})

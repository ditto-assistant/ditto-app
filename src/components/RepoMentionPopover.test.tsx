import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import {
  type MentionOption,
  RepoMentionPopover,
} from "@/components/RepoMentionPopover"
import { observeTopDrawerGeometry } from "@/lib/topDrawer"

const app: MentionOption = {
  key: "app:notion",
  kind: "app",
  label: "Notion",
  detail: "18 tools",
  token: "@app:notion",
  contextMention: { type: "app", id: "notion", token: "@app:notion" },
}

const server: MentionOption = {
  key: "mcp:linear",
  kind: "mcp_server",
  label: "Linear workspace",
  detail: "Connected MCP server",
  token: "@mcp:linear-a1b2c3d4",
  contextMention: {
    type: "mcp_server",
    id: "server-1",
    token: "@mcp:linear-a1b2c3d4",
  },
}

const repo: MentionOption = {
  key: "repo:1",
  kind: "repository",
  label: "backend",
  detail: "ditto-assistant",
  token: "@repo:ditto-assistant/backend",
  displayLabel: "ditto-assistant/backend",
  iconUrl: "https://avatars.githubusercontent.com/u/1?v=4",
  iconKind: "github",
  private: true,
  trailing: "Go",
  contextMention: {
    type: "github_repo",
    id: "ditto-assistant/backend",
    token: "@repo:ditto-assistant/backend",
  },
}

afterEach(() => cleanup())

describe("RepoMentionPopover", () => {
  it("reserves space when apps arrive before the agent catalog", async () => {
    const [pending, setPending] = createSignal(true)
    render(() => (
      <RepoMentionPopover
        items={[app]}
        isLoading={false}
        agentCatalogPending={pending()}
        visible
        selectedIndex={0}
        onSelect={vi.fn()}
      />
    ))
    const panel = screen.getByRole("listbox").parentElement!
    expect(panel.style.height).toBe("320px")
    setPending(false)
    await waitFor(() => expect(panel.style.height).toBe(""))
  })

  it("keeps agent targets stable as the catalog replaces local results", async () => {
    const local: MentionOption = {
      key: "agent:search",
      kind: "agent",
      label: "Search",
      detail: "Agent",
      token: "@Search",
    }
    const [items, setItems] = createSignal([local])
    const [query, setQuery] = createSignal("")
    const onSelect = vi.fn()
    render(() => (
      <RepoMentionPopover
        items={items()}
        isLoading
        visible
        selectedIndex={0}
        query={query()}
        onSelect={onSelect}
      />
    ))
    const panel = screen.getByRole("listbox").parentElement!
    const row = screen.getByRole("option")
    expect(panel.style.height).toBe("320px")
    const refreshed = { ...local, label: "Search team", token: "@Search-team" }
    setItems([refreshed, app])
    await waitFor(() =>
      expect(screen.getByRole("option", { name: /Search team/ })).toBe(row)
    )
    fireEvent.mouseDown(row)
    expect(onSelect).toHaveBeenCalledWith(refreshed)
    setQuery("sea")
    await waitFor(() => expect(panel.style.height).toBe(""))
  })

  it("scrolls an offscreen keyboard selection inside the picker", async () => {
    const [selected, setSelected] = createSignal(0)
    render(() => (
      <RepoMentionPopover
        items={[app, server]}
        isLoading={false}
        visible
        selectedIndex={selected()}
        onSelect={vi.fn()}
      />
    ))
    const listbox = screen.getByRole("listbox")
    const option = screen.getByRole("option", { name: /Linear workspace/ })
    vi.spyOn(listbox, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 100, 400, 200)
    )
    vi.spyOn(option, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 320, 400, 40)
    )
    setSelected(1)
    await waitFor(() => expect(listbox.scrollTop).toBe(60))
    expect(window.scrollY).toBe(0)
  })

  it.each(["popover", "sheet"] as const)(
    "keeps app expansion in the %s picker without treating it as an app",
    (mode) => {
      const onSelect = vi.fn()
      const expand: MentionOption = {
        key: "app-action:expand",
        kind: "app",
        action: "expand_apps",
        label: "View all apps",
        detail: "",
        token: "",
      }
      render(() => (
        <RepoMentionPopover
          items={[app, expand, server]}
          isLoading={false}
          visible
          selectedIndex={1}
          onSelect={onSelect}
          mode={mode}
        />
      ))
      const action = screen.getByRole("option", { name: "View all apps" })
      expect(action.querySelector("img")).toBeNull()
      expect(action).toHaveAttribute("aria-selected", "true")
      if (mode === "sheet") fireEvent.click(action)
      else fireEvent.mouseDown(action)
      expect(onSelect).toHaveBeenCalledWith(expand)
      expect(screen.getByRole("listbox")).toBeInTheDocument()
      if (mode === "sheet") {
        expect(document.activeElement).toBe(
          screen.getByRole("searchbox", { name: "Search connected sources" })
        )
      }
    }
  )

  it("does not select a disabled app pagination action", () => {
    const onSelect = vi.fn()
    render(() => (
      <RepoMentionPopover
        items={[
          {
            key: "app-action:more",
            kind: "app",
            action: "more_apps",
            label: "Loading apps…",
            detail: "",
            token: "",
            disabled: true,
          },
        ]}
        isLoading
        visible
        selectedIndex={0}
        onSelect={onSelect}
      />
    ))
    const action = screen.getByRole("option", { name: "Loading apps…" })
    expect(action).toHaveAttribute("aria-disabled", "true")
    fireEvent.mouseDown(action)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it("groups connected apps, MCP servers, and repositories", () => {
    render(() => (
      <RepoMentionPopover
        items={[app, server, repo]}
        isLoading={false}
        visible={true}
        selectedIndex={0}
        onSelect={vi.fn()}
      />
    ))

    expect(screen.getByText("Apps")).toBeInTheDocument()
    expect(screen.getByText("MCP servers")).toBeInTheDocument()
    expect(screen.getByText("Repositories")).toBeInTheDocument()
    expect(
      screen.getByRole("option", { name: /notion.*18 tools/i })
    ).toHaveAttribute("aria-selected", "true")
    expect(
      screen.getByTestId("composer-mention-footer-hint")
    ).toHaveTextContent(/Use \/ for skills and workflows.*@ for apps/i)
  })

  it("groups skills and workflows under slash mode with a trigger hint", () => {
    const skill: MentionOption = {
      key: "skill:review",
      kind: "skill",
      label: "/review",
      detail: "Review recent code",
      token: "/review ",
    }
    const workflow: MentionOption = {
      key: "workflow:wf-1",
      kind: "workflow",
      label: "Weekly review",
      detail: "Summarize the week",
      token: "@workflow:weekly-review-12345678",
      contextMention: {
        type: "workflow",
        id: "12345678-0000-4000-8000-000000000000",
        token: "@workflow:weekly-review-12345678",
      },
    }
    const onSelect = vi.fn()
    render(() => (
      <>
        <textarea aria-label="Message Ditto" />
        <RepoMentionPopover
          items={[skill, workflow]}
          isLoading={false}
          skillMode
          visible
          selectedIndex={1}
          onSelect={onSelect}
        />
      </>
    ))

    const listbox = screen.getByRole("listbox", {
      name: "Skills and workflows",
    })
    expect(listbox).toBeInTheDocument()
    expect(screen.getByText("Use a skill")).toBeInTheDocument()
    expect(screen.getByText("Run a workflow")).toBeInTheDocument()
    expect(
      screen.getByRole("option", { name: /Weekly review/ })
    ).toHaveAttribute("aria-selected", "true")

    const footer = screen.getByTestId("composer-mention-footer-hint")
    expect(footer).toHaveTextContent(
      /Use @ for apps, files, and workflows.*\/ for skills and workflows/i
    )
    expect(listbox.contains(footer)).toBe(false)

    const textarea = screen.getByLabelText("Message Ditto")
    textarea.focus()
    expect(fireEvent.mouseDown(footer)).toBe(false)
    expect(document.activeElement).toBe(textarea)
  })

  it("renders skills and workflows in the touch sheet with a footer hint", () => {
    const workflow: MentionOption = {
      key: "workflow:wf-1",
      kind: "workflow",
      label: "Weekly review",
      detail: "Summarize the week",
      token: "@workflow:weekly-review-12345678",
      contextMention: {
        type: "workflow",
        id: "12345678-0000-4000-8000-000000000000",
        token: "@workflow:weekly-review-12345678",
      },
    }
    const onSelect = vi.fn()
    render(() => (
      <RepoMentionPopover
        items={[workflow]}
        isLoading={false}
        skillMode
        visible
        selectedIndex={0}
        onSelect={onSelect}
        mode="sheet"
      />
    ))

    expect(
      screen.getByRole("dialog", { name: "Choose a skill or workflow" })
    ).toBeInTheDocument()
    const search = screen.getByRole("searchbox", {
      name: "Search skills and workflows",
    })
    expect(search).toBeInTheDocument()
    expect(screen.getByText("Run a workflow")).toBeInTheDocument()
    const footer = screen.getByTestId("composer-mention-footer-hint")
    expect(footer).toHaveTextContent(/Use @ for apps/i)
    search.focus()
    expect(fireEvent.mouseDown(footer)).toBe(false)
    expect(document.activeElement).toBe(search)
    fireEvent.click(screen.getByRole("option", { name: /Weekly review/ }))
    expect(onSelect).toHaveBeenCalledWith(workflow)
  })

  it.each(["popover", "sheet"] as const)(
    "tells an empty skill catalog from a search with no matches in the %s",
    async (mode) => {
      const [query, setQuery] = createSignal("")
      render(() => (
        <RepoMentionPopover
          items={[]}
          isLoading={false}
          skillMode
          visible
          selectedIndex={0}
          onSelect={vi.fn()}
          mode={mode}
          query={query()}
        />
      ))
      const listbox = screen.getByRole("listbox", {
        name: "Skills and workflows",
      })
      expect(listbox).toHaveTextContent("No skills or workflows ready to use")
      expect(listbox).toHaveTextContent(
        "Add or turn them on in Settings › Skills or Settings › Workflows."
      )
      expect(listbox).not.toHaveTextContent("No matching")

      setQuery("zzz")
      await waitFor(() =>
        expect(listbox).toHaveTextContent("No matching skills or workflows")
      )
      expect(listbox).not.toHaveTextContent("ready to use")
    }
  )

  it("does not call the skill catalog empty when it failed to load", () => {
    render(() => (
      <RepoMentionPopover
        items={[]}
        isLoading={false}
        skillMode
        filesError
        visible
        selectedIndex={0}
        onSelect={vi.fn()}
        query=""
      />
    ))
    const listbox = screen.getByRole("listbox")
    expect(listbox).toHaveTextContent(
      "Some skills or workflows could not be loaded."
    )
    expect(listbox).not.toHaveTextContent("ready to use")
    expect(listbox).not.toHaveTextContent("No matching")
  })

  it("keeps option rows out of the tab order", () => {
    render(() => (
      <RepoMentionPopover
        items={[repo]}
        isLoading={false}
        visible={true}
        selectedIndex={0}
        onSelect={vi.fn()}
      />
    ))

    const option = screen.getByRole("option", {
      name: /backend.*ditto-assistant/i,
    })
    expect(option).toHaveAttribute("tabindex", "-1")
    expect(option.querySelector("img")).toHaveAttribute(
      "src",
      "https://avatars.githubusercontent.com/u/1?v=4"
    )
  })

  it("prevents mouse selection from stealing textarea focus", () => {
    const onSelect = vi.fn()
    render(() => (
      <>
        <textarea aria-label="Message Ditto" />
        <RepoMentionPopover
          items={[server]}
          isLoading={false}
          visible={true}
          selectedIndex={0}
          onSelect={onSelect}
        />
      </>
    ))

    const textarea = screen.getByLabelText("Message Ditto")
    const option = screen.getByRole("option", { name: /linear workspace/i })
    textarea.focus()

    expect(fireEvent.mouseDown(option)).toBe(false)

    expect(onSelect).toHaveBeenCalledWith(server)
    expect(document.activeElement).toBe(textarea)
  })

  it("renders a searchable touch-first mobile sheet", async () => {
    const onSelect = vi.fn()
    const onQueryChange = vi.fn()
    const onClose = vi.fn()
    render(() => (
      <RepoMentionPopover
        items={[app, repo]}
        isLoading={false}
        visible={true}
        selectedIndex={0}
        onSelect={onSelect}
        mode="sheet"
        query="git"
        onQueryChange={onQueryChange}
        onClose={onClose}
      />
    ))

    expect(
      screen.getByRole("dialog", { name: "Attach a file or connected source" })
    ).toBeInTheDocument()
    const search = screen.getByRole("searchbox", {
      name: "Search connected sources",
    })
    expect(search).toHaveValue("git")
    fireEvent.input(search, { target: { value: "github" } })
    expect(onQueryChange).toHaveBeenCalledWith("github")

    const option = screen.getByRole("option", {
      name: /backend.*ditto-assistant/i,
    })
    expect(option).toHaveAttribute("tabindex", "0")
    fireEvent.click(option)
    expect(onSelect).toHaveBeenCalledWith(repo)

    fireEvent.click(
      screen.getByRole("button", { name: "Close connected sources" })
    )
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("leaves Enter to the IME until mobile search composition ends", () => {
    const onSelect = vi.fn()
    render(() => (
      <RepoMentionPopover
        items={[app, repo]}
        isLoading={false}
        visible={true}
        selectedIndex={1}
        onSelect={onSelect}
        mode="sheet"
      />
    ))

    const search = screen.getByRole("searchbox", {
      name: "Search connected sources",
    })
    fireEvent.keyDown(search, { key: "Enter", isComposing: true })
    fireEvent.keyDown(search, { key: "Enter", keyCode: 229 })
    expect(onSelect).not.toHaveBeenCalled()

    fireEvent.keyDown(search, { key: "Enter" })
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith(repo)
  })

  it("bounds the mobile picker to the drawer space a keyboard leaves", async () => {
    // The picker is a shared top-drawer dialog, so the drawer's visual
    // viewport measurement keeps it clear of an on-screen keyboard.
    const viewport = Object.assign(new EventTarget(), {
      height: window.innerHeight - 320,
      offsetTop: 0,
    })
    vi.stubGlobal("visualViewport", viewport)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const header = document.createElement("header")
    header.className = "shell-header"
    header.getBoundingClientRect = () =>
      ({ left: 0, bottom: 56, width: 390 }) as DOMRect
    document.body.append(header)
    const stop = observeTopDrawerGeometry()
    try {
      render(() => (
        <RepoMentionPopover
          items={[repo]}
          isLoading={false}
          visible={true}
          selectedIndex={0}
          onSelect={vi.fn()}
          mode="sheet"
        />
      ))

      const sheet = screen.getByRole("dialog", {
        name: "Attach a file or connected source",
      })
      expect(sheet).toHaveClass("top-drawer-dialog")
      const drawer = sheet.closest<HTMLElement>("#v2-top-drawer-root")
      expect(drawer).not.toBeNull()
      // Header bottom 56 → drawer top 55, less a 16px gutter.
      expect(drawer!.style.getPropertyValue("--drawer-available-height")).toBe(
        `${window.innerHeight - 320 - 55 - 16}px`
      )

      viewport.height = window.innerHeight - 200
      viewport.dispatchEvent(new Event("resize"))
      await waitFor(() =>
        expect(
          drawer!.style.getPropertyValue("--drawer-available-height")
        ).toBe(`${window.innerHeight - 200 - 55 - 16}px`)
      )
    } finally {
      stop()
      header.remove()
      vi.unstubAllGlobals()
    }
  })

  it.each(["popover", "sheet"] as const)(
    "renders live AgentAvatar for agents with avatar data and falls back to the generic robot icon without it (%s)",
    (mode) => {
      const searchAgent: ChatAgent = {
        id: "agent-search",
        kind: "chat",
        name: "Search",
        mainThreadId: "agent-search",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: null,
        metadata: {
          avatar: { color: "violet", shape: "ears" },
        },
        connections: [],
      }
      const withAvatar: MentionOption = {
        key: "agent:agent-search",
        kind: "agent",
        label: "Search",
        detail: "Ditto agent",
        token: "@agent:search--agent-search",
        agent: searchAgent,
        contextMention: {
          type: "agent",
          id: "agent-search",
          token: "@agent:search--agent-search",
        },
      }
      const withoutAvatar: MentionOption = {
        key: "agent:agent-fallback",
        kind: "agent",
        label: "alpha research",
        detail: "Ditto agent",
        token: "@agent:alpha-research--agent-fallback",
        contextMention: {
          type: "agent",
          id: "agent-fallback",
          token: "@agent:alpha-research--agent-fallback",
        },
      }

      render(() => (
        <RepoMentionPopover
          items={[withAvatar, withoutAvatar]}
          isLoading={false}
          visible
          selectedIndex={0}
          onSelect={vi.fn()}
          mode={mode}
        />
      ))

      const searchOption = screen.getByRole("option", { name: /Search/ })
      const agentAvatar = searchOption.querySelector(".agent-avatar")
      const pixelAvatar = searchOption.querySelector(".pixel-avatar")
      expect(agentAvatar).not.toBeNull()
      expect(pixelAvatar).not.toBeNull()
      expect(pixelAvatar?.getAttribute("data-pixel-color")).toBe("violet")
      expect(pixelAvatar?.getAttribute("data-pixel-shape")).toBe("ears")
      expect(searchOption.querySelector("svg.lucide-bot")).toBeNull()

      const fallbackOption = screen.getByRole("option", {
        name: /alpha research/,
      })
      expect(fallbackOption.querySelector(".agent-avatar")).toBeNull()
      expect(fallbackOption.querySelector(".pixel-avatar")).toBeNull()
      expect(fallbackOption.querySelector("svg.lucide-bot")).not.toBeNull()
    }
  )

  it("waits for initial row layout before measuring the mention panel", async () => {
    let notify: (() => void) | undefined
    const observe = vi.fn()
    const disconnect = vi.fn()
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          notify = callback
        }
        observe = observe
        disconnect = disconnect
      }
    )
    const row = document.createElement("div")
    row.className = "composer-message-box-row relative"
    document.body.append(row)
    const measure = vi
      .spyOn(row, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(100, 600, 500, 40))
    try {
      const view = render(
        () => (
          <RepoMentionPopover
            items={[app]}
            visible
            isLoading={false}
            selectedIndex={0}
            onSelect={vi.fn()}
          />
        ),
        { container: row }
      )
      await waitFor(() => expect(observe).toHaveBeenCalledWith(row))
      expect(measure).not.toHaveBeenCalled()
      notify?.()
      await waitFor(() => expect(measure).toHaveBeenCalled())
      view.unmount()
      expect(disconnect).toHaveBeenCalled()
    } finally {
      row.remove()
      vi.unstubAllGlobals()
    }
  })

  it("positions the desktop popover above the composer without overlapping input text or Tab/Esc hint chips", async () => {
    vi.stubGlobal("innerWidth", 1280)
    vi.stubGlobal("innerHeight", 800)
    const composer = document.createElement("div")
    composer.className = "composer-form-body"
    const row = document.createElement("div")
    row.className = "composer-message-box-row relative"
    const editor = document.createElement("div")
    editor.setAttribute("data-testid", "chat-composer-textarea")
    const tabChip = document.createElement("kbd")
    tabChip.setAttribute("data-testid", "prompt-suggestion-key")
    tabChip.textContent = "Tab"
    const escChip = document.createElement("kbd")
    escChip.setAttribute("data-testid", "prompt-suggestion-dismiss-key")
    escChip.textContent = "Esc"
    row.append(editor, tabChip, escChip)
    composer.append(row)
    document.body.append(composer)

    composer.getBoundingClientRect = () => new DOMRect(120, 620, 640, 96)
    row.getBoundingClientRect = () => new DOMRect(164, 660, 520, 44)
    editor.getBoundingClientRect = () => new DOMRect(164, 660, 520, 44)
    tabChip.getBoundingClientRect = () => new DOMRect(300, 668, 34, 18)
    escChip.getBoundingClientRect = () => new DOMRect(340, 668, 32, 18)

    try {
      render(
        () => (
          <RepoMentionPopover
            items={[app, server, repo]}
            isLoading={false}
            visible
            selectedIndex={0}
            onSelect={vi.fn()}
          />
        ),
        { container: row }
      )

      const popover = row.querySelector<HTMLElement>(
        "[data-repo-mention-popover]"
      )!
      await waitFor(() => expect(popover.style.width).toBe("640px"))
      expect(popover).toHaveAttribute("data-popover-placement", "above")
      expect(popover.style.left).toBe("-44px")
      expect(popover.style.bottom).toBe("92px")
      expect(popover.style.maxHeight).toBe("320px")
    } finally {
      composer.remove()
      vi.unstubAllGlobals()
    }
  })

  it("flips the desktop popover below the composer when space above is too small", async () => {
    vi.stubGlobal("innerWidth", 1280)
    vi.stubGlobal("innerHeight", 800)
    const composer = document.createElement("div")
    composer.className = "composer-form-body"
    const row = document.createElement("div")
    row.className = "composer-message-box-row relative"
    const editor = document.createElement("div")
    editor.setAttribute("data-testid", "chat-composer-textarea")
    row.append(editor)
    composer.append(row)
    document.body.append(composer)

    composer.getBoundingClientRect = () => new DOMRect(120, 72, 640, 88)
    row.getBoundingClientRect = () => new DOMRect(132, 84, 616, 44)
    editor.getBoundingClientRect = () => new DOMRect(132, 84, 616, 44)

    try {
      render(
        () => (
          <RepoMentionPopover
            items={[app, repo]}
            isLoading={false}
            visible
            selectedIndex={0}
            onSelect={vi.fn()}
          />
        ),
        { container: row }
      )

      const popover = row.querySelector<HTMLElement>(
        "[data-repo-mention-popover]"
      )!
      await waitFor(() =>
        expect(popover).toHaveAttribute("data-popover-placement", "below")
      )
      expect(popover.style.top).toBe("84px")
      expect(popover.style.bottom).toBe("auto")
    } finally {
      composer.remove()
      vi.unstubAllGlobals()
    }
  })
})

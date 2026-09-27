import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type MentionOption,
  RepoMentionPopover,
} from "@/components/RepoMentionPopover"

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

  it("keeps the mobile sheet above a visual viewport keyboard", () => {
    const viewport = Object.assign(new EventTarget(), {
      height: window.innerHeight - 320,
      offsetTop: 0,
    })
    vi.stubGlobal("visualViewport", viewport)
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
      expect(sheet).toHaveStyle({ bottom: "320px" })
      expect(sheet).toHaveStyle({ maxHeight: `${window.innerHeight - 332}px` })

      viewport.height = window.innerHeight - 200
      viewport.offsetTop = 20
      viewport.dispatchEvent(new Event("resize"))
      expect(sheet).toHaveStyle({ bottom: "180px" })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

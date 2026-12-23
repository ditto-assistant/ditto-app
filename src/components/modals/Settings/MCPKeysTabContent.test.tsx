import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"
import MCPKeysTabContent from "./MCPKeysTabContent"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  showConfirmationDialog: vi.fn(),
  createKey: vi.fn(),
  copyTextToClipboard: vi.fn(),
  toastError: vi.fn(),
  providerData: [] as { providerId: string }[],
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    Check: Icon,
    ChevronDown: Icon,
    ClipboardCopy: Icon,
    ExternalLink: Icon,
    Key: Icon,
    Plus: Icon,
    Trash2: Icon,
    X: Icon,
  }
})

vi.mock("@/lib/brand-icons", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return {
    SiClaude: Icon,
    SiCodex: Icon,
    SiCursor: Icon,
    SiGemini: Icon,
    SiGrok: Icon,
    SiOpenai: Icon,
    SiOpencode: Icon,
  }
})

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
  ANALYTICS_DOMAIN: "test",
}))

vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: mocks.copyTextToClipboard,
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: mocks.toastError,
  },
}))

vi.mock("@/lib/mcpUrls", () => ({
  getCurrentMCPURL: () => "https://api.heyditto.ai/mcp",
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({ uid: "test-user", providerData: mocks.providerData }),
  }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({
    showConfirmationDialog: mocks.showConfirmationDialog,
  }),
}))

vi.mock("@/hooks/useMCPKeys", () => ({
  getMCPKeyDisplayName: (name?: string) => name?.trim() || "Unnamed key",
  useMCPKeysList: () => ({
    isLoading: false,
    data: { keys: [] },
  }),
  useCreateMCPKey: () => ({
    isPending: false,
    mutate: mocks.createKey,
  }),
  useRevokeMCPKey: () => ({
    mutate: vi.fn(),
  }),
}))

const renderTab = (props: { autoOpenCreate?: boolean } = {}) => {
  const queryClient = new QueryClient()
  return render(() => (
    <QueryClientProvider client={queryClient}>
      <MCPKeysTabContent autoOpenCreate={props.autoOpenCreate} />
    </QueryClientProvider>
  ))
}

describe("MCPKeysTabContent", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.providerData = []
    mocks.createKey.mockResolvedValue({ key: "ditto_mcp_test_key" })
    mocks.copyTextToClipboard.mockResolvedValue(true)
  })

  it("places the primary MCP Server URL hero above the provider setup instructions", () => {
    renderTab()

    const urlHero = screen.getByTestId("mcp-url-hero")
    const urlCode = screen.getByTestId("mcp-server-url")
    const copyButton = screen.getByTestId("mcp-copy-url-button")
    const setupRegion = screen.getByRole("region", {
      name: "Setup Instructions",
    })
    const claudeButton = screen.getByRole("button", { name: "Claude" })

    expect(urlHero).toBeInTheDocument()
    expect(urlCode.tagName).toBe("CODE")
    expect(urlCode).toHaveTextContent("https://api.heyditto.ai/mcp")
    expect(copyButton).toHaveTextContent("Copy URL")

    // The MCP URL hero must precede Setup Instructions and every provider tab.
    expect(
      urlHero.compareDocumentPosition(setupRegion) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      urlHero.compareDocumentPosition(claudeButton) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it("copies the MCP URL from the hero button and shows copied feedback", async () => {
    renderTab()

    const copyButton = screen.getByTestId("mcp-copy-url-button")
    fireEvent.click(copyButton)

    await waitFor(() => {
      expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
        "https://api.heyditto.ai/mcp"
      )
      expect(copyButton).toHaveAttribute("data-copied", "true")
      expect(copyButton).toHaveTextContent("Copied")
    })
    expect(mocks.track).toHaveBeenCalledWith("mcp_keys", {
      action: "copy",
      context: "mcp_url",
    })
  })

  it("reports a clipboard error when copying the MCP URL fails", async () => {
    mocks.copyTextToClipboard.mockResolvedValue(false)
    renderTab()

    const copyButton = screen.getByTestId("mcp-copy-url-button")
    fireEvent.click(copyButton)

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Failed to copy to clipboard"
      )
    })
    expect(copyButton).toHaveAttribute("data-copied", "false")
  })

  it("renders setup instructions expanded by default on the Claude / Web surface", () => {
    renderTab()

    // Setup instructions are visible without being toggled open.
    expect(screen.getByText("Setup Instructions")).toBeInTheDocument()

    // The Claude provider is selected by default, defaulting to its first
    // surface (Web) in the surface tab strip.
    const webTab = screen.getByRole("button", { name: "Web" })
    expect(webTab).toHaveAttribute("aria-pressed", "true")

    // The MCP URL is surfaced prominently in the hero above the providers,
    // without a redundant copy box inside Claude Web.
    const urlValues = screen
      .getAllByText("https://api.heyditto.ai/mcp")
      .filter((el) => el.tagName === "CODE")
    expect(urlValues).toHaveLength(1)
  })

  it("switches Claude surfaces via the segmented control", () => {
    renderTab()

    // The Claude provider exposes a Claude Code surface via the segmented
    // control. Selecting it reveals the `claude mcp add` command.
    fireEvent.click(screen.getByRole("button", { name: "Claude Code" }))
    flush()

    const claudeCodeBlocks = Array.from(
      document.querySelectorAll("pre code")
    ).filter((el) =>
      (el.textContent ?? "").includes("claude mcp add --transport http ditto")
    )
    expect(claudeCodeBlocks.length).toBeGreaterThan(0)
  })

  it("collapses the API Keys card by default", () => {
    renderTab()

    expect(screen.getByText("Manage API Keys")).toBeInTheDocument()
    // Collapsed: "No API keys yet" empty state should not be rendered.
    expect(screen.queryByText(/No API keys yet/)).not.toBeInTheDocument()
  })

  it("uses flat settings groups and a semantic API key disclosure", () => {
    const { container } = renderTab()

    expect(
      screen.getByRole("region", { name: "Setup Instructions" })
    ).toBeInTheDocument()
    const disclosure = screen.getByRole("button", {
      name: "Toggle API key management",
    })
    expect(disclosure).toHaveAttribute("aria-expanded", "false")
    expect(disclosure).toHaveAttribute("aria-controls")
    expect(container.querySelector('[data-slot="card"]')).toBeNull()

    fireEvent.click(disclosure)
    flush()

    expect(disclosure).toHaveAttribute("aria-expanded", "true")
    expect(
      document.getElementById(disclosure.getAttribute("aria-controls")!)
    ).toBeInTheDocument()
  })

  it("expands API key management from its disclosure control", () => {
    renderTab()

    fireEvent.click(
      screen.getByRole("button", { name: "Toggle API key management" })
    )
    flush()

    expect(screen.getByText(/No API keys yet/)).toBeInTheDocument()
  })

  it("auto-expands the API Keys card when autoOpenCreate is true", () => {
    renderTab({ autoOpenCreate: true })

    // Create form should be open with its input visible.
    expect(screen.getByLabelText("API key name")).toBeInTheDocument()
  })

  it("renders the OAuth-first Codex CLI command and no shell export", () => {
    renderTab()

    // Switch to the Codex provider — its first surface (CLI) is the default.
    fireEvent.click(screen.getByRole("button", { name: "Codex" }))
    flush()

    const codeBlocks = document.querySelectorAll("pre code")
    const cliBlocks = Array.from(codeBlocks).filter((el) =>
      (el.textContent ?? "").startsWith("codex mcp add ditto")
    )
    expect(cliBlocks.length).toBeGreaterThan(0)
    const primaryCommand = cliBlocks[0].textContent ?? ""

    expect(primaryCommand).toContain("codex mcp add ditto --url")
    expect(primaryCommand).not.toContain("codex mcp login ditto")
    expect(primaryCommand).not.toContain("codex mcp list")
    expect(primaryCommand).not.toContain("export")
    expect(primaryCommand).not.toContain("--bearer-token-env-var")
  })

  it("renders the Codex advanced token command with zsh/bash env var setup", () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: "Codex" }))
    flush()
    fireEvent.click(screen.getByText("Advanced: bearer-token fallback"))
    flush()

    const advancedBlock = Array.from(
      document.querySelectorAll("pre code")
    ).find((el) => (el.textContent ?? "").includes("DITTO_MCP_API_KEY"))
    expect(advancedBlock).toBeTruthy()
    const advancedCommand = advancedBlock?.textContent ?? ""

    expect(advancedCommand).toContain(".zshrc")
    expect(advancedCommand).toContain(".bashrc")
    expect(advancedCommand).toContain("export DITTO_MCP_API_KEY")
    expect(advancedCommand).toContain("codex mcp add ditto --url")
    expect(advancedCommand).toContain(
      "--bearer-token-env-var DITTO_MCP_API_KEY"
    )
    expect(advancedCommand).toContain("codex mcp list")
    expect(advancedCommand).toContain("YOUR_API_KEY")
    expect(advancedCommand).not.toContain("bearer_token")
    expect(advancedCommand).not.toContain("python3 -c")
  })

  it("shows the Authorization header in the Codex App primary view (no OAuth)", () => {
    renderTab()

    // Open the Codex provider, then its App surface via the segmented control.
    fireEvent.click(screen.getByRole("button", { name: "Codex" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "App" }))
    flush()

    // Codex App does not support OAuth — the bearer header is the primary flow,
    // rendered in the fields grid (outside the <details> advanced disclosure).
    const fieldsContainers = Array.from(
      document.querySelectorAll(".grid")
    ).filter((el) => (el.textContent ?? "").includes("Header key"))
    expect(fieldsContainers.length).toBeGreaterThan(0)

    // Ensure the Authorization label is NOT only inside the closed <details>.
    const details = document.querySelector("details")
    const detailsContainsKey = (details?.textContent ?? "").includes(
      "Header key"
    )
    expect(detailsContainsKey).toBe(false)
  })

  it("creates an API key inline with the provider's suggested name", async () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: "Codex" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "App" }))
    flush()

    // CTA shows the suggested name (codex-app for the Codex App pane).
    const suggestedNameMatches = screen.getAllByText(/codex-app/)
    expect(suggestedNameMatches.length).toBeGreaterThan(0)

    // The visible "Create API key" button on the primary view triggers the
    // mutation with the integration's suggested name.
    const createBtns = screen.getAllByRole("button", {
      name: /Create API key/i,
    })
    fireEvent.click(createBtns[0])
    flush()

    expect(mocks.createKey).toHaveBeenCalledWith("codex-app")
  })

  it("shows the new key confirmation inside the Manage API Keys card on manual create (#1509)", async () => {
    renderTab({ autoOpenCreate: true })

    // Submit the manual create form (input is auto-focused/open).
    const input = screen.getByLabelText("API key name")
    fireEvent.input(input, { target: { value: "my-key" } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /^Create$/ }))
    flush()

    // Confirmation banner renders with the freshly created key.
    const banner = await screen.findByText("New API Key Created")
    expect(banner).toBeInTheDocument()
    expect(screen.getByText("ditto_mcp_test_key")).toBeInTheDocument()

    // It lives in the Manage API Keys card — the container the user acted in —
    // not the Setup Instructions card.
    let node: HTMLElement | null = banner.parentElement
    while (node && !node.textContent?.includes("Manage API Keys")) {
      node = node.parentElement
    }
    expect(node).not.toBeNull()
    expect(node?.textContent).not.toContain("Setup Instructions")
  })

  it("places provider tabs in OAuth-first order", () => {
    renderTab()

    const providerLabels = [
      "Claude",
      "ChatGPT",
      "Codex",
      "Grok",
      "OpenCode",
      "Cursor",
      "Antigravity",
    ]
    const providerButtons = Array.from(
      document.querySelectorAll("button")
    ).filter((btn) => providerLabels.includes(btn.textContent?.trim() ?? ""))

    const labels = providerButtons.map((btn) => btn.textContent?.trim() ?? "")
    expect(labels).toEqual(providerLabels)
  })

  it("shows a two-prong surface selector for Claude (Web, Desktop, Claude Code)", () => {
    renderTab()

    // Claude is selected by default and is multi-surface, so its segmented
    // control is visible with surfaces in the configured order.
    const group = screen.getByRole("group", { name: /Claude surface/i })
    const surfaceLabels = Array.from(group.querySelectorAll("button")).map(
      (btn) => btn.textContent?.trim() ?? ""
    )
    expect(surfaceLabels).toEqual(["Web", "Desktop", "Claude Code"])
  })

  it("shows a two-prong surface selector for Codex (CLI, App)", () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: "Codex" }))
    flush()

    const group = screen.getByRole("group", { name: /Codex surface/i })
    const surfaceLabels = Array.from(group.querySelectorAll("button")).map(
      (btn) => btn.textContent?.trim() ?? ""
    )
    expect(surfaceLabels).toEqual(["CLI", "App"])
  })

  it("shows a two-prong surface selector for Grok (Cloud, CLI)", () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: "Grok" }))
    flush()

    const group = screen.getByRole("group", { name: /Grok surface/i })
    const surfaceLabels = Array.from(group.querySelectorAll("button")).map(
      (btn) => btn.textContent?.trim() ?? ""
    )
    expect(surfaceLabels).toEqual(["Cloud", "CLI"])
  })

  it("links the Grok Cloud surface to grok.com/connectors", () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: "Grok" }))
    flush()

    const openLink = screen.getByRole("link", { name: /Open Grok connectors/i })
    expect(openLink).toHaveAttribute("href", "https://grok.com/connectors")

    expect(screen.getByText("Custom")).toBeInTheDocument()
    expect(
      screen.getByText(/same page Grok CLI opens from \/mcps/i)
    ).toBeInTheDocument()
  })

  it("renames the Grok Cloud CTA when the user signed in with X", () => {
    mocks.providerData = [{ providerId: "twitter.com" }]
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: "Grok" }))
    flush()

    const manageLink = screen.getByRole("link", {
      name: /Manage Grok connectors/i,
    })
    expect(manageLink).toHaveAttribute("href", "https://grok.com/connectors")
    expect(screen.getByText(/signed in with X/i)).toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: /Open Grok connectors/i })
    ).not.toBeInTheDocument()
  })

  it("renders the OAuth-first Grok CLI command", () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: "Grok" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "CLI" }))
    flush()

    const cliBlocks = Array.from(document.querySelectorAll("pre code")).filter(
      (el) =>
        (el.textContent ?? "").includes("grok mcp add --transport http ditto")
    )
    expect(cliBlocks.length).toBeGreaterThan(0)
    const primaryCommand = cliBlocks[0].textContent ?? ""

    expect(primaryCommand).toContain(
      "grok mcp add --transport http ditto https://api.heyditto.ai/mcp"
    )
    expect(primaryCommand).not.toContain("--header")
    expect(primaryCommand).not.toContain("YOUR_API_KEY")
  })

  it("renders the Grok CLI advanced token command with a bearer header", () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: "Grok" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: "CLI" }))
    flush()
    fireEvent.click(screen.getByText("Advanced: bearer-token fallback"))
    flush()

    const advancedBlock = Array.from(
      document.querySelectorAll("pre code")
    ).find((el) => (el.textContent ?? "").includes("Authorization: Bearer"))
    expect(advancedBlock).toBeTruthy()
    const advancedCommand = advancedBlock?.textContent ?? ""

    expect(advancedCommand).toContain("grok mcp add --transport http ditto")
    expect(advancedCommand).toContain(
      '--header "Authorization: Bearer YOUR_API_KEY"'
    )
  })

  // DITTO-2652: ChatGPT was missing from this page although it connects.
  it("walks through adding Ditto to ChatGPT as a custom MCP server", () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: "ChatGPT" }))
    flush()

    // One surface, so the detail shows directly with ChatGPT's own steps.
    expect(
      screen.queryByRole("group", { name: /ChatGPT surface/i })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(/Open ChatGPT Plugins on the web, select \+/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/paste the Ditto MCP URL above as the Server URL/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Availability depends on your ChatGPT plan/)
    ).toBeInTheDocument()
    const urlValues = screen
      .getAllByText("https://api.heyditto.ai/mcp")
      .filter((el) => el.tagName === "CODE")
    expect(urlValues.length).toBeGreaterThan(0)

    expect(
      screen.getByRole("link", { name: /Open ChatGPT Plugins/i })
    ).toHaveAttribute("href", "https://chatgpt.com/plugins")
    expect(screen.getByRole("link", { name: /Docs/i })).toHaveAttribute(
      "href",
      "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt"
    )

    // OAuth only: no key to create, no token snippet.
    expect(screen.queryByText("Need an API key?")).not.toBeInTheDocument()
    expect(document.querySelector("pre code")).toBeNull()
  })

  it("renders no surface selector for single-surface providers", () => {
    renderTab()

    fireEvent.click(screen.getByRole("button", { name: "OpenCode" }))
    flush()

    // Single-surface providers go straight to the detail view.
    expect(
      screen.queryByRole("group", { name: /OpenCode surface/i })
    ).not.toBeInTheDocument()
    expect(screen.getAllByText("OpenCode CLI").length).toBeGreaterThan(0)
  })
})

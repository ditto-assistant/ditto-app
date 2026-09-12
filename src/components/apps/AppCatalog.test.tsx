/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposioApp } from "@/api/composio"
import AppCatalog from "./AppCatalog"

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  disconnect: vi.fn(),
  updateAlias: vi.fn(),
  confirm: vi.fn(),
  refetch: vi.fn(),
  fetchNextPage: vi.fn(),
  options: undefined as undefined | (() => Record<string, unknown>),
  additionalApps: [] as ComposioApp[],
}))

const apps = [
  {
    slug: "notebook_lm",
    name: "NotebookLM",
    description: "Search notebooks.",
    categories: ["Productivity"],
    toolCount: 11,
    triggerCount: 0,
    authSchemes: ["OAUTH2"],
    noAuth: false,
    iconUrl: "https://assets.example.com/notebook-lm.png",
    source: "composio" as const,
    connections: [],
    connectionStatus: "setup_required" as const,
    maxConnections: 10,
  },
  {
    slug: "calculator",
    name: "Calculator",
    description: "Evaluate mathematical expressions without an account.",
    categories: ["Utilities"],
    toolCount: 4,
    triggerCount: 0,
    authSchemes: [],
    noAuth: true,
    iconUrl: "https://assets.example.com/calculator.png",
    source: "composio" as const,
    connections: [],
    connectionStatus: "available" as const,
    maxConnections: 10,
  },
  {
    slug: "notion",
    name: "Notion",
    description: "Search and update pages.",
    categories: ["Productivity"],
    toolCount: 53,
    triggerCount: 0,
    authSchemes: ["OAUTH2"],
    noAuth: false,
    iconUrl: "https://assets.example.com/notion.png",
    source: "composio" as const,
    connections: [],
    connectionStatus: "available" as const,
    maxConnections: 10,
  },
  {
    slug: "gmail",
    name: "Gmail",
    description: "Read and send email.",
    categories: ["Communication"],
    toolCount: 42,
    triggerCount: 3,
    authSchemes: ["OAUTH2"],
    noAuth: false,
    iconUrl: "https://assets.example.com/gmail.png",
    source: "composio" as const,
    connections: [
      {
        id: "ca-1",
        status: "ACTIVE" as const,
        alias: "omniaura.ai",
        label: "Work",
        identity: { email: "peyton@omniaura.ai", name: "Peyton Spencer" },
      },
    ],
    connectionStatus: "connected" as const,
    maxConnections: 10,
  },
]

vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: (options: () => Record<string, unknown>) => {
    mocks.options = options
    return {
      data: {
        pages: [
          {
            apps: [...apps, ...mocks.additionalApps],
            total: 1432,
            categories: ["Communication", "Productivity"],
          },
        ],
      },
      isPending: false,
      isSuccess: true,
      isPlaceholderData: false,
      isError: false,
      error: null,
      hasNextPage: true,
      isFetchingNextPage: false,
      refetch: mocks.refetch,
      fetchNextPage: mocks.fetchNextPage,
    }
  },
  useConnectComposioApp: () => ({
    isPending: false,
    variables: undefined,
    mutate: mocks.connect,
  }),
  useDisconnectComposioApp: () => ({
    isPending: false,
    variables: undefined,
    mutate: mocks.disconnect,
  }),
  useUpdateComposioConnectionAlias: () => ({
    isPending: false,
    variables: undefined,
    mutate: mocks.updateAlias,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "app-catalog-user" }) }),
}))

vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: mocks.confirm }),
}))

describe("AppCatalog", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/settings/apps")
    localStorage.clear()
    mocks.connect.mockReset()
    mocks.disconnect.mockReset()
    mocks.updateAlias.mockReset()
    mocks.confirm.mockReset()
    mocks.refetch.mockReset()
    mocks.fetchNextPage.mockReset()
    mocks.options = undefined
    mocks.additionalApps = []
  })

  afterEach(cleanup)

  it("keeps a pending connection manageable after its popup is lost", () => {
    mocks.additionalApps = [
      {
        ...apps[2],
        slug: "typefully",
        name: "Typefully",
        connectionStatus: "connecting",
        connections: [
          { id: "pending-account", status: "INITIATED", alias: "Demo" },
        ],
      },
    ]
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    render(() => <AppCatalog />)

    expect(mocks.options?.().pollConnections).toBe(false)
    const row = screen.getByText("Typefully").closest("article")!
    const manage = within(row).getByRole("button", { name: "Manage" })
    expect(manage).toBeEnabled()
    fireEvent.click(manage)
    const dialog = screen.getByRole("dialog", {
      name: "Manage Typefully accounts",
    })
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Connect another account" })
    )
    expect(mocks.connect).toHaveBeenCalledWith(
      { slug: "typefully" },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    )
    expect(mocks.disconnect).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it("defaults to a dense list and persists the optional card view", () => {
    render(() => <AppCatalog />)

    expect(screen.getByRole("radio", { name: "List view" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    fireEvent.click(screen.getByRole("radio", { name: "Card view" }))
    expect(localStorage.getItem("apps:catalog-view")).toBe("cards")
  })

  it("keeps featured, search, sort, status, and category server-driven", async () => {
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: "Featured" }))
    fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "calendar" },
    })
    const sortTrigger = screen.getByRole("button", { name: "Sort apps" })
    fireEvent.pointerDown(sortTrigger, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(sortTrigger, { button: 0, pointerType: "mouse" })
    fireEvent.click(sortTrigger)
    const recentOption = await screen.findByRole("menuitemradio", {
      name: "Recently updated",
    })
    fireEvent.pointerDown(recentOption, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(recentOption, { button: 0, pointerType: "mouse" })
    fireEvent.click(recentOption)
    await waitFor(() =>
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    )
    const statusTrigger = screen.getByRole("button", {
      name: "Connection status",
    })
    fireEvent.pointerDown(statusTrigger, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(statusTrigger, { button: 0, pointerType: "mouse" })
    fireEvent.click(statusTrigger)
    const connectedOption = await screen.findByRole("menuitemradio", {
      name: "Connected",
    })
    fireEvent.pointerDown(connectedOption, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(connectedOption, { button: 0, pointerType: "mouse" })
    fireEvent.click(connectedOption)
    const categoryTrigger = await screen.findByRole("button", {
      name: "App category",
    })
    fireEvent.pointerDown(categoryTrigger, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(categoryTrigger, { button: 0, pointerType: "mouse" })
    fireEvent.click(categoryTrigger)
    const productivityOption = await screen.findByRole("menuitemradio", {
      name: "Productivity",
    })
    expect(productivityOption.querySelector("svg")).not.toBeNull()
    fireEvent.pointerDown(productivityOption, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.pointerUp(productivityOption, {
      button: 0,
      pointerType: "mouse",
    })
    fireEvent.click(productivityOption)

    await waitFor(() =>
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    )

    await waitFor(() =>
      expect(mocks.options?.()).toMatchObject({
        query: "calendar",
        status: "connected",
        category: "Productivity",
        featured: true,
        sort: "recently_updated",
        limit: 50,
      })
    )

    expect(screen.getByRole("button", { name: "Featured" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )

    expect(
      screen.queryByRole("combobox", { name: "App category" })
    ).not.toBeInTheDocument()
  })

  it("opens the hosted connect flow and confirms disconnects", async () => {
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockImplementation(
      (
        _variables,
        callbacks: { onSuccess: (value: { redirectUrl: string }) => void }
      ) => {
        expect(open).toHaveBeenCalledWith(
          "",
          expect.stringMatching(/^ditto-composio-connect-.*-notion$/),
          "popup,width=560,height=760"
        )
        callbacks.onSuccess({
          redirectUrl: "https://connect.composio.dev/session",
        })
      }
    )
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /Connect$/ }))
    await waitFor(() =>
      expect(popup.location.href).toBe("https://connect.composio.dev/session")
    )
    expect(popup.opener).toBeNull()
    expect(mocks.options?.().pollConnections).toBe(true)
    popup.closed = true
    await waitFor(() => expect(mocks.options?.().pollConnections).toBe(false))
    expect(mocks.refetch).toHaveBeenCalled()
    expect(mocks.disconnect).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    expect(
      screen.getByRole("heading", { name: "Manage Gmail accounts" })
    ).toBeInTheDocument()
    expect(screen.getByText("Work")).toBeInTheDocument()
    expect(screen.getByText("p•••••@omniaura.ai")).toBeInTheDocument()
    expect(screen.queryByText("peyton@omniaura.ai")).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Reveal account email" })
    )
    expect(screen.getByText("peyton@omniaura.ai")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Disconnect/ }))
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Disconnect Work from Gmail?",
        variant: "destructive",
      })
    )
    open.mockRestore()
  })

  it("starts a second hosted connection with one click and no label gate", () => {
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    expect(
      screen.queryByPlaceholderText("Account label, e.g. Work")
    ).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole("button", { name: "Connect another account" })
    )

    expect(mocks.connect).toHaveBeenCalledWith(
      { slug: "gmail" },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    )
    open.mockRestore()
  })

  it("offers legacy Google cleanup after a Google app connects", () => {
    const onComposioGoogleConnected = vi.fn()
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockImplementation(
      (
        _variables,
        callbacks: {
          onSuccess: (result: {
            redirectUrl: string
            connectedAccountId: string
          }) => void
        }
      ) =>
        callbacks.onSuccess({
          redirectUrl: "https://connect.composio.dev/session",
          connectedAccountId: "ca-new",
        })
    )

    render(() => (
      <AppCatalog onComposioGoogleConnected={onComposioGoogleConnected} />
    ))
    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    fireEvent.click(
      screen.getByRole("button", { name: "Connect another account" })
    )
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "apps:composio-connection-complete",
      })
    )

    expect(onComposioGoogleConnected).toHaveBeenCalledOnce()
    open.mockRestore()
  })

  it("closes the hosted callback window and notifies the opener", () => {
    window.history.replaceState(
      {},
      "",
      "/settings/apps?composio_connection=complete"
    )
    const close = vi.spyOn(window, "close").mockImplementation(() => undefined)

    render(() => <AppCatalog />)

    expect(close).toHaveBeenCalledOnce()
    expect(
      localStorage.getItem("apps:composio-connection-complete")
    ).not.toBeNull()
    expect(window.location.search).toBe("")
    expect(mocks.refetch).toHaveBeenCalledOnce()
    close.mockRestore()
  })

  it("does not start a mutation when the popup is blocked", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }))

    expect(mocks.connect).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it("closes the reserved popup when the connection request fails", () => {
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockImplementation(
      (_variables, callbacks: { onError: () => void }) => callbacks.onError()
    )
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }))

    expect(popup.close).toHaveBeenCalledOnce()
    open.mockRestore()
  })

  it("preserves a connection when its popup closes without a completion event", async () => {
    vi.useFakeTimers()
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockImplementation(
      (
        _variables,
        callbacks: {
          onSuccess: (value: {
            redirectUrl: string
            connectedAccountId: string
          }) => void
        }
      ) =>
        callbacks.onSuccess({
          redirectUrl: "https://connect.composio.dev/session",
          connectedAccountId: "ca-pending",
        })
    )
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }))
    popup.closed = true
    await vi.advanceTimersByTimeAsync(1_000)

    expect(mocks.disconnect).not.toHaveBeenCalled()
    expect(mocks.refetch).toHaveBeenCalledOnce()
    open.mockRestore()
    vi.useRealTimers()
  })

  it("preserves a connection completed before its popup closes", async () => {
    vi.useFakeTimers()
    const popup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      location: { href: "about:blank" },
    }
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(popup as unknown as Window)
    mocks.connect.mockImplementation(
      (
        _variables,
        callbacks: {
          onSuccess: (value: {
            redirectUrl: string
            connectedAccountId: string
          }) => void
        }
      ) =>
        callbacks.onSuccess({
          redirectUrl: "https://connect.composio.dev/session",
          connectedAccountId: "ca-active",
        })
    )
    render(() => <AppCatalog />)

    fireEvent.click(screen.getByRole("button", { name: /^Connect$/ }))
    window.dispatchEvent(
      new StorageEvent("storage", { key: "apps:composio-connection-complete" })
    )
    popup.closed = true
    await vi.advanceTimersByTimeAsync(1_000)

    expect(mocks.disconnect).not.toHaveBeenCalled()
    expect(mocks.refetch).toHaveBeenCalledOnce()
    open.mockRestore()
    vi.useRealTimers()
  })

  it("shows no-auth toolkits as ready without an action", () => {
    render(() => <AppCatalog />)

    expect(screen.queryByText("Ready · no setup")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Enable Calculator/i })
    ).not.toBeInTheDocument()
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it("never shows apps that require Ditto-side provider setup", () => {
    render(() => <AppCatalog />)

    expect(screen.queryByText("NotebookLM")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Connect NotebookLM/i })
    ).not.toBeInTheDocument()
  })

  it("pins native integrations into the catalog without a separate vendor section", () => {
    render(() => (
      <AppCatalog
        nativeApps={[
          {
            slug: "whatsapp",
            name: "WhatsApp",
            description:
              "Connect your personal WhatsApp chats to Ditto memory.",
            categories: ["communication"],
            logoKey: "whatsapp",
            connected: false,
            onManage: vi.fn(),
          },
        ]}
      />
    ))

    const rows = screen.getAllByRole("article")
    expect(within(rows[0]).getByText("WhatsApp")).toBeInTheDocument()
    expect(screen.queryByText("Built by Ditto")).not.toBeInTheDocument()
    expect(screen.getByText("1433 apps")).toBeInTheDocument()
  })

  it("loads the next server page on demand", () => {
    render(() => <AppCatalog />)
    fireEvent.click(screen.getByRole("button", { name: "Load more" }))
    expect(mocks.fetchNextPage).toHaveBeenCalledOnce()
  })
})

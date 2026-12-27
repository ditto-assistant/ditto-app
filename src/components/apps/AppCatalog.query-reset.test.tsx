import { TestRouter } from "@/test/renderWithRouter"
import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render as renderSolid,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AppCatalog from "./AppCatalog"

import type { JSX } from "@solidjs/web"

function render(view: () => JSX.Element) {
  return renderSolid(() => (
    <TestRouter routes={[{ path: "*", component: view }]} />
  ))
}
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => false }))
vi.mock("@/hooks/useNativeApps", () => ({
  useNativeApps: () => ({ data: { apps: [] }, isSuccess: true }),
  useConnectNativeApp: () => ({
    connect: vi.fn(),
    busyApp: () => "",
    checkApp: () => "",
    isChecking: () => false,
    isConnecting: () => false,
  }),
  useRefreshNativeApps: () => vi.fn(),
  completeNativeAppCallback: vi.fn(),
}))

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

const state = vi.hoisted(() => ({
  pending: undefined as Deferred<unknown> | undefined,
  initialNextPage: false,
  pages: undefined as Record<string, unknown> | undefined,
  attentionApps: undefined as Record<string, unknown>[] | undefined,
  failSearches: false,
  requests: [] as {
    sort?: string
    cursor?: string
    status?: string
    query?: string
  }[],
}))
const [authUid, setAuthUid] = createSignal<string | undefined>("catalog-user")
const googleDrive = {
  slug: "googledrive",
  name: "Google Drive",
  description: "Search and manage Drive files.",
  categories: ["Productivity"],
  toolCount: 35,
  triggerCount: 0,
  authSchemes: ["OAUTH2"],
  noAuth: false,
  iconUrl: "https://assets.example.com/google-drive.png",
  source: "composio" as const,
  connections: [
    {
      id: "drive-account",
      status: "ACTIVE" as const,
      alias: "peyton@example.com",
      label: "Work",
      identity: { email: "peyton@example.com", name: "Peyton" },
    },
  ],
  connectionStatus: "connected" as const,
  maxConnections: 10,
}
const response = {
  apps: [googleDrive],
  total: 1,
  categories: ["Productivity"],
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      const uid = authUid()
      return uid ? { uid } : null
    },
  }),
}))
vi.mock("@/api/composio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/composio")>()
  return {
    ...actual,
    listComposioApps: (
      _uid: string,
      params: {
        sort?: string
        cursor?: string
        status?: string
        query?: string
      }
    ) => {
      state.requests.push(params)
      if (state.failSearches && params.query)
        return Promise.resolve({ err: new Error("Failed to fetch") })
      if (params.status === "needs_attention" && state.attentionApps) {
        return Promise.resolve({
          ok: {
            apps: state.attentionApps,
            total: state.attentionApps.length,
            categories: ["Productivity"],
          },
        })
      }
      return (
        state.pending?.promise ??
        Promise.resolve(
          state.pages
            ? params.status
              ? { apps: [], total: 0, categories: [] }
              : state.pages[params.cursor ?? ""]
            : {
                ...response,
                ...(state.initialNextPage ? { nextCursor: "more" } : {}),
              }
        )
      ).then((ok) => ({
        ok,
      }))
    },
  }
})
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))

// V2's useComposioApps appends a joined `slugs` segment for mention-scoped
// lookups; an unscoped catalog query leaves it empty.
const key = [
  "composio-apps",
  "catalog-user",
  "",
  "",
  "",
  false,
  "popular",
  50,
  "",
] as const

async function waitForQuery(
  client: QueryClient,
  status: string,
  fetchStatus: string
) {
  await waitFor(() =>
    expect(client.getQueryState(key)).toMatchObject({ status, fetchStatus })
  )
}

beforeEach(() => {
  setAuthUid("catalog-user")
  state.pending = undefined
  state.initialNextPage = false
  state.pages = undefined
  state.attentionApps = undefined
  state.failSearches = false
  state.requests = []
  localStorage.clear()
})
afterEach(() => cleanup())

describe("AppCatalog query resets", () => {
  it("keeps the provider popularity order when loading another directory page", async () => {
    const app = (name: string) => ({
      ...googleDrive,
      name,
      slug: name.toLowerCase(),
      connections: [],
      connectionStatus: "available" as const,
    })
    state.pages = {
      "": {
        apps: [app("Zoom"), app("Airtable")],
        nextCursor: "page-two",
        total: 3,
        categories: ["Productivity"],
      },
      "page-two": {
        apps: [app("Notion")],
        total: 3,
        categories: ["Productivity"],
      },
    }
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const callbacks = new Set<IntersectionObserverCallback>()
    class StubObserver {
      constructor(private readonly cb: IntersectionObserverCallback) {
        callbacks.add(cb)
      }
      observe() {}
      unobserve() {}
      disconnect() {
        callbacks.delete(this.cb)
      }
      takeRecords(): IntersectionObserverEntry[] {
        return []
      }
    }
    vi.stubGlobal("IntersectionObserver", StubObserver)
    try {
      const { container } = render(() => (
        <QueryClientProvider client={client}>
          <div
            data-testid="directory-scroller"
            style={{ "overflow-y": "auto", height: "400px" }}
          >
            <AppCatalog
              connectionDirectory
              nativeApps={[
                {
                  slug: "telegram",
                  name: "Telegram",
                  description: "Personal chats",
                  categories: ["Communication"],
                  connected: true,
                  onManage: vi.fn(),
                },
              ]}
            />
          </div>
        </QueryClientProvider>
      ))
      await screen.findByRole("button", { name: "Connect Zoom" })
      const names = () =>
        [...container.querySelectorAll(".settings-row-title")].map(
          (node) => node.textContent
        )
      expect(names()).toEqual(["Zoom", "Airtable", "Telegram"])
      expect(state.requests.find((request) => !request.status)).toMatchObject({
        sort: "popular",
      })
      const scroller = screen.getByTestId("directory-scroller")
      Object.defineProperty(scroller, "scrollHeight", {
        value: 2000,
        configurable: true,
      })
      Object.defineProperty(scroller, "clientHeight", {
        value: 400,
        configurable: true,
      })
      fireEvent.scroll(scroller)
      await waitFor(() => expect(callbacks.size).toBe(1))
      for (const cb of [...callbacks]) {
        cb(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          undefined as unknown as IntersectionObserver
        )
      }
      await screen.findByRole("button", { name: "Connect Notion" })
      expect(names()).toEqual(["Zoom", "Airtable", "Notion", "Telegram"])
      expect(state.requests).toContainEqual(
        expect.objectContaining({ sort: "popular", cursor: "page-two" })
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("retains the filtered row and account-label editor through reset and refetch", async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppCatalog />
      </QueryClientProvider>
    ))

    const search = await screen.findByRole("searchbox")
    fireEvent.input(search, { target: { value: "Google" } })
    flush()
    await waitFor(() =>
      expect(screen.getByText("Google Drive")).toBeInTheDocument()
    )
    const appRow = screen.getByText("Google Drive").closest("article")!
    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    flush()
    const dialog = await screen.findByRole("dialog", {
      name: "Manage Google Drive accounts",
    })
    fireEvent.click(screen.getByRole("button", { name: "Edit label" }))
    flush()
    const alias = screen.getByRole("textbox", {
      name: "Label for Google Drive account",
    })
    fireEvent.input(alias, { target: { value: "QA unsaved label" } })
    flush()
    alias.focus()

    for (const mode of ["reset", "refetch"] as const) {
      const pending = deferred<unknown>()
      state.pending = pending
      const request =
        mode === "reset"
          ? client.resetQueries({ queryKey: key, exact: true })
          : client.refetchQueries({ queryKey: key, exact: true })
      await waitFor(() =>
        expect(client.getQueryState(key)?.fetchStatus).toBe("fetching")
      )

      expect(screen.getByText("Google Drive").closest("article")).toBe(appRow)
      expect(
        screen.getByRole("dialog", { name: "Manage Google Drive accounts" })
      ).toBe(dialog)
      expect(
        screen.getByRole("textbox", { name: "Label for Google Drive account" })
      ).toBe(alias)
      expect(alias).toHaveValue("QA unsaved label")
      expect(document.activeElement).toBe(alias)
      expect(screen.queryByText("Loading app catalog…")).toBeNull()

      const refreshed = structuredClone(response)
      if (mode === "refetch") {
        refreshed.apps[0].description = "Updated Drive catalog description."
      }
      pending.resolve(refreshed)
      await request
      await waitForQuery(client, "success", "idle")
      if (mode === "refetch") {
        await screen.findByText("Updated Drive catalog description.")
      }
      expect(screen.getByText("Google Drive").closest("article")).toBe(appRow)
      expect(
        screen.getByRole("textbox", { name: "Label for Google Drive account" })
      ).toBe(alias)
      expect(screen.getByText("Google Drive").closest("article")).toBe(appRow)
      expect(alias).toHaveValue("QA unsaved label")
      expect(document.activeElement).toBe(alias)
    }
  })
  it("keeps matching native rows while a new catalog search has placeholder pagination", async () => {
    state.initialNextPage = true
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppCatalog
          connectionDirectory
          nativeApps={[
            {
              slug: "github-native",
              name: "GitHub",
              description: "Code access",
              categories: ["Developer tools"],
              connected: true,
              onManage: vi.fn(),
            },
          ]}
        />
      </QueryClientProvider>
    ))
    await screen.findByRole("button", { name: "Open Google Drive" })
    const pending = deferred<unknown>()
    state.pending = pending
    fireEvent.input(
      screen.getByRole("searchbox", { name: "Search connections" }),
      { target: { value: "GitHub" } }
    )
    const searchKey = [
      "composio-apps",
      "catalog-user",
      "GitHub",
      "",
      "",
      false,
      "popular",
      50,
      "",
    ]
    await waitFor(() =>
      expect(client.getQueryState(searchKey)?.fetchStatus).toBe("fetching")
    )
    expect(
      screen.getByRole("button", { name: "Open GitHub" })
    ).toBeInTheDocument()
    pending.resolve({ apps: [], total: 0, categories: ["Developer tools"] })
    await waitFor(() =>
      expect(client.getQueryState(searchKey)?.fetchStatus).toBe("idle")
    )
    expect(
      screen.getByRole("button", { name: "Open GitHub" })
    ).toBeInTheDocument()
  })

  // DITTO-3844: On hard reload, AppCatalog can mount while authUser() is still
  // null/undefined before Firebase auth resolves. The pages memo must stay
  // subscribed when uid transitions undefined -> signed-in so the catalog loads
  // instead of sticking permanently on native-only rows.
  it("loads the full catalog after auth settles from null on hard reload (DITTO-3844)", async () => {
    setAuthUid(undefined)
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppCatalog
          connectionDirectory
          nativeApps={[
            {
              slug: "slack",
              name: "Slack",
              description: "Workspace chats",
              categories: ["Communication"],
              connected: true,
              onManage: vi.fn(),
            },
          ]}
        />
      </QueryClientProvider>
    ))
    flush()
    expect(screen.getByText("Loading app catalog…")).toBeInTheDocument()
    // DITTO-3399: do not render the native-only partial list while the initial
    // directory catalog is still loading.
    expect(screen.queryByRole("button", { name: "Open Slack" })).toBeNull()

    setAuthUid("catalog-user")
    flush()

    await screen.findByRole("button", { name: "Open Google Drive" })
    expect(
      screen.getByRole("button", { name: "Open Slack" })
    ).toBeInTheDocument()
    expect(screen.getByText("2 apps")).toBeInTheDocument()
  })

  // DITTO-2839: switching Needs attention -> All apps restores the full catalog
  // immediately without leaving the filtered list behind. The Needs attention
  // pill counts every row its list shows, Google Workspace included.
  it("switches Needs attention back to All apps immediately and matches pill count (DITTO-2839)", async () => {
    const expiredGmail = {
      ...googleDrive,
      slug: "gmail",
      name: "Gmail",
      connectionStatus: "needs_attention" as const,
      connections: [
        {
          ...googleDrive.connections[0],
          id: "gmail-expired",
          status: "EXPIRED" as const,
        },
      ],
    }
    state.pages = {
      "": {
        apps: [googleDrive, expiredGmail],
        total: 2,
        categories: ["Productivity"],
      },
    }
    state.attentionApps = [expiredGmail]
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppCatalog
          connectionDirectory
          nativeApps={[
            {
              slug: "__google_workspace",
              name: "Google Workspace",
              description: "One or more Google services need review.",
              categories: ["Productivity"],
              connected: true,
              status: "attention",
              groupsServices: true,
              onManage: vi.fn(),
            },
          ]}
        />
      </QueryClientProvider>
    ))

    await screen.findByRole("button", { name: "Open Google Drive" })
    const attentionPill = await screen.findByRole("button", {
      name: "Needs attention (2)",
    })
    expect(screen.getByText("3 apps")).toBeInTheDocument()

    fireEvent.click(attentionPill)
    flush()
    await waitFor(() => expect(screen.getByText("2 apps")).toBeInTheDocument())
    expect(
      screen.getByRole("button", { name: "Review Gmail connection" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Review Google Workspace connection",
      })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "All apps" }))
    flush()
    await waitFor(() => expect(screen.getByText("3 apps")).toBeInTheDocument())
    expect(
      screen.getByRole("button", { name: "Open Google Drive" })
    ).toBeInTheDocument()
  })

  // DITTO-4469: a search the network refuses must not read as a catalog outage,
  // and text no app name can contain never reaches the network.
  it("answers markup searches itself and blames a refused search on the search (DITTO-4469)", async () => {
    state.failSearches = true
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <AppCatalog connectionDirectory nativeApps={[]} />
      </QueryClientProvider>
    ))
    await screen.findByRole("button", { name: "Open Google Drive" })
    const search = screen.getByRole("searchbox", { name: "Search connections" })

    fireEvent.input(search, { target: { value: "<script>alert(1)</script>" } })
    expect(
      await screen.findByText("No apps match these filters.")
    ).toBeVisible()
    expect(state.requests.filter((request) => request.query)).toEqual([])

    fireEvent.input(search, { target: { value: "' or 1=1" } })
    expect(
      await screen.findByText(
        "That search didn't go through. Try different words."
      )
    ).toBeVisible()
    expect(
      screen.queryByText("We couldn't load the app catalog.")
    ).not.toBeInTheDocument()
  })
})

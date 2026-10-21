/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AppCatalog from "./AppCatalog"

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

const state = vi.hoisted(() => ({
  pending: undefined as Deferred<unknown> | undefined,
  initialNextPage: false,
}))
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
  useAuth: () => ({ user: () => ({ uid: "catalog-user" }) }),
}))
vi.mock("@/api/composio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/composio")>()
  return {
    ...actual,
    listComposioApps: () =>
      (
        state.pending?.promise ??
        Promise.resolve({
          ...response,
          ...(state.initialNextPage ? { nextCursor: "more" } : {}),
        })
      ).then((ok) => ({
        ok,
      })),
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
  state.pending = undefined
  state.initialNextPage = false
  localStorage.clear()
})
afterEach(() => cleanup())

describe("AppCatalog query resets", () => {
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
    await waitFor(() =>
      expect(screen.getByText("Google Drive")).toBeInTheDocument()
    )
    const appRow = screen.getByText("Google Drive").closest("article")!
    fireEvent.click(screen.getByRole("button", { name: "Manage" }))
    const dialog = await screen.findByRole("dialog", {
      name: "Manage Google Drive accounts",
    })
    fireEvent.click(screen.getByRole("button", { name: "Edit label" }))
    const alias = screen.getByRole("textbox", {
      name: "Label for Google Drive account",
    })
    fireEvent.input(alias, { target: { value: "QA unsaved label" } })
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
      "alphabetical",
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
})

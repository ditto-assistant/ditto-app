/// <reference lib="dom" />
/**
 * A space switch made from a Space's Main must open the DESTINATION space's
 * Main, never the one the user just left (DITTO-2802).
 *
 * The switch rewrites `?graph=` and ViewUrlSync applies `/chat` inside the
 * same projection that resets the old graph and writes the new alias. Solid 2
 * defers both writes to the flush, so `useActiveGraphKgID()` and the sidebar
 * agents still describe the previous space at that moment. Resolving Main
 * from them selected `main:<previous kg>` in the new space; its metadata
 * lookup then 404ed ("Couldn't open that chat", `stream_not_found`) in
 * production, ref dbsc1dfrfp5h6s0ldal0.
 */
import type { RouteSectionProps } from "@solidjs/router"
import { TestRouter } from "@/test/renderWithRouter"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ChatSidebarList } from "@/api/chatSidebar"
import ViewUrlSync from "@/components/ViewUrlSync"
import {
  activeGraphAlias,
  GraphParamProvider,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { setMainSurface } from "@/hooks/useHomeScreen"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { ThreadProvider, useThreads } from "@/hooks/useThreads"

const UID = "space-main-user"
const KG_BY_ALIAS: Record<string, string> = {
  main: "",
  "omniaura/ditto": "app_ditto_kg",
  "omniaura/ditto/subnet": "app_subnet_kg",
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "space-main-user", emailVerified: true }),
    isLoading: () => false,
    accountScopedStateVersion: () => 0,
  }),
}))
// A memo over the projected alias, exactly as production derives it: within
// the projection that writes a new alias it still answers for the old space.
vi.mock("@/hooks/useActiveGraph", async () => {
  const { createMemo } = await import("solid-js")
  const graph = await import("@/hooks/activeGraphParam")
  const kgs: Record<string, string> = {
    main: "",
    "omniaura/ditto": "app_ditto_kg",
    "omniaura/ditto/subnet": "app_subnet_kg",
  }
  return {
    useActiveGraphKgID: () => createMemo(() => kgs[graph.activeGraphAlias()]),
  }
})
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: vi.fn() }))
const requests = vi.hoisted(() => [] as string[])
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: vi.fn((url: string | (() => string)) => {
    requests.push(typeof url === "function" ? url() : url)
    return new Promise(() => {})
  }),
}))

/** One sidebar page whose directory carries the space's canonical Main. */
function lane(kgID: string): { pages: ChatSidebarList[]; pageParams: [""] } {
  const main = `main:${kgID}`
  const at = new Date("2026-11-14T20:00:00Z")
  return {
    pageParams: [""],
    pages: [
      {
        items: [],
        nextCursor: "",
        agents: [
          {
            id: main,
            kind: "chat",
            name: "Main Ditto",
            mainThreadId: main,
            kgId: kgID,
            status: "active",
            pinned: false,
            threadCount: 1,
            lastActivityAt: at,
            metadata: {},
            connections: [],
          },
        ],
        agentNextCursor: "",
        pinned: {
          items: [],
          nextCursor: "",
          total: 0,
          returned: 0,
          hasMore: false,
        },
        warnings: [],
      },
    ],
  }
}

let client: QueryClient
let thread: () => string | null

beforeEach(() => {
  vi.stubEnv("VITE_SIMULATOR", "")
  delete window.__dittoInitialViewHydrated
  localStorage.clear()
  requests.length = 0
  setMainSurface("new-chat")
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => {
  cleanup()
  client.clear()
  vi.unstubAllEnvs()
})

function mount(path: string, warm: readonly string[]) {
  // Both spaces' directories are already loaded: the user has been in each.
  for (const kgID of warm)
    client.setQueryData(["sessions", kgID, UID, "recent", ""], lane(kgID))
  window.history.replaceState({ _depth: window.history.length - 1 }, "", path)
  const Harness = () => {
    const surface = useSurfaceCoordinator()
    thread = useThreads().activeThreadId
    return (
      <>
        <ViewUrlSync />
        <button onClick={() => surface.openMainAgent()}>Open Main</button>
        <button onClick={() => setActiveGraphAlias("omniaura/ditto/subnet")}>
          Subnet
        </button>
        <button onClick={() => setActiveGraphAlias("omniaura/ditto")}>
          Ditto
        </button>
        <button onClick={() => setActiveGraphAlias("main")}>Personal</button>
      </>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <ThreadProvider>
        <TestRouter
          routes={[
            {
              path: "/",
              component: (props: RouteSectionProps) => (
                <GraphParamProvider>{props.children}</GraphParamProvider>
              ),
              children: [{ path: "*", component: Harness }],
            },
          ]}
        />
      </ThreadProvider>
    </QueryClientProvider>
  ))
}

/** Every selected-item lookup must name a Main of the graph it asks. */
function crossSpaceMainLookups(): string[] {
  return requests.filter((url) => {
    const match = /\/chat-sidebar\/items\/main%3A([^/?]+)(?:\?(.*))?$/.exec(url)
    if (!match) return false
    const kg = new URLSearchParams(match[2] ?? "").get("kg") ?? ""
    return decodeURIComponent(match[1]) !== kg
  })
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

async function switchTo(button: string, alias: string) {
  fireEvent.click(screen.getByRole("button", { name: button }))
  await waitFor(() => expect(activeGraphAlias()).toBe(alias))
  await settle()
}

it("opens the destination space's Main, not the one the user left", async () => {
  mount("/chat/main%3Aapp_ditto_kg?graph=omniaura%2Fditto", [
    "app_ditto_kg",
    "app_subnet_kg",
  ])
  await waitFor(() => expect(thread()).toBe("main:app_ditto_kg"))

  await switchTo("Subnet", "omniaura/ditto/subnet")
  // Not `main:app_ditto_kg`: that Main belongs to the space just left.
  expect([null, "main:app_subnet_kg"]).toContain(thread())
  expect(["/chat", "/chat/main%3Aapp_subnet_kg"]).toContain(
    window.location.pathname
  )
  expect(crossSpaceMainLookups()).toEqual([])
})

it("keeps every switch on the active space's Main across back-and-forth", async () => {
  mount("/chat/main%3Aapp_ditto_kg?graph=omniaura%2Fditto", [
    "app_ditto_kg",
    "app_subnet_kg",
  ])
  await waitFor(() => expect(thread()).toBe("main:app_ditto_kg"))
  const sequence = [
    ["Subnet", "omniaura/ditto/subnet"],
    ["Ditto", "omniaura/ditto"],
    ["Subnet", "omniaura/ditto/subnet"],
    ["Personal", "main"],
    ["Ditto", "omniaura/ditto"],
  ] as const
  let exercised = 0
  for (const [button, alias] of sequence) {
    // Re-enter the current space's Main so every switch starts from a
    // concrete `main:<kg>` selection, the state the report was in.
    if (activeGraphAlias() !== "main") {
      fireEvent.click(screen.getByRole("button", { name: "Open Main" }))
      await settle()
      expect(thread()).toBe(`main:${KG_BY_ALIAS[activeGraphAlias()]}`)
      exercised++
    }
    await switchTo(button, alias)
    const kg = KG_BY_ALIAS[alias]
    expect([null, ...(kg ? [`main:${kg}`] : [])]).toContain(thread())
  }
  expect(exercised).toBe(4)
  expect(crossSpaceMainLookups()).toEqual([])
})

it("still opens the destination's Main when the destination directory is cold", async () => {
  mount("/chat/main%3Aapp_ditto_kg?graph=omniaura%2Fditto", ["app_ditto_kg"])
  await waitFor(() => expect(thread()).toBe("main:app_ditto_kg"))
  await switchTo("Subnet", "omniaura/ditto/subnet")
  expect(thread()).toBeNull()
  expect(crossSpaceMainLookups()).toEqual([])
})

it("resolves a Space Main from the directory once the space is committed", async () => {
  // Control for the fix: the same action outside a switch still picks the
  // canonical Main row rather than the alias.
  mount("/chat?graph=omniaura%2Fditto%2Fsubnet", ["app_subnet_kg"])
  await waitFor(() => expect(activeGraphAlias()).toBe("omniaura/ditto/subnet"))
  await settle()
  fireEvent.click(screen.getByRole("button", { name: "Open Main" }))
  await settle()
  expect(thread()).toBe("main:app_subnet_kg")
})

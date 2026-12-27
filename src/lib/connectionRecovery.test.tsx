import { render } from "@solidjs/testing-library"
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"
import {
  checkServerReady,
  installConnectionRecovery,
  isConnectionFailure,
} from "./connectionRecovery"

let down = false
let uninstall: (() => void) | undefined
const checkReachable = vi.fn<() => Promise<void>>()

const newClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: 5 * 60 * 1000,
        refetchOnWindowFocus: false,
        structuralSharing: false,
      },
    },
  })

function mount(
  client: QueryClient,
  queryFn: () => Promise<unknown>,
  options: { enabled?: boolean; refetchOnReconnect?: boolean } = {}
) {
  const Read = () => {
    const query = useQuery(() => ({ queryKey: ["read"], queryFn, ...options }))
    return <p>{query.isError ? "couldn't be refreshed" : "fine"}</p>
  }
  return render(() => (
    <QueryClientProvider client={client}>
      <Read />
    </QueryClientProvider>
  ))
}

const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}

beforeEach(() => {
  vi.useFakeTimers()
  down = false
  checkReachable.mockReset().mockImplementation(async () => {
    if (down) throw new TypeError("Failed to fetch")
  })
  focusManager.setFocused(true)
})
afterEach(() => {
  uninstall?.()
  uninstall = undefined
  focusManager.setFocused(undefined)
  onlineManager.setOnline(true)
  vi.useRealTimers()
})

describe("installConnectionRecovery", () => {
  const setup = async (
    error: () => Error = () => new TypeError("Failed to fetch"),
    options?: { enabled?: boolean; refetchOnReconnect?: boolean }
  ) => {
    const client = newClient()
    uninstall = installConnectionRecovery(client, checkReachable)
    client.setQueryData(["read"], "old")
    const queryFn = vi.fn(async () => {
      if (down) throw error()
      return "new"
    })
    const view = mount(client, queryFn, options)
    down = true
    void client.refetchQueries({ queryKey: ["read"] })
    await advance(0)
    return { client, queryFn, view }
  }

  it("retries a failed read when the connection returns without an online event", async () => {
    const { client, queryFn, view } = await setup()
    expect(view.container.textContent).toBe("couldn't be refreshed")

    await advance(20_000)
    // The read itself is not repeated while the server cannot be reached.
    expect(queryFn).toHaveBeenCalledTimes(1)
    expect(checkReachable.mock.calls.length).toBeGreaterThan(0)

    down = false
    await advance(15_000)
    expect(client.getQueryData(["read"])).toBe("new")
    expect(view.container.textContent).toBe("fine")

    const checks = checkReachable.mock.calls.length
    await advance(120_000)
    expect(checkReachable).toHaveBeenCalledTimes(checks)
  })

  it("does not check while the page is hidden, and resumes when it is shown", async () => {
    const { client } = await setup()
    focusManager.setFocused(false)
    await advance(60_000)
    expect(checkReachable).not.toHaveBeenCalled()

    down = false
    focusManager.setFocused(true)
    await advance(5_000)
    expect(client.getQueryData(["read"])).toBe("new")
  })

  it("leaves a read the server answered with an error alone", async () => {
    const { queryFn } = await setup(() => new DittoHTTPError(500, "HTTP 500"))
    down = false
    await advance(60_000)
    expect(checkReachable).not.toHaveBeenCalled()
    expect(queryFn).toHaveBeenCalledTimes(1)
  })

  it("respects a query that opted out of reconnect refetches", async () => {
    const { queryFn } = await setup(undefined, { refetchOnReconnect: false })
    down = false
    await advance(60_000)
    expect(checkReachable).not.toHaveBeenCalled()
    expect(queryFn).toHaveBeenCalledTimes(1)
  })

  it("stops retrying a read that keeps failing although the server answers", async () => {
    const { queryFn } = await setup()
    checkReachable.mockImplementation(async () => {})
    await advance(300_000)
    expect(queryFn).toHaveBeenCalledTimes(1 + 3)
  })

  it("picks up a read that failed before it was installed", async () => {
    const { client } = await setup()
    uninstall?.()
    uninstall = installConnectionRecovery(client, checkReachable)
    down = false
    await advance(5_000)
    expect(client.getQueryData(["read"])).toBe("new")
  })

  it("keeps its slower pace when the window is left and shown again", async () => {
    await setup()
    // Checks at 5 s, 15 s and 30 s; the pace is 15 s from then on.
    await advance(30_000)
    expect(checkReachable).toHaveBeenCalledTimes(3)

    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await advance(14_000)
    expect(checkReachable).toHaveBeenCalledTimes(3)
    await advance(1_000)
    expect(checkReachable).toHaveBeenCalledTimes(4)
  })

  it("checks soon again when the network itself comes back", async () => {
    await setup()
    await advance(30_000)
    onlineManager.setOnline(false)
    onlineManager.setOnline(true)
    await advance(5_000)
    expect(checkReachable).toHaveBeenCalledTimes(4)
  })

  it("stops when uninstalled", async () => {
    await setup()
    uninstall?.()
    await advance(60_000)
    expect(checkReachable).not.toHaveBeenCalled()
  })
})

describe("checkServerReady", () => {
  afterEach(() => vi.unstubAllGlobals())
  const check = (answer: () => Promise<Response>) => {
    const fetchMock = vi.fn(answer)
    vi.stubGlobal("fetch", fetchMock)
    return {
      fetchMock,
      result: checkServerReady(
        "https://api.example/health",
        new AbortController().signal
      ),
    }
  }

  it("accepts a healthy answer it was allowed to read", async () => {
    const { fetchMock, result } = check(async () => new Response("{}"))
    await expect(result).resolves.toBeUndefined()
    // `no-cors` would accept any page that answers, unread.
    expect(fetchMock.mock.calls[0]).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ mode: "no-cors" })])
    )
  })

  it("rejects a server that is restarting", () =>
    expect(
      check(async () => new Response("{}", { status: 503 })).result
    ).rejects.toThrow("503"))

  it("rejects when there is no answer", () =>
    expect(
      check(async () => {
        throw new TypeError("Failed to fetch")
      }).result
    ).rejects.toThrow("Failed to fetch"))
})

describe("isConnectionFailure", () => {
  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting"])(
    "recognizes %s",
    (message) => expect(isConnectionFailure(new TypeError(message))).toBe(true)
  )
  it("ignores HTTP answers", () =>
    expect(
      isConnectionFailure(new DittoHTTPError(502, "Failed to fetch upstream"))
    ).toBe(false))
})

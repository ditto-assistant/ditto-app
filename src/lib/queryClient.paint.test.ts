import { IDBFactory } from "fake-indexeddb"
import { afterEach, expect, it, vi } from "vitest"

const frames = vi.hoisted(() => [] as Array<() => void>)
vi.mock("@/lib/deferredOpen", () => ({
  afterNextPaint: (run: () => void) => frames.push(run),
}))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "http://localhost:3400",
}))

afterEach(() => {
  frames.length = 0
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function setup() {
  vi.resetModules()
  vi.stubGlobal("indexedDB", new IDBFactory())
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible")
  return (await import("./queryClient")).persister
}

const snapshot = () => ({
  buster: "test",
  timestamp: 1,
  clientState: { queries: [], mutations: [] },
})

it("yields before walking the cache and restores the same snapshot", async () => {
  const persister = await setup()
  const read = vi.fn(() => 1)
  const write = persister.persistClient({
    ...snapshot(),
    get timestamp() {
      return read()
    },
  })
  expect(read).not.toHaveBeenCalled()
  expect(frames).toHaveLength(1)
  frames.shift()!()
  await write
  expect(read).toHaveBeenCalled()
  expect(await persister.restoreClient()).toEqual(snapshot())
})

it("cannot resurrect a cleared account when the previous frame resumes", async () => {
  const persister = await setup()
  const old = persister.persistClient(snapshot())
  await persister.removeClient()
  const next = { ...snapshot(), buster: "new" }
  const fresh = persister.persistClient(next)
  expect(frames).toHaveLength(2)
  frames.pop()!()
  await fresh
  frames.shift()!()
  await old
  expect(await persister.restoreClient()).toEqual(next)
})

it("does not wait for a frame in a background tab", async () => {
  const persister = await setup()
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
  await persister.persistClient(snapshot())
  expect(frames).toHaveLength(0)
  expect(await persister.restoreClient()).toEqual(snapshot())
})

it("restores a large unicode snapshot after a cache write", async () => {
  const persister = await setup()
  const client = { ...snapshot(), buster: "你好💬".repeat(75000) }
  const write = persister.persistClient(client)
  frames.shift()!()
  await write
  const restored = await persister.restoreClient()
  expect(restored?.buster === client.buster).toBe(true)
})

it("gives lazy routes another frame and retires a pending cache before encoding", async () => {
  const persister = await setup()
  const { QueryClient, dehydrate } = await import("@tanstack/solid-query")
  const cache = new QueryClient()
  cache.setQueryData(["large"], [{ created: new Date(1) }])
  const clientState = dehydrate(cache)
  const read = vi.fn(() => 1)
  vi.spyOn(performance, "now").mockReturnValue(0)
  const write = persister.persistClient({
    ...snapshot(),
    clientState,
    get timestamp() {
      return read()
    },
  })
  frames.shift()!()
  await Promise.resolve()
  expect(read).not.toHaveBeenCalled()
  expect(frames).toHaveLength(1)
  await persister.removeClient()
  frames.shift()!()
  await write
  expect(read).not.toHaveBeenCalled()
  expect(await persister.restoreClient()).toBeUndefined()
  cache.clear()
})

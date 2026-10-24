import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { IDBObjectStore as FakeObjectStore, IDBFactory } from "fake-indexeddb"
import {
  beginConnectorDeleteIntent,
  retireConnectorDeleteIntent,
} from "./connectorDeleteIntents"

const scope = {
  uid: "owner",
  sessionID: "external:groupme-s",
  messageID: "message",
  forEveryone: true,
}
const database = "ditto-connector-delete-intents"
let factory: IDBFactory
beforeEach(() => {
  localStorage.clear()
  factory = new IDBFactory()
  vi.stubGlobal("indexedDB", factory)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const readOrWrite = async (key: string, value?: unknown) => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(database, 1)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const transaction = db.transaction(
        "intents",
        value === undefined ? "readonly" : "readwrite"
      )
      const store = transaction.objectStore("intents")
      const request =
        value === undefined ? store.get(key) : store.put(value, key)
      let result: unknown
      request.onsuccess = () => {
        result = request.result
      }
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}
it("persists only the scoped gesture ID and does not expire uncertainty with time", async () => {
  const first = await beginConnectorDeleteIntent(scope)
  expect(await readOrWrite(first.key)).toEqual({ actionId: first.actionId })
  expect(first.actionId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  )
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 366 * 24 * 60 * 60 * 1000)
  expect(await beginConnectorDeleteIntent(scope)).toEqual(first)
})
it("retires only the exact gesture and preserves another target and a newer same-target gesture", async () => {
  const first = await beginConnectorDeleteIntent(scope)
  const other = await beginConnectorDeleteIntent({
    ...scope,
    messageID: "other",
  })
  expect(await retireConnectorDeleteIntent(first)).toBe(true)
  const next = await beginConnectorDeleteIntent(scope)
  expect(next.actionId).not.toBe(first.actionId)
  expect(await retireConnectorDeleteIntent(first)).toBe(false)
  expect(await beginConnectorDeleteIntent(scope)).toEqual(next)
  expect(
    await beginConnectorDeleteIntent({ ...scope, messageID: "other" })
  ).toEqual(other)
})
it("atomically admits one identity through independent connections even when another tab enters while minting", async () => {
  const connections: IDBDatabase[] = []
  const open = factory.open.bind(factory)
  vi.spyOn(factory, "open").mockImplementation((...args) => {
    const request = open(...args)
    request.addEventListener("success", () => connections.push(request.result))
    return request
  })
  let second!: Promise<Awaited<ReturnType<typeof beginConnectorDeleteIntent>>>
  const mint = crypto.randomUUID.bind(crypto)
  const random = vi.spyOn(crypto, "randomUUID").mockImplementationOnce(() => {
    second = beginConnectorDeleteIntent(scope)
    return mint()
  })
  const first = await beginConnectorDeleteIntent(scope)
  expect(await second).toEqual(first)
  expect(new Set(connections).size).toBe(2)
  expect(random).toHaveBeenCalledOnce()
  expect(await beginConnectorDeleteIntent(scope)).toEqual(first)
})
it("serializes retirement against a concurrent newer same-target gesture", async () => {
  const first = await beginConnectorDeleteIntent(scope)
  const [retired, second] = await Promise.all([
    retireConnectorDeleteIntent(first),
    beginConnectorDeleteIntent(scope),
  ])
  expect(retired).toBe(true)
  expect(second.actionId).not.toBe(first.actionId)
  const [oldRetired, recovered] = await Promise.all([
    retireConnectorDeleteIntent(first),
    beginConnectorDeleteIntent(scope),
  ])
  expect(oldRetired).toBe(false)
  expect(recovered).toEqual(second)
})
it.each([
  "unavailable",
  "open denied",
  "read abort",
  "write abort",
  "request success then abort",
  "malformed prior",
])(
  "blocks admission rather than claiming a durable gesture: %s",
  async (failure) => {
    const prior =
      failure === "malformed prior"
        ? await beginConnectorDeleteIntent(scope)
        : null
    if (prior) await readOrWrite(prior.key, { actionId: "corrupt" })
    if (failure === "unavailable") vi.stubGlobal("indexedDB", undefined)
    if (failure === "open denied")
      vi.spyOn(factory, "open").mockImplementation(() => {
        throw new Error("synthetic denied")
      })
    if (failure === "read abort") {
      const get = FakeObjectStore.prototype.get
      vi.spyOn(FakeObjectStore.prototype, "get").mockImplementationOnce(
        function (this: IDBObjectStore, key) {
          const request = get.call(this, key)
          this.transaction.abort()
          return request
        }
      )
    }
    if (failure === "write abort" || failure === "request success then abort") {
      const add = FakeObjectStore.prototype.add
      vi.spyOn(FakeObjectStore.prototype, "add").mockImplementationOnce(
        function (this: IDBObjectStore, ...args) {
          const request = add.apply(this, args)
          if (failure === "write abort") this.transaction.abort()
          else
            request.addEventListener("success", () => this.transaction.abort())
          return request
        }
      )
    }
    await expect(beginConnectorDeleteIntent(scope)).rejects.toBeDefined()
    if (failure === "request success then abort" || failure === "write abort") {
      const next = await beginConnectorDeleteIntent(scope)
      expect(await readOrWrite(next.key)).toEqual({ actionId: next.actionId })
    }
  }
)
it("rejects blocked storage and closes a connection that opens only after rejection", async () => {
  const first = await beginConnectorDeleteIntent(scope)
  const held = await new Promise<IDBDatabase>((resolve) => {
    const request = factory.open(database, 1)
    request.onsuccess = () => resolve(request.result)
  })
  const open = factory.open.bind(factory)
  let pending!: IDBOpenDBRequest
  vi.spyOn(factory, "open").mockImplementation((name) => {
    pending = open(name, 2)
    return pending
  })
  await expect(beginConnectorDeleteIntent(scope)).rejects.toThrow("blocked")
  held.close()
  await new Promise<void>((resolve) => {
    pending.addEventListener("success", () => resolve())
  })
  // The failed admission must not have changed the previously stored identity.
  vi.restoreAllMocks()
  const request = factory.open(database, 2)
  const stored = await new Promise<unknown>((resolve) => {
    request.onsuccess = () => {
      const db = request.result
      const transaction = db.transaction("intents", "readonly")
      const get = transaction.objectStore("intents").get(first.key)
      get.onsuccess = () => resolve(get.result)
      transaction.oncomplete = () => db.close()
    }
  })
  expect(stored).toEqual({ actionId: first.actionId })
})
it("does not remove another unresolved gesture when a new admission aborts", async () => {
  const first = await beginConnectorDeleteIntent(scope)
  const add = FakeObjectStore.prototype.add
  vi.spyOn(FakeObjectStore.prototype, "add").mockImplementationOnce(function (
    this: IDBObjectStore,
    ...args
  ) {
    const request = add.apply(this, args)
    this.transaction.abort()
    return request
  })
  await expect(
    beginConnectorDeleteIntent({ ...scope, messageID: "new" })
  ).rejects.toBeDefined()
  expect(await beginConnectorDeleteIntent(scope)).toEqual(first)
})
it("keeps an old identity if retirement cannot commit", async () => {
  const first = await beginConnectorDeleteIntent(scope)
  const remove = FakeObjectStore.prototype.delete
  vi.spyOn(FakeObjectStore.prototype, "delete").mockImplementationOnce(
    function (this: IDBObjectStore, key) {
      const request = remove.call(this, key)
      request.addEventListener("success", () => this.transaction.abort())
      return request
    }
  )
  expect(await retireConnectorDeleteIntent(first)).toBe(false)
  expect(await beginConnectorDeleteIntent(scope)).toEqual(first)
})

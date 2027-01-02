import "./testing/nodeWebCrypto"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, expect, it } from "vitest"
import { createHttpTransport } from "./http"
import { createEncryptedRecords } from "./records"
import { createMemoryDeviceStore } from "./testing/relay"
import { createTestRelayServer } from "./testing/server"

const userId = "test-user-0001"
const passphrase = "made-up passphrase 42"
let server: ReturnType<typeof createTestRelayServer>
let baseUrl: string
let first: ReturnType<typeof browser>
let recoveryCode: string

beforeAll(async () => {
  server = createTestRelayServer()
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  first = browser()
  expect(await first.state()).toBe("new")
  // Deriving a key from the passphrase is slow by design.
  ;({ recoveryCode } = await first.setUp({ passphrase }))
})
afterAll(() => new Promise((done) => server.close(done)))

const browser = (token = `test:${userId}`) =>
  createEncryptedRecords({
    userId,
    transport: createHttpTransport({ baseUrl, getToken: () => token }),
    store: createMemoryDeviceStore(),
  })

it("restores and syncs records between browsers, and deletes them everywhere", async () => {
  expect(await first.state()).toBe("ready")
  await first.save({ id: "a", value: { text: "one" } })

  const second = browser()
  expect(await second.state()).toBe("locked")
  expect(await second.restore({ recoveryCode })).toEqual({ restored: 1 })
  expect(await second.list()).toMatchObject([
    { id: "a", value: { text: "one" } },
  ])

  // The later write wins, whichever browser made it.
  await second.save({ id: "a", value: { text: "two" } })
  await first.sync()
  expect(await first.list()).toMatchObject([
    { id: "a", value: { text: "two" } },
  ])

  await first.remove("a")
  await second.sync()
  expect(await second.list()).toEqual([])
})

it("refuses a wrong passphrase and leaves the browser locked", async () => {
  const other = browser()
  await expect(
    other.restore({ passphrase: "not the right one" })
  ).rejects.toThrow()
  expect(await other.state()).toBe("locked")
  await expect(
    other.save({ id: "a", value: { text: "one" } })
  ).rejects.toMatchObject({ code: "not_enrolled_here" })
})

it("passes on the relay's error code, and keeps users apart", async () => {
  await expect(browser("wrong").state()).rejects.toMatchObject({
    status: 401,
    code: "bad_test_token",
  })
  const transport = createHttpTransport({
    baseUrl,
    getToken: () => "test:someone-else",
  })
  await expect(transport.keybag()).rejects.toMatchObject({
    status: 404,
    code: "sovereign_not_enrolled",
  })
})

it("answers only pages on this machine", async () => {
  const from = (origin: string) =>
    fetch(`${baseUrl}/test/stored`, {
      headers: { Origin: origin, Authorization: `Bearer test:${userId}` },
    })
  expect((await from("https://example.com")).status).toBe(403)
  expect((await from("http://localhost:5173")).status).toBe(200)
})

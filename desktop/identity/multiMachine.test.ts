import { createRequire } from "node:module"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, describe, expect, it } from "vitest"
import WebSocket, { WebSocketServer } from "ws"
import { DesktopIdentity } from "./identityService"
import { callTailnetPeer, parseTailnetPairingUrl } from "./tailnet"
import { FakeTailscale, harness, type Harness, tempDir } from "./testSupport"

const KEY_A = "ditto_mcp_aaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const KEY_B = "ditto_mcp_bbbbbbbbbbbbbbbbbbbbbbbbbbbb"
const CONSENT = "publish-this-computer-on-my-tailnet"

const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step()
})

async function machine(
  name: string,
  uid: string,
  key: string
): Promise<Harness> {
  const dir = tempDir(`ditto-${name}-`)
  const tailscale = new FakeTailscale(`${name}.tail0.ts.net`)
  await tailscale.start()
  const h = harness({ dir: dir.path, tailscale })
  h.vault.saveKey(uid, key, "https://api.heyditto.test")
  await h.identity.dispatch("account.set-active", [uid])
  cleanup.push(
    () => dir.remove(),
    () => tailscale.stop(),
    () => h.identity.close()
  )
  return h
}

async function pairingLink(host: Harness): Promise<string> {
  const { pairingUrl } = (await host.identity.dispatch(
    "tailnet.pairing-link",
    []
  )) as {
    pairingUrl: string
  }
  return host.tailscale.loopbackLink(pairingUrl)
}

describe("tailnet pairing between two computers", () => {
  it("enrolls only with explicit consent, on a dedicated serve port", async () => {
    const studio = await machine("studio", "uid-a", KEY_A)
    await expect(
      studio.identity.dispatch("tailnet.enroll", [true])
    ).rejects.toThrow(/Confirm/)
    expect(studio.tailscale.serves).toEqual([])
    await studio.identity.dispatch("tailnet.enroll", [CONSENT])
    expect(studio.tailscale.serves).toHaveLength(1)
    expect(studio.tailscale.serves[0].servePort).toBe(47443)
    const { pairingUrl } = (await studio.identity.dispatch(
      "tailnet.pairing-link",
      []
    )) as {
      pairingUrl: string
    }
    expect(pairingUrl).toMatch(
      /^https:\/\/studio\.tail0\.ts\.net:47443\/#token=/
    )
    // Pairing links are accepted only for tailnet hosts.
    expect(() =>
      parseTailnetPairingUrl("https://evil.example.com/#token=abc")
    ).toThrow(/tailnet/)
    expect(() => parseTailnetPairingUrl(pairingUrl)).not.toThrow()
  })

  it("pairs, calls, refuses replays with different content, and survives a restart", async () => {
    const studio = await machine("studio", "uid-a", KEY_A)
    const laptop = await machine("laptop", "uid-a", KEY_A)
    await studio.identity.dispatch("tailnet.enroll", [CONSENT])
    const link = await pairingLink(studio)

    const paired = (await laptop.identity.dispatch("tailnet.pair", [link])) as {
      tailnet: { peers: { id: string }[] }
    }
    const peerId = paired.tailnet.peers[0].id
    expect(JSON.stringify(paired)).not.toMatch(/token/i)
    // The code was single use.
    await expect(
      laptop.identity.dispatch("tailnet.pair", [link])
    ).rejects.toThrow(/expired or was already used/)

    expect(
      await laptop.identity.dispatch("tailnet.request", [
        peerId,
        "desktop.status",
      ])
    ).toMatchObject({
      name: "Ditto",
    })
    expect(
      await laptop.identity.dispatch("tailnet.request", [
        peerId,
        "engines.status",
      ])
    ).toEqual({ engines: [] })
    // Installing software on a remote machine is not accepted over the tailnet.
    await expect(
      laptop.identity.dispatch("tailnet.request", [
        peerId,
        "engines.update",
        { provider: "codex" },
      ])
    ).rejects.toThrow(/approval on this computer/)
    await expect(
      laptop.identity.dispatch("tailnet.request", [peerId, "shell.exec"])
    ).rejects.toThrow(/Unsupported/)

    // A redelivered request id with the same content is answered from cache;
    // the same id reused for another method is refused.
    const peer = (
      laptop.identity as unknown as { readPeers(uid: string): never[] }
    ).readPeers("uid-a")[0]
    const id = "22222222-2222-4222-8222-222222222222"
    await callTailnetPeer(peer, "desktop.status", undefined, {
      id,
      ws: { WebSocket, WebSocketServer },
    })
    await callTailnetPeer(peer, "desktop.status", undefined, {
      id,
      ws: { WebSocket, WebSocketServer },
    })
    await expect(
      callTailnetPeer(peer, "engines.status", undefined, {
        id,
        ws: { WebSocket, WebSocketServer },
      })
    ).rejects.toThrow(/disconnected/)

    // Restart: a new loopback port, the same serve port, the same pairing.
    await studio.identity.close()
    const restarted = new DesktopIdentity({
      ...(
        studio.identity as unknown as {
          deps: ConstructorParameters<typeof DesktopIdentity>[0]
        }
      ).deps,
    })
    cleanup.push(() => restarted.close())
    expect(
      await laptop.identity.dispatch("tailnet.reconnect", [peerId])
    ).toEqual({ online: false })
    await restarted.dispatch("account.set-active", ["uid-a"])
    expect(studio.tailscale.serves).toHaveLength(2)
    expect(studio.tailscale.serves[1].localPort).not.toBe(
      studio.tailscale.serves[0].localPort
    )
    expect(
      await laptop.identity.dispatch("tailnet.reconnect", [peerId])
    ).toMatchObject({ online: true })
  })

  it("expired codes, revocation and disenrollment cut off the other computer", async () => {
    const studio = await machine("studio", "uid-a", KEY_A)
    const laptop = await machine("laptop", "uid-a", KEY_A)
    await studio.identity.dispatch("tailnet.enroll", [CONSENT])
    const stale = await pairingLink(studio)
    studio.clock.now += 11 * 60 * 1000
    await expect(
      laptop.identity.dispatch("tailnet.pair", [stale])
    ).rejects.toThrow(/expired/)

    const fresh = await pairingLink(studio)
    const paired = (await laptop.identity.dispatch("tailnet.pair", [
      fresh,
    ])) as {
      tailnet: { peers: { id: string }[] }
    }
    const peerId = paired.tailnet.peers[0].id
    const grants = (
      (await studio.identity.dispatch("account.status", [])) as {
        tailnet: { grants: { id: string }[] }
      }
    ).tailnet.grants
    expect(grants.map((grant) => grant.id)).toEqual([peerId])
    await studio.identity.dispatch("tailnet.revoke", [peerId])
    await expect(
      laptop.identity.dispatch("tailnet.request", [peerId, "desktop.status"])
    ).rejects.toThrow(/removed on the other computer/)

    await laptop.identity.dispatch("tailnet.pair", [await pairingLink(studio)])
    await studio.identity.dispatch("tailnet.disenroll", [])
    expect(studio.tailscale.offs).toEqual([47443])
    expect(
      (
        (await studio.identity.dispatch("account.status", [])) as {
          tailnet: { grants: unknown[] }
        }
      ).tailnet.grants
    ).toEqual([])
  })

  it("keeps pairings per account: another account sees none and cannot call", async () => {
    const studio = await machine("studio", "uid-a", KEY_A)
    const laptop = await machine("laptop", "uid-a", KEY_A)
    await studio.identity.dispatch("tailnet.enroll", [CONSENT])
    const paired = (await laptop.identity.dispatch("tailnet.pair", [
      await pairingLink(studio),
    ])) as {
      tailnet: { peers: { id: string }[] }
    }
    const peerId = paired.tailnet.peers[0].id
    laptop.vault.saveKey("uid-b", KEY_B, "x")
    const other = (await laptop.identity.dispatch("account.set-active", [
      "uid-b",
    ])) as {
      tailnet: { peers: unknown[] }
    }
    expect(other.tailnet.peers).toEqual([])
    await expect(
      laptop.identity.dispatch("tailnet.request", [peerId, "desktop.status"])
    ).rejects.toThrow(/Choose a paired/)
    // Switching the studio's account closes its endpoint for the old account.
    studio.vault.saveKey("uid-b", KEY_B, "x")
    await studio.identity.dispatch("account.set-active", ["uid-b"])
    await laptop.identity.dispatch("account.set-active", ["uid-a"])
    expect(
      await laptop.identity.dispatch("tailnet.reconnect", [peerId])
    ).toEqual({ online: false })
  })

  it("signing out turns serve off and forgets every pairing", async () => {
    const studio = await machine("studio", "uid-a", KEY_A)
    await studio.identity.dispatch("tailnet.enroll", [CONSENT])
    await studio.identity.dispatch("account.sign-out", ["uid-a"])
    expect(studio.tailscale.offs).toEqual([47443])
    expect(studio.vault.readSecret("uid-a", "tailnet-grants")).toBeNull()
  })
})

describe("Ditto device network over a fake relay", () => {
  it("connects with the active account's key, reconnects, and isolates host ids", async () => {
    const require = createRequire(import.meta.url)
    const { DesktopDevices } = require("../runtime/src/devices.cjs")
    const server = createServer()
    const relay = new WebSocketServer({ noServer: true })
    const connections: {
      auth: string | undefined
      hello: Record<string, unknown>
      socket: WebSocket
    }[] = []
    const hostIds: Record<string, string> = {
      [`Bearer ${KEY_A}`]: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      [`Bearer ${KEY_B}`]: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    }
    server.on("upgrade", (request, socket, head) => {
      if (
        request.url !== "/api/v5/hosts/ws" ||
        !hostIds[request.headers.authorization ?? ""]
      )
        return socket.destroy()
      relay.handleUpgrade(request, socket, head, (client) => {
        client.once("message", (bytes) => {
          const hello = JSON.parse(bytes.toString())
          connections.push({
            auth: request.headers.authorization,
            hello,
            socket: client,
          })
          client.send(
            JSON.stringify({
              type: "welcome",
              hostId: hostIds[request.headers.authorization!],
              pairedHostIds: [],
              heartbeatSeconds: 30,
            })
          )
        })
      })
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    cleanup.push(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
      () => relay.close()
    )
    const apiBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const dir = tempDir("ditto-relay-")
    cleanup.push(() => dir.remove())
    const statuses: { online?: boolean }[] = []
    const h = harness({
      dir: dir.path,
      apiBase,
      createDevices: (options) => new DesktopDevices(options),
      emit: (event) => {
        if (event.type === "devices")
          statuses.push(event.status as { online?: boolean })
      },
    })
    cleanup.push(() => h.identity.close())
    h.vault.saveKey("uid-a", KEY_A, apiBase)
    h.vault.saveKey("uid-b", KEY_B, apiBase)
    const online = async (count: number) => {
      for (
        let i = 0;
        i < 200 && statuses.filter((s) => s.online).length < count;
        i++
      )
        await new Promise((resolve) => setTimeout(resolve, 10))
      expect(statuses.filter((s) => s.online).length).toBeGreaterThanOrEqual(
        count
      )
    }

    await h.identity.dispatch("account.set-active", ["uid-a"])
    await h.identity.dispatch("devices.start", [])
    await online(1)
    expect(connections[0].auth).toBe(`Bearer ${KEY_A}`)
    expect(connections[0].hello).toMatchObject({ kind: "desktop" })
    expect(connections[0].hello.hostId).toBeUndefined()
    expect(h.vault.readSettings("uid-a").hostId).toBe(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    )

    // The relay drops the connection: the client reconnects and resumes its host id.
    connections[0].socket.terminate()
    await online(2)
    expect(connections[1].hello.hostId).toBe(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    )

    // Another account connects with its own key and never sees the first host id.
    const closed = new Promise((resolve) =>
      connections[1].socket.once("close", resolve)
    )
    await h.identity.dispatch("account.set-active", ["uid-b"])
    await closed
    await h.identity.dispatch("devices.start", [])
    await online(3)
    expect(connections[2].auth).toBe(`Bearer ${KEY_B}`)
    expect(connections[2].hello.hostId).toBeUndefined()
    expect(h.vault.readSettings("uid-b").hostId).toBe(
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    )

    // A restart of the app (a new service, same vault) reconnects the enabled account.
    await h.identity.close()
    const restarted = new DesktopIdentity({
      ...(
        h.identity as unknown as {
          deps: ConstructorParameters<typeof DesktopIdentity>[0]
        }
      ).deps,
    })
    cleanup.push(() => restarted.close())
    await restarted.dispatch("account.set-active", ["uid-b"])
    await online(4)
    expect(connections[3].hello.hostId).toBe(
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    )
  })
})

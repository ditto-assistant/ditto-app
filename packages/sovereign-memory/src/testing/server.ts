/**
 * A relay for trying the package on one machine. It applies the rules of the
 * in-memory test relay over HTTP, and keeps nothing after it stops.
 *
 * Anyone who can reach it can use it: a token is `test:` and a user ID. Never
 * put it on a public address or send it real data.
 */
import { createServer, type Server } from "node:http"
import { createMemoryRelay, RelayError, routeSovereignRequest } from "./relay"

const MAX_BODY = 24 << 20
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

/** What the page at `/` is, if the caller serves one. */
export type StaticFiles = Record<string, { type: string; body: string }>

export function createTestRelayServer(files: StaticFiles = {}): Server {
  const relays = new Map<string, ReturnType<typeof createMemoryRelay>>()
  const relayOf = (uid: string) => {
    let relay = relays.get(uid)
    if (!relay) relays.set(uid, (relay = createMemoryRelay(uid)))
    return relay
  }

  return createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      })
      res.end(JSON.stringify(body ?? null))
    }
    const origin = req.headers.origin
    if (origin && !LOCAL.test(origin))
      return send(403, { code: "origin_not_local" })
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin)
      res.setHeader("Vary", "Origin")
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type"
      )
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE")
    }
    if (req.method === "OPTIONS") return res.writeHead(204).end()
    const url = new URL(req.url ?? "/", "http://relay.test")
    const file = files[url.pathname]
    if (req.method === "GET" && file)
      return res.writeHead(200, { "Content-Type": file.type }).end(file.body)

    const uid = /^Bearer test:([\w-]{8,128})$/.exec(
      req.headers.authorization ?? ""
    )?.[1]
    if (!uid) return send(401, { code: "bad_test_token" })
    try {
      // Everything held for this user, for checking that none of it is readable.
      if (req.method === "GET" && url.pathname === "/test/stored") {
        const { root, roster, keybags, envelopes } = relayOf(uid).state
        return send(200, { root, roster, keybags, envelopes })
      }
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of req) {
        size += (chunk as Buffer).length
        if (size > MAX_BODY) return send(413, { code: "body_too_large" })
        chunks.push(chunk as Buffer)
      }
      const text = Buffer.concat(chunks).toString("utf8")
      send(
        200,
        await routeSovereignRequest(
          relayOf(uid).transport,
          url.pathname + url.search,
          { parse: (value) => value },
          { method: req.method, body: text ? JSON.parse(text) : undefined }
        )
      )
    } catch (error) {
      if (error instanceof RelayError)
        return send(error.status, { code: error.code })
      if (error instanceof SyntaxError)
        return send(400, { code: "sovereign_invalid_request" })
      console.error(error)
      send(500, { code: "sovereign_failed" })
    }
  })
}

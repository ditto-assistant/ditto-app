// Packaged (or built) Electron smoke for the desktop identity layer.
//
// Everything here is disposable: a localhost page that plays the hosted app,
// a fake Ditto API and device relay, an isolated profile and the mock keychain.
// No real account, provider, tailnet or keychain item is touched.
//
//   bun run desktop:build && node scripts/tests/desktop-identity-smoke.mjs
//   DITTO_DESKTOP_EXECUTABLE=<.app/Contents/MacOS/Ditto> node scripts/tests/desktop-identity-smoke.mjs
import { strict as assert } from "node:assert"
import { spawn, execFileSync } from "node:child_process"
import {
  createHash,
  createPublicKey,
  randomBytes,
  verify as verifySignature,
} from "node:crypto"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { chromium } from "playwright"
import { WebSocketServer } from "ws"

const require = createRequire(import.meta.url)
const executable = process.env.DITTO_DESKTOP_EXECUTABLE
const mainEntry = resolve("dist-electron/main/main.js")
if (!executable && !existsSync(mainEntry))
  throw new Error("Run `bun run desktop:build` first.")

const KEY_A = `ditto_mcp_smoke_${randomBytes(12).toString("hex")}`
const KEY_B = `ditto_mcp_smoke_${randomBytes(12).toString("hex")}`
const results = []
const record = (name, detail = "") => {
  results.push({ name, detail })
  console.log(`ok - ${name}${detail ? ` (${detail})` : ""}`)
}

// ---------------------------------------------------------------- CBOR / COSE

function decodeCbor(bytes) {
  let offset = 0
  const read = () => {
    const initial = bytes[offset++]
    const major = initial >> 5
    let length = initial & 31
    if (length === 24) length = bytes[offset++]
    else if (length === 25) {
      length = bytes.readUInt16BE(offset)
      offset += 2
    } else if (length === 26) {
      length = bytes.readUInt32BE(offset)
      offset += 4
    }
    if (major === 0) return length
    if (major === 1) return -1 - length
    if (major === 2) return bytes.subarray(offset, (offset += length))
    if (major === 3)
      return bytes.subarray(offset, (offset += length)).toString()
    if (major === 4) return Array.from({ length }, read)
    if (major === 5) {
      const map = new Map()
      for (let i = 0; i < length; i++) map.set(read(), read())
      return map
    }
    if (major === 7) return length === 21 ? true : length === 20 ? false : null
    throw new Error(`Unsupported CBOR major type ${major}`)
  }
  const value = read()
  return { value, length: offset }
}

function parseAuthData(authData) {
  const rpIdHash = authData.subarray(0, 32)
  const flags = authData[32]
  const signCount = authData.readUInt32BE(33)
  const parsed = { rpIdHash, flags, signCount }
  if (flags & 0x40) {
    const idLength = authData.readUInt16BE(53)
    parsed.credentialId = authData.subarray(55, 55 + idLength)
    const cose = decodeCbor(authData.subarray(55 + idLength)).value
    assert.equal(cose.get(3), -7, "expected ES256")
    parsed.publicKey = createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: Buffer.from(cose.get(-2)).toString("base64url"),
        y: Buffer.from(cose.get(-3)).toString("base64url"),
      },
    })
  }
  return parsed
}

// ---------------------------------------------------- fixture page and RP

const challenges = new Set()
const credentials = new Map()
let pageOrigin = ""
const rpId = "localhost"

function verifyClientData(encoded, type) {
  const clientData = JSON.parse(Buffer.from(encoded, "base64url").toString())
  assert.equal(clientData.type, type)
  assert.equal(clientData.origin, pageOrigin, "origin must be the app origin")
  assert(
    challenges.delete(clientData.challenge),
    "unknown or replayed challenge"
  )
  return Buffer.from(encoded, "base64url")
}

const page = `<!doctype html><html><head><title>Ditto identity smoke</title></head>
<body><main id="root">identity smoke</main><script>document.body.dataset.loaded="true"</script></body></html>`

const app = createServer(async (request, response) => {
  const json = (status, value) => {
    response.writeHead(status, { "content-type": "application/json" })
    response.end(JSON.stringify(value))
  }
  let body = ""
  for await (const chunk of request) body += chunk
  const input = body ? JSON.parse(body) : {}
  try {
    if (request.url === "/webauthn/challenge") {
      const challenge = randomBytes(32).toString("base64url")
      challenges.add(challenge)
      return json(200, { challenge })
    }
    if (request.url === "/webauthn/register") {
      verifyClientData(input.clientDataJSON, "webauthn.create")
      const attestation = decodeCbor(
        Buffer.from(input.attestationObject, "base64url")
      ).value
      const auth = parseAuthData(Buffer.from(attestation.get("authData")))
      assert(auth.rpIdHash.equals(createHash("sha256").update(rpId).digest()))
      assert(auth.flags & 0x01, "user present")
      assert(auth.flags & 0x04, "user verified")
      credentials.set(auth.credentialId.toString("base64url"), auth.publicKey)
      return json(200, { registered: true })
    }
    if (request.url === "/webauthn/login") {
      const clientData = verifyClientData(input.clientDataJSON, "webauthn.get")
      const key = credentials.get(input.rawId)
      assert(key, "assertion for an unregistered credential")
      const authData = Buffer.from(input.authenticatorData, "base64url")
      const auth = parseAuthData(authData)
      assert(auth.rpIdHash.equals(createHash("sha256").update(rpId).digest()))
      assert(auth.flags & 0x05, "user present and verified")
      const signed = Buffer.concat([
        authData,
        createHash("sha256").update(clientData).digest(),
      ])
      const valid = verifySignature(
        "sha256",
        signed,
        key,
        Buffer.from(input.signature, "base64url")
      )
      return json(200, { verified: valid })
    }
  } catch (error) {
    return json(400, { error: String(error.message) })
  }
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
  response.end(page)
})

// ------------------------------------------------- fake Ditto API and relay

const deviceCodes = new Map()
const relayConnections = []
let tokenFor = KEY_A
const api = createServer(async (request, response) => {
  let body = ""
  for await (const chunk of request) body += chunk
  const input = body ? JSON.parse(body) : {}
  const json = (status, value) => {
    response.writeHead(status, { "content-type": "application/json" })
    response.end(JSON.stringify(value))
  }
  if (request.url === "/api/v2/mcp/device-code") {
    const device = randomBytes(16).toString("hex")
    const user = `SMK${deviceCodes.size}`
    deviceCodes.set(device, { user, approved: false })
    return json(200, {
      device_code: device,
      user_code: user,
      verification_url: "https://assistant.heyditto.ai/device",
      expires_in: 600,
      interval: 1,
    })
  }
  if (request.url === "/test/approve") {
    for (const entry of deviceCodes.values())
      if (entry.user === input.user_code) entry.approved = tokenFor
    return json(200, { ok: true })
  }
  if (request.url === "/api/v2/mcp/device-token") {
    const entry = deviceCodes.get(input.device_code)
    if (!entry) return json(400, { error: "expired_token" })
    return json(
      200,
      entry.approved
        ? { access_token: entry.approved }
        : { error: "authorization_pending" }
    )
  }
  return json(404, { error: "not_found" })
})
const relay = new WebSocketServer({ noServer: true })
api.on("upgrade", (request, socket, head) => {
  if (request.url !== "/api/v5/hosts/ws") return socket.destroy()
  relay.handleUpgrade(request, socket, head, (client) => {
    const entry = { auth: request.headers.authorization, client, closed: false }
    relayConnections.push(entry)
    client.on("close", () => (entry.closed = true))
    client.once("message", () =>
      client.send(
        JSON.stringify({
          type: "welcome",
          hostId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          pairedHostIds: [],
          heartbeatSeconds: 30,
        })
      )
    )
  })
})

const listen = (server, host) =>
  new Promise((done) =>
    server.listen(0, host, () => done(server.address().port))
  )
const appPort = await listen(app, "127.0.0.1")
const apiPort = await listen(api, "127.0.0.1")
pageOrigin = `http://localhost:${appPort}`

// ------------------------------------------------------------ launching

const profile = mkdtempSync(join(tmpdir(), "ditto-identity-smoke-"))
const project = join(profile, "project")
mkdirSync(project)
execFileSync("git", ["init", "-q", project])
writeFileSync(join(project, "README.md"), "identity smoke project\n")

async function launch() {
  const env = {
    ...process.env,
    DITTO_DESKTOP_ENABLE_SMOKE_HOOKS: "true",
    DITTO_DESKTOP_URL: `${pageOrigin}/`,
    DITTO_DESKTOP_API_BASE: `http://127.0.0.1:${apiPort}`,
    DITTO_DESKTOP_USER_DATA_DIR: join(profile, "user-data"),
    DITTO_DESKTOP_EXTERNAL_OPEN_LOG_PATH: join(profile, "external-open.jsonl"),
    DITTO_DESKTOP_SMOKE_WORKSPACE: project,
    DITTO_DESKTOP_SMOKE_PASSKEY_CHOICE: "first",
    ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
  }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(
    executable ?? require("electron"),
    [
      "--remote-debugging-port=0",
      // Keeps safeStorage off the person's login keychain.
      "--use-mock-keychain",
      ...(executable ? [] : [mainEntry]),
      `--user-data-dir=${join(profile, "user-data")}`,
    ],
    { env, stdio: ["ignore", "pipe", "pipe"] }
  )
  const devtools = await new Promise((done, fail) => {
    let stderr = ""
    const timer = setTimeout(
      () => fail(new Error(`No DevTools URL\n${stderr}`)),
      30_000
    )
    child.stderr.on("data", (chunk) => {
      stderr += chunk
      const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/)
      if (match) {
        clearTimeout(timer)
        done(match[1])
      }
    })
    child.on("exit", (code) =>
      fail(new Error(`Electron exited ${code}\n${stderr}`))
    )
  })
  const url = new URL(devtools)
  const browser = await chromium.connectOverCDP(`http://${url.host}`, {
    timeout: 30_000,
  })
  let target
  for (let i = 0; i < 200 && !target; i++) {
    target = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => candidate.url().startsWith(pageOrigin))
    if (!target) await new Promise((done) => setTimeout(done, 100))
  }
  assert(target, "app window did not open")
  await target.waitForFunction(() => document.body.dataset.loaded === "true")
  const close = async () => {
    const exited = new Promise((done) => child.once("exit", done))
    await browser.close().catch(() => {})
    child.kill("SIGTERM")
    await Promise.race([
      exited,
      new Promise((done) => setTimeout(done, 10_000)),
    ])
    if (child.exitCode === null) child.kill("SIGKILL")
  }
  return { page: target, close }
}

const call = (page, method, ...args) =>
  page.evaluate(
    async ([name, values]) => {
      const result = await window.dittoDesktop.identity[name](...values)
      return result
    },
    [method, args]
  )
const value = async (page, method, ...args) => {
  const result = await call(page, method, ...args)
  assert(result?.ok, `${method} failed: ${JSON.stringify(result)}`)
  return result.value
}
const waitFor = async (check, label, timeout = 15_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error(`Timed out: ${label}`)
}

let session
try {
  session = await launch()
  const { page } = session

  // ------------------------------------------------------------ passkeys
  const capability = await page.evaluate(async () => ({
    secureContext: window.isSecureContext,
    publicKeyCredential: typeof PublicKeyCredential === "function",
    platformAuthenticator:
      typeof PublicKeyCredential === "function"
        ? await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
        : null,
    conditionalMediation:
      typeof PublicKeyCredential?.isConditionalMediationAvailable === "function"
        ? await PublicKeyCredential.isConditionalMediationAvailable()
        : null,
  }))
  assert(capability.secureContext && capability.publicKeyCredential)
  record(
    "WebAuthn API present in the shell",
    `platform authenticator available without a virtual one: ${capability.platformAuthenticator}; conditional UI: ${capability.conditionalMediation}`
  )

  const cdp = await page.context().newCDPSession(page)
  await cdp.send("WebAuthn.enable", { enableUI: false })
  const { authenticatorId } = await cdp.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    }
  )
  const passkey = await page.evaluate(async () => {
    const b64 = (buffer) =>
      btoa(String.fromCharCode(...new Uint8Array(buffer)))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/, "")
    const unb64 = (text) =>
      Uint8Array.from(
        atob(text.replaceAll("-", "+").replaceAll("_", "/")),
        (c) => c.charCodeAt(0)
      )
    const challenge = async () =>
      unb64(
        (await (await fetch("/webauthn/challenge", { method: "POST" })).json())
          .challenge
      )
    const post = async (path, body) =>
      (await fetch(path, { method: "POST", body: JSON.stringify(body) })).json()
    const stage = async (name, work) => {
      try {
        return await work()
      } catch (error) {
        throw new Error(`${name}: ${error.name} ${error.message}`)
      }
    }
    const createChallenge = await challenge()
    const created = await stage("create", () =>
      navigator.credentials.create({
        publicKey: {
          rp: { id: "localhost", name: "Ditto smoke" },
          user: {
            id: crypto.getRandomValues(new Uint8Array(16)),
            name: "smoke@example.test",
            displayName: "Smoke",
          },
          challenge: createChallenge,
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: {
            authenticatorAttachment: "platform",
            residentKey: "required",
            userVerification: "required",
          },
          attestation: "none",
        },
      })
    )
    const registered = await post("/webauthn/register", {
      clientDataJSON: b64(created.response.clientDataJSON),
      attestationObject: b64(created.response.attestationObject),
    })
    const getChallenge = await challenge()
    const asserted = await stage("get", () =>
      navigator.credentials.get({
        publicKey: {
          challenge: getChallenge,
          rpId: "localhost",
          userVerification: "required",
        },
      })
    )
    const login = await post("/webauthn/login", {
      rawId: b64(asserted.rawId),
      clientDataJSON: b64(asserted.response.clientDataJSON),
      authenticatorData: b64(asserted.response.authenticatorData),
      signature: b64(asserted.response.signature),
    })
    let foreignRp = "allowed"
    try {
      await navigator.credentials.create({
        publicKey: {
          rp: { id: "heyditto.ai", name: "wrong rp" },
          user: { id: new Uint8Array(16), name: "x", displayName: "x" },
          challenge: new Uint8Array(32),
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        },
      })
    } catch (error) {
      foreignRp = error.name
    }
    return { registered, login, foreignRp }
  })
  assert.deepEqual(passkey.registered, { registered: true })
  assert.deepEqual(passkey.login, { verified: true })
  assert.equal(passkey.foreignRp, "SecurityError")
  record(
    "passkey registration and sign-in verified server-side",
    "rpId=localhost, ES256, UP+UV"
  )
  record("a passkey for another relying party is refused", "SecurityError")
  await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId })

  // ------------------------------------------------------ account link
  const before = await value(page, "setActiveAccount", "smoke-user-a")
  assert.equal(before.linked, false)
  const started = await value(page, "startLink")
  assert(started.link?.userCode)
  await fetch(`http://127.0.0.1:${apiPort}/test/approve`, {
    method: "POST",
    body: JSON.stringify({ user_code: started.link.userCode }),
  })
  let poll
  await waitFor(
    async () => (poll = await value(page, "pollLink")).kind === "linked",
    "link"
  )
  const linked = await value(page, "status")
  assert.equal(linked.linked, true)
  const vaultDir = join(profile, "user-data", "desktop-identity", "accounts")
  const scopes = readdirSync(vaultDir)
  assert.equal(scopes.length, 1)
  const stored = readFileSync(join(vaultDir, scopes[0], "account.json"), "utf8")
  assert(!stored.includes(KEY_A), "key stored in plain text")
  record("device-code link stored an encrypted, account-scoped key")

  await value(page, "startDevices")
  await waitFor(() => relayConnections.length === 1, "relay connection")
  assert.equal(relayConnections[0].auth, `Bearer ${KEY_A}`)
  await waitFor(
    async () => (await value(page, "devicesStatus")).online,
    "online"
  )
  record(
    "device network connected with the linked key over ws (bundled into devices.cjs when packaged)"
  )

  const plan = await value(page, "teleportPlan").catch((error) => ({
    error: String(error),
  }))
  const local = await page.evaluate(() =>
    window.dittoDesktop.local.chooseWorkspace()
  )
  assert(local.ok)
  const teleport = await value(page, "teleportPlan")
  assert.equal(teleport.root, local.value.workspace)
  record(
    "Teleport plan ran through the bundled CLI",
    `before project: ${plan.error ? "refused" : "?"}`
  )

  // Switching accounts stops the first account's connection and shows no link.
  const other = await value(page, "setActiveAccount", "smoke-user-b")
  assert.equal(other.linked, false)
  await waitFor(() => relayConnections[0].closed, "relay closed on switch")
  record("account switch closed the previous account's device connection")

  const pageText = await page.evaluate(() =>
    JSON.stringify({
      body: document.body.innerHTML,
      storage: { ...localStorage },
      session: { ...sessionStorage },
    })
  )
  assert(!pageText.includes(KEY_A) && !pageText.includes("ditto_mcp_"))
  const everyResult = JSON.stringify([before, started, poll, linked, other])
  assert(!everyResult.includes("ditto_mcp_"))
  record("no key reached the renderer, DOM or web storage")

  await value(page, "setActiveAccount", "smoke-user-a")
  assert.equal((await value(page, "status")).linked, true)
  await waitFor(
    () => relayConnections.length === 2,
    "relay reconnect for the enabled account"
  )
  const signedOut = await value(page, "signOut", "smoke-user-a")
  assert.equal(signedOut.linked, false)
  assert.equal(readdirSync(vaultDir).length, 0)
  record("sign-out removed the account's key and storage")

  const refused = await call(page, "teleportPush", "not-a-boolean")
  assert.equal(refused.ok, false)
  record("malformed operations are refused", refused.code)

  // --------------------------------------- project persistence across restart
  await session.close()
  session = await launch()
  let status = await session.page.evaluate(() =>
    window.dittoDesktop.local.status()
  )
  assert.equal(status.value.workspace, local.value.workspace)
  record("selected project survived a full app restart")

  await session.close()
  rmSync(project, { recursive: true })
  mkdirSync(project)
  session = await launch()
  status = await session.page.evaluate(() => window.dittoDesktop.local.status())
  assert.equal(status.value.workspace, null)
  assert.equal(status.value.workspaceReplaced, true)
  record("a replaced project folder was not reused after restart")

  writeFileSync(
    join(profile, "identity-smoke.json"),
    JSON.stringify(
      { executable: executable ?? "electron dist", capability, results },
      null,
      2
    )
  )
  console.log(`\n${results.length} identity smoke checks passed.`)
  console.log(JSON.stringify({ capability }, null, 2))
} finally {
  await session?.close()
  app.close()
  api.close()
  relay.close()
  rmSync(profile, { recursive: true, force: true })
}

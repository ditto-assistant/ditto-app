// Ditto Edge (SN-481): the edge/v1 port against the reference's conformance
// vectors, and the node and its desktop host against an in-process fake
// Platform on 127.0.0.1. Nothing here reaches a real server.
const test = require("node:test")
const assert = require("node:assert/strict")
const crypto = require("node:crypto")
const fs = require("node:fs")
const http = require("node:http")
const os = require("node:os")
const path = require("node:path")
const util = require("node:util")
const edge = require("../src/edge-protocol.cjs")
const {
  createEdgeNodeHost,
  OPERATIONS,
  SETTINGS_FILE,
  DEFAULT_QUOTA_BYTES,
} = require("../edge-node.cjs")

// Copied byte for byte from ditto-subnet
// packages/ditto-edge-protocol/testdata/conformance_v1.json.
const VECTORS = require("./fixtures/edge-conformance_v1.json")

// -- independent primitives (never the code under test) -----------------------

const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex")
const sha256Hex = (data) =>
  crypto.createHash("sha256").update(data).digest("hex")
const publicKeyOf = (hex) =>
  crypto.createPublicKey({
    key: Buffer.concat([SPKI_ED25519, Buffer.from(hex, "hex")]),
    format: "der",
    type: "spki",
  })
const nodeIdOf = (publicKeyHex) =>
  `edn_${sha256Hex(Buffer.from(publicKeyHex, "hex")).slice(0, 32)}`

/** The vectors' object generator: sha256(`${label}:${counter}`) blocks. */
function generated(label, size) {
  const blocks = []
  let length = 0
  for (let counter = 0; length < size; counter++) {
    const block = crypto
      .createHash("sha256")
      .update(`${label}:${counter}`)
      .digest()
    blocks.push(block)
    length += block.length
  }
  return Buffer.concat(blocks).subarray(0, size)
}

function object(label, size) {
  const data = generated(label, size)
  return { digest: sha256Hex(data), data }
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-edge-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function fakeClock(startSeconds = 1_763_000_000) {
  let ms = startSeconds * 1000
  return {
    now: () => ms,
    seconds: () => ms / 1000,
    advance: (deltaMs) => {
      ms += deltaMs
    },
    set: (seconds) => {
      ms = seconds * 1000
    },
  }
}

// -- conformance vectors ------------------------------------------------------

test("conformance: the vector file has exactly the categories checked here", () => {
  assert.equal(VECTORS.protocol, edge.PROTOCOL)
  assert.deepEqual(Object.keys(VECTORS).sort(), [
    "bindings",
    "generated_by",
    "keys",
    "ledger",
    "possession",
    "protocol",
    "requests",
  ])
})

test("conformance keys: seeds derive the same public keys and node ids", () => {
  assert.ok(VECTORS.keys.length > 0)
  for (const row of VECTORS.keys) {
    const key = edge.DeviceKey.fromSeed(Buffer.from(row.seed_hex, "hex"))
    assert.equal(key.publicKeyHex, row.public_key_hex)
    assert.equal(key.nodeId, row.node_id)
    assert.equal(edge.nodeIdFor(row.public_key_hex), row.node_id)
    assert.equal(nodeIdOf(row.public_key_hex), row.node_id)
  }
})

test("conformance requests: canonical bytes and Ed25519 signatures match exactly", () => {
  assert.ok(VECTORS.requests.length > 0)
  for (const row of VECTORS.requests) {
    const key = edge.DeviceKey.fromSeed(Buffer.from(row.seed_hex, "hex"))
    assert.equal(key.nodeId, row.node_id)
    const body = Buffer.from(row.body_utf8, "utf8")
    assert.equal(sha256Hex(body), row.body_sha256)
    const canonical = edge.canonicalRequest({
      method: row.method,
      path: row.path,
      timestamp: row.timestamp,
      nonceHex: row.nonce_hex,
      body,
    })
    assert.equal(canonical.toString("ascii"), row.canonical_utf8)
    const signed = key.signRequest({
      method: row.method,
      path: row.path,
      body,
      timestamp: row.timestamp,
      nonceHex: row.nonce_hex,
    })
    assert.equal(signed.signatureHex, row.signature_hex)
    assert.deepEqual(edge.signedHeaders(signed), {
      "X-Ditto-Edge-Node": row.node_id,
      "X-Ditto-Edge-Timestamp": String(row.timestamp),
      "X-Ditto-Edge-Nonce": row.nonce_hex,
      "X-Ditto-Edge-Signature": row.signature_hex,
    })
    assert.ok(
      crypto.verify(
        null,
        Buffer.from(row.canonical_utf8, "ascii"),
        publicKeyOf(key.publicKeyHex),
        Buffer.from(row.signature_hex, "hex")
      )
    )
  }
})

test("conformance possession: proofs match, from the store through the node too", async () => {
  assert.ok(VECTORS.possession.length > 0)
  for (const row of VECTORS.possession) {
    const data = generated(row.label, row.size)
    assert.equal(sha256Hex(data), row.data_sha256)
    assert.equal(edge.digestOf(data), row.data_sha256)
    const proof = edge.possessionProof({
      nonceHex: row.nonce_hex,
      data,
      offset: row.offset,
      length: row.length,
    })
    assert.equal(proof, row.proof_hex)
    // The answer a node sends for the same challenge, read from its store.
    const store = new MemoryStore()
    await store.put(row.data_sha256, data)
    const node = new edge.EdgeNode({ transport: {}, store, config: {} })
    assert.deepEqual(
      await node.answerFor({
        challenge_id: "0f".repeat(16),
        kind: "possession",
        digest: row.data_sha256,
        nonce_hex: row.nonce_hex,
        offset: row.offset,
        length: row.length,
        deadline_at: 0,
      }),
      { outcome: "proof", proof_hex: row.proof_hex }
    )
  }
})

test("conformance bindings: the hotkey binding message matches", () => {
  assert.ok(VECTORS.bindings.length > 0)
  for (const row of VECTORS.bindings) {
    assert.equal(
      edge
        .bindingMessage({
          nodeId: row.node_id,
          hotkeySs58: row.hotkey_ss58,
          issuedAt: row.issued_at,
        })
        .toString("ascii"),
      row.message_utf8
    )
  }
  assert.throws(
    () =>
      edge.bindingMessage({ nodeId: "node", hotkeySs58: "5Abc", issuedAt: 9 }),
    edge.SignatureError
  )
  assert.throws(
    () =>
      edge.bindingMessage({
        nodeId: `edn_${"0".repeat(32)}`,
        hotkeySs58: "5A:bc",
        issuedAt: 9,
      }),
    edge.SignatureError
  )
  assert.throws(
    () =>
      edge.bindingMessage({
        nodeId: `edn_${"0".repeat(32)}`,
        hotkeySs58: "5Äbc",
        issuedAt: 9,
      }),
    /ascii/
  )
})

test("conformance ledger: every window row and hypothetical share matches", () => {
  assert.ok(VECTORS.ledger.length > 0)
  const units = new Map()
  for (const row of VECTORS.ledger) {
    const score = edge.scoreWindow({
      observations: row.observations,
      holds: row.holds,
      windowStart: row.window_start,
      windowEnd: row.window_end,
      params: row.params,
    })
    assert.deepEqual(score, row.expected, row.name)
    units.set(row.name, score.verified_units)
  }
  const shares = edge.hypotheticalShares(units)
  for (const row of VECTORS.ledger)
    assert.equal(
      shares.get(row.name),
      row.expected_hypothetical_share,
      row.name
    )
  assert.throws(
    () =>
      edge.scoreWindow({
        observations: [{ purpose: "revoked", outcome: "passed" }],
        holds: [],
        windowStart: 0,
        windowEnd: 3600,
        params: { min_challenges: 1, availability_floor: 0.8 },
      }),
    /cannot end/
  )
})

test("Python's rounding and summation are reproduced, ties and all", () => {
  // Exact ties at the ninth decimal round half to even, as round() does.
  assert.equal(edge.pythonRound(1 / 1024), 0.000976562)
  assert.equal(edge.pythonRound(3 / 1024), 0.002929688)
  assert.equal(edge.pythonRound(5 / 6), 0.833333333)
  assert.equal(edge.pythonRound(2.675, 2), 2.67)
  assert.equal(edge.pythonRound(2.5, 0), 2)
  assert.equal(edge.pythonSum(Array(10).fill(0.1)), 1)
  assert.equal(edge.pythonSum([1e16, 1, -1e16]), 1)
  assert.equal(edge.pythonSum([]), 0)
})

// -- signing ------------------------------------------------------------------

test("canonical requests refuse relative, query-carrying or malformed input", () => {
  const nonceHex = "ab".repeat(16)
  for (const bad of [
    "api/v1/edge/poll",
    "/api/v1/edge/poll?x=1",
    "/api/v1/edge poll",
    "",
  ])
    assert.throws(
      () =>
        edge.canonicalRequest({
          method: "GET",
          path: bad,
          timestamp: 1,
          nonceHex,
          body: "",
        }),
      edge.SignatureError
    )
  assert.throws(
    () =>
      edge.canonicalRequest({
        method: "GET",
        path: "/x",
        timestamp: 1,
        nonceHex: "AB".repeat(16),
      }),
    edge.SignatureError
  )
  assert.throws(
    () =>
      edge.canonicalRequest({
        method: "GET",
        path: "/x",
        timestamp: -1,
        nonceHex,
      }),
    edge.SignatureError
  )
  assert.deepEqual(
    edge
      .canonicalRequest({
        method: "post",
        path: "/api/v1/edge/poll",
        timestamp: 7,
        nonceHex,
        body: "hello",
      })
      .toString("ascii")
      .split("\n"),
    [
      "ditto-edge-request:v1",
      "POST",
      "/api/v1/edge/poll",
      "7",
      nonceHex,
      sha256Hex("hello"),
    ]
  )
})

test("the device key file is a private hex seed that reloads as the same node", (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, "edge", "device.key")
  const created = edge.DeviceKey.loadOrCreate(file)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.match(fs.readFileSync(file, "ascii"), /^[0-9a-f]{64}\n$/)
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["device.key"])
  assert.equal(edge.DeviceKey.loadOrCreate(file).nodeId, created.nodeId)
  // The seed never shows up when a key is logged or serialized.
  const seed = fs.readFileSync(file, "ascii").trim()
  assert.ok(
    !util.inspect(created, { showHidden: true, depth: 5 }).includes(seed)
  )
  assert.ok(!JSON.stringify(created).includes(seed))
  fs.writeFileSync(file, "not a key\n")
  assert.throws(() => edge.DeviceKey.loadOrCreate(file), edge.SignatureError)
  fs.writeFileSync(file, Buffer.from([0xff, 0xfe, 0x20]))
  assert.throws(() => edge.DeviceKey.load(file), edge.SignatureError)
  assert.throws(
    () => edge.DeviceKey.fromSeed(Buffer.from("short")),
    edge.SignatureError
  )
})

// -- wire ---------------------------------------------------------------------

const LIMITS = Object.freeze({
  mode: "shadow",
  poll_interval_seconds: 30,
  lease_seconds: 900,
  max_object_bytes: 10 * edge.MIB,
  node_quota_cap_bytes: 4 * edge.GIB,
  challenge_deadline_seconds: 60,
})
const DIGEST = "ab".repeat(32)

function challengeFixture(overrides = {}) {
  return {
    challenge_id: "0f".repeat(16),
    kind: "possession",
    digest: DIGEST,
    nonce_hex: "aa".repeat(32),
    offset: 0,
    length: 1,
    deadline_at: 1,
    ...overrides,
  }
}

function pollFixture(overrides = {}) {
  return {
    server_time: 1,
    window_index: 1,
    status: "active",
    limits: LIMITS,
    assignments: [],
    revocations: [],
    challenges: [],
    next_poll_seconds: 30,
    ...overrides,
  }
}

test("poll responses are bounded and checked like the reference models", () => {
  const atLimit = Array(edge.MAX_CHALLENGES_PER_POLL).fill(challengeFixture())
  assert.equal(
    edge.parsePollResponse(pollFixture({ challenges: atLimit })).challenges
      .length,
    128
  )
  assert.throws(
    () =>
      edge.parsePollResponse(
        pollFixture({ challenges: [...atLimit, challengeFixture()] })
      ),
    edge.WireError
  )
  // Unknown fields are ignored for forward compatibility.
  const extra = edge.parsePollResponse({ ...pollFixture(), future: [1] })
  assert.equal(extra.future, undefined)
  const assignment = {
    digest: DIGEST,
    size_bytes: 10,
    media_type: "text/html",
    lease_expires_at: 1,
  }
  assert.ok(edge.parsePollResponse(pollFixture({ assignments: [assignment] })))
  for (const bad of [
    { ...assignment, media_type: "application/x-sh" },
    { ...assignment, digest: "AB".repeat(32) },
    { ...assignment, size_bytes: edge.MAX_OBJECT_BYTES_CEILING + 1 },
    { ...assignment, size_bytes: 0 },
  ])
    assert.throws(
      () => edge.parsePollResponse(pollFixture({ assignments: [bad] })),
      edge.WireError
    )
  assert.throws(
    () =>
      edge.parsePollResponse(
        pollFixture({ limits: { ...LIMITS, mode: "enforce" } })
      ),
    edge.WireError
  )
  assert.throws(
    () => edge.parseChallenge(challengeFixture({ nonce_hex: null }), "c"),
    /nonce/
  )
  assert.throws(
    () =>
      edge.parseChallenge(
        challengeFixture({ length: edge.MAX_POSSESSION_RANGE + 1 }),
        "c"
      ),
    /possession range/
  )
  assert.throws(() =>
    edge.parseChallenge(challengeFixture({ challenge_id: "not-hex" }), "c")
  )
  assert.equal(
    edge.parseChallenge(
      challengeFixture({
        kind: "retrieval",
        nonce_hex: undefined,
        length: edge.MAX_RETRIEVAL_RANGE,
      }),
      "c"
    ).nonce_hex,
    null
  )
  assert.equal(
    edge.parseNodeStatusResponse({
      node_id: `edn_${"0".repeat(32)}`,
      status: "active",
      mode: "shadow",
      held_objects: 0,
      held_bytes: 0,
    }).payouts,
    "none"
  )
})

// -- store --------------------------------------------------------------------

/** The reference's in-memory store, for node tests that need no disk. */
class MemoryStore {
  constructor() {
    this.objects = new Map()
  }
  async has(digest) {
    return this.objects.has(digest)
  }
  async read(digest) {
    return this.objects.get(digest) ?? null
  }
  async put(digest, data) {
    edge.checkObject(digest, data)
    this.objects.set(digest, Buffer.from(data))
  }
  async delete(digest) {
    return this.objects.delete(digest)
  }
  async digests() {
    return new Set(this.objects.keys())
  }
  async usedBytes() {
    let bytes = 0
    for (const data of this.objects.values()) bytes += data.length
    return bytes
  }
}

test("the directory store keeps private, verified objects and ignores everything else", async (t) => {
  const root = path.join(tempDir(t), "objects")
  const store = await edge.DirectoryStore.open(root)
  const { digest, data } = object("store", 1000)
  assert.equal(await store.has(digest), false)
  await assert.rejects(
    store.put(digest, Buffer.concat([data, Buffer.from("!")])),
    edge.StoreError
  )
  await assert.rejects(store.put("not-a-digest", data), edge.StoreError)
  await store.put(digest, data)
  const file = path.join(store.root, digest.slice(0, 2), digest)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(
    fs.readdirSync(path.dirname(file)),
    [digest],
    "no temporary is left behind"
  )
  assert.deepEqual(await store.read(digest), data)
  assert.deepEqual([...(await store.digests())], [digest])
  assert.equal(await store.usedBytes(), 1000)
  fs.writeFileSync(path.join(store.root, "notes.txt"), "not an object")
  fs.writeFileSync(path.join(store.root, digest.slice(0, 2), "junk"), "x")
  assert.deepEqual([...(await store.digests())], [digest])
  assert.equal(await store.delete(digest), true)
  assert.equal(await store.delete(digest), false)
  assert.equal(await store.read(digest), null)
  await store.put(digest, data)
  await store.wipe()
  assert.equal((await store.digests()).size, 0)
})

test("reopening the store sweeps only stale fill temporaries", async (t) => {
  const root = path.join(tempDir(t), "objects")
  const store = await edge.DirectoryStore.open(root)
  const { digest, data } = object("sweep", 64)
  await store.put(digest, data)
  const shard = path.join(store.root, digest.slice(0, 2))
  const crashed = path.join(shard, ".fill-crashed")
  const inFlight = path.join(shard, ".fill-in-flight")
  fs.writeFileSync(crashed, "x".repeat(10))
  fs.writeFileSync(inFlight, "y".repeat(10))
  const old = new Date(Date.now() - 2 * 3600 * 1000)
  fs.utimesSync(crashed, old, old)
  const reopened = await edge.DirectoryStore.open(root)
  assert.equal(fs.existsSync(crashed), false)
  assert.equal(fs.existsSync(inFlight), true)
  assert.deepEqual(await reopened.read(digest), data)
})

// -- a fake Platform on 127.0.0.1 ---------------------------------------------

function json(response, status, body) {
  const data = Buffer.from(JSON.stringify(body))
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": data.length,
  })
  response.end(data)
}

/**
 * Platform's edge/v1 routes over real HTTP. Every request is authenticated
 * with independent Ed25519 checks (signature, node id, skew, single-use nonce);
 * a failed check is recorded and answered 401. `lane = "off"` answers every
 * route but status and leave with 503 / 6001, as Platform does.
 */
async function fakePlatform(t, { clock, lane = "shadow" } = {}) {
  const P = edge.PATHS
  const platform = {
    lane,
    keys: new Map(),
    objects: new Map(),
    /** Digests served with one byte flipped, or with a byte too many. */
    tampered: new Set(),
    padded: new Set(),
    requests: [],
    rejected: [],
    enrolls: [],
    polls: [],
    fills: [],
    acks: [],
    answers: [],
    leaves: [],
    failNext: [],
    nonces: new Set(),
    serverTime: () => Math.floor(clock.seconds()),
    /** Replaced per test: what each poll returns besides the fixed fields. */
    onPoll: () => ({}),
  }
  platform.add = (label, size) => {
    const entry = {
      ...object(label, size),
      mediaType: "application/octet-stream",
    }
    platform.objects.set(entry.digest, entry)
    return entry
  }
  platform.assignment = (digest, leaseSeconds = 900) => ({
    digest,
    size_bytes: platform.objects.get(digest)?.data.length ?? 1,
    media_type: "application/octet-stream",
    lease_expires_at: platform.serverTime() + leaseSeconds,
  })

  function authenticate(request, requestPath, body) {
    const nodeId = request.headers["x-ditto-edge-node"] ?? ""
    const timestamp = Number(request.headers["x-ditto-edge-timestamp"])
    const nonce = request.headers["x-ditto-edge-nonce"] ?? ""
    const signature = request.headers["x-ditto-edge-signature"] ?? ""
    let publicKeyHex = platform.keys.get(nodeId)
    if (!publicKeyHex && requestPath === P.ENROLL) {
      publicKeyHex = JSON.parse(body.toString("utf8")).public_key_hex
      if (nodeIdOf(publicKeyHex) !== nodeId)
        throw new Error("node id does not match its key")
    }
    if (!publicKeyHex) throw new Error("unknown node")
    if (
      !Number.isSafeInteger(timestamp) ||
      Math.abs(platform.serverTime() - timestamp) > 120
    )
      throw new Error("timestamp outside the allowed skew")
    if (
      !/^[0-9a-f]{32}$/.test(nonce) ||
      platform.nonces.has(`${nodeId}:${nonce}`)
    )
      throw new Error("nonce malformed or replayed")
    platform.nonces.add(`${nodeId}:${nonce}`)
    const canonical = [
      "ditto-edge-request:v1",
      request.method,
      requestPath,
      String(timestamp),
      nonce,
      sha256Hex(body),
    ].join("\n")
    if (
      !/^[0-9a-f]{128}$/.test(signature) ||
      !crypto.verify(
        null,
        Buffer.from(canonical),
        publicKeyOf(publicKeyHex),
        Buffer.from(signature, "hex")
      )
    )
      throw new Error("signature does not verify")
    return { nodeId, publicKeyHex }
  }

  const server = http.createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const requestPath = new URL(request.url, "http://fixture").pathname
    platform.requests.push({
      method: request.method,
      path: requestPath,
      at: platform.serverTime(),
    })
    if (
      platform.lane !== "shadow" &&
      requestPath !== P.STATUS &&
      requestPath !== P.LEAVE
    )
      return json(response, 503, {
        error_code: 6001,
        message: "the edge lane is off",
        request_id: "fixture",
      })
    let auth
    try {
      auth = authenticate(request, requestPath, body)
    } catch (error) {
      platform.rejected.push(error.message)
      return json(response, 401, {
        error_code: 6000,
        message: error.message,
        request_id: "fixture",
      })
    }
    const injected = platform.failNext.shift()
    if (injected) return json(response, injected.status, injected.body ?? {})
    const parsed = body.length ? JSON.parse(body.toString("utf8")) : null
    if (request.method === "POST" && requestPath === P.ENROLL) {
      platform.keys.set(auth.nodeId, auth.publicKeyHex)
      platform.enrolls.push({ nodeId: auth.nodeId, request: parsed })
      return json(response, 200, {
        node_id: auth.nodeId,
        status: "active",
        limits: LIMITS,
        server_time: platform.serverTime(),
      })
    }
    if (request.method === "POST" && requestPath === P.POLL) {
      platform.polls.push(parsed)
      return json(response, 200, {
        server_time: platform.serverTime(),
        window_index: Math.floor(platform.serverTime() / 3600),
        status: "active",
        limits: LIMITS,
        assignments: [],
        revocations: [],
        challenges: [],
        next_poll_seconds: 30,
        ...platform.onPoll(platform.polls.length, parsed),
      })
    }
    if (
      request.method === "GET" &&
      requestPath.startsWith(`${P.PREFIX}/objects/`)
    ) {
      const digest = requestPath.split("/").at(-1)
      const entry = platform.objects.get(digest)
      if (!entry)
        return json(response, 404, {
          error_code: 6004,
          message: "not assigned",
        })
      platform.fills.push({ digest, poll: platform.polls.length })
      let data = Buffer.from(entry.data)
      if (platform.tampered.has(digest)) data[0] ^= 0xff
      if (platform.padded.has(digest))
        data = Buffer.concat([data, Buffer.from("!")])
      response.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Length": data.length,
      })
      return response.end(data)
    }
    if (request.method === "POST" && requestPath === P.ACK) {
      platform.acks.push(parsed)
      return json(response, 200, {
        accepted: parsed.held.length + parsed.released.length,
        ignored: 0,
      })
    }
    if (
      request.method === "POST" &&
      requestPath.startsWith(`${P.PREFIX}/challenges/`)
    ) {
      platform.answers.push({
        challengeId: requestPath.split("/").at(-1),
        answer: parsed,
        body: body.toString("utf8"),
      })
      return json(response, 200, { received: true })
    }
    if (request.method === "POST" && requestPath === P.LEAVE) {
      platform.leaves.push({ nodeId: auth.nodeId, reason: parsed?.reason })
      response.writeHead(204)
      return response.end()
    }
    return json(response, 404, { error_code: 404, message: "no such route" })
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  platform.url = `http://127.0.0.1:${server.address().port}`
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(resolve)
      })
  )
  return platform
}

function possession(digest, { offset = 0, length, deadline = 60 }, platform) {
  return {
    challenge_id: crypto.randomBytes(16).toString("hex"),
    kind: "possession",
    digest,
    nonce_hex: crypto.randomBytes(32).toString("hex"),
    offset,
    length,
    deadline_at: platform.serverTime() + deadline,
  }
}

function retrieval(digest, { offset = 0, length }, platform) {
  return {
    challenge_id: crypto.randomBytes(16).toString("hex"),
    kind: "retrieval",
    digest,
    offset,
    length,
    deadline_at: platform.serverTime() + 60,
  }
}

async function enrolledNode(
  t,
  platform,
  clock,
  { quotaBytes = edge.GIB } = {}
) {
  const dir = tempDir(t)
  const key = edge.DeviceKey.generate()
  const store = await edge.DirectoryStore.open(path.join(dir, "objects"))
  const transport = new edge.HttpTransport({
    apiUrl: platform.url,
    key,
    clock: clock.seconds,
  })
  const warnings = []
  const node = new edge.EdgeNode({
    transport,
    store,
    clock: clock.seconds,
    warn: (message) => warnings.push(message),
    config: {
      publicKeyHex: key.publicKeyHex,
      quotaBytes,
      client: { name: "edge-node-test", version: "1" },
      platform: { os: "Darwin", arch: "arm64" },
    },
  })
  const enrolled = await node.enroll()
  assert.equal(enrolled.node_id, key.nodeId)
  return { node, store, key, warnings }
}

// -- the node against the fake Platform ---------------------------------------

test("fills are verified by size and SHA-256; bytes that do not verify are dropped", async (t) => {
  const clock = fakeClock()
  const platform = await fakePlatform(t, { clock })
  const good = platform.add("good", 1000)
  const tampered = platform.add("tampered", 1000)
  const padded = platform.add("padded", 1000)
  platform.tampered.add(tampered.digest)
  platform.padded.add(padded.digest)
  platform.onPoll = () => ({
    assignments: [good, tampered, padded].map(({ digest }) =>
      platform.assignment(digest)
    ),
  })
  const { node, store, warnings } = await enrolledNode(t, platform, clock)
  assert.deepEqual(platform.polls, [])

  const report = await node.step()
  assert.deepEqual(report.filled, [good.digest])
  assert.equal(report.rejectedFills, 2)
  assert.deepEqual([...(await store.digests())], [good.digest])
  assert.deepEqual(await store.read(good.digest), good.data)
  assert.equal(warnings.length, 2)
  assert.deepEqual(platform.acks, [{ held: [good.digest], released: [] }])
  assert.equal(platform.polls[0].protocol, "edge/v1")
  assert.equal(platform.polls[0].free_bytes, edge.GIB)

  // Held and acknowledged: the next poll downloads nothing new for it and
  // sends no acknowledgement at all.
  clock.advance(30_000)
  await node.step()
  assert.equal(
    platform.fills.filter((fill) => fill.digest === good.digest).length,
    1
  )
  assert.equal(platform.acks.length, 1)
  assert.equal(platform.polls[1].free_bytes, edge.GIB - 1000)
  assert.deepEqual(platform.rejected, [], "every request was signed correctly")
  assert.equal(platform.enrolls[0].request.client.name, "edge-node-test")
  assert.equal(platform.enrolls[0].request.hotkey_binding, undefined)
})

test("possession and retrieval challenges are answered from disk, never by downloading", async (t) => {
  const clock = fakeClock()
  const platform = await fakePlatform(t, { clock })
  const held = platform.add("held", 100_000)
  const missing = object("never-assigned", 10)
  let challenges = []
  platform.onPoll = () => ({
    assignments: [platform.assignment(held.digest)],
    challenges,
  })
  const { node } = await enrolledNode(t, platform, clock)
  await node.step()
  assert.equal(platform.fills.length, 1)

  const prove = possession(
    held.digest,
    { offset: 1000, length: 65_536 },
    platform
  )
  const fetch = retrieval(
    held.digest,
    { offset: 99_000, length: 1000 },
    platform
  )
  const pastTheEnd = retrieval(
    held.digest,
    { offset: 99_990, length: 100 },
    platform
  )
  const notHeld = possession(missing.digest, { length: 10 }, platform)
  challenges = [prove, fetch, pastTheEnd, notHeld]
  clock.advance(30_000)
  const report = await node.step()
  assert.equal(report.answered, 4)
  assert.equal(report.refused, 2)
  assert.equal(platform.fills.length, 1, "answering downloaded nothing")
  const answers = new Map(
    platform.answers.map((entry) => [entry.challengeId, entry])
  )
  assert.deepEqual(answers.get(prove.challenge_id).answer, {
    outcome: "proof",
    proof_hex: sha256Hex(
      Buffer.concat([
        Buffer.from(prove.nonce_hex, "hex"),
        held.data.subarray(1000, 66_536),
      ])
    ),
  })
  assert.deepEqual(answers.get(fetch.challenge_id).answer, {
    outcome: "bytes",
    data_b64: held.data.subarray(99_000, 100_000).toString("base64"),
  })
  assert.deepEqual(answers.get(pastTheEnd.challenge_id).answer, {
    outcome: "refused",
    refusal: "busy",
  })
  assert.deepEqual(answers.get(notHeld.challenge_id).answer, {
    outcome: "refused",
    refusal: "not_held",
  })
  // The exact JSON the reference sends (pydantic, exclude_none).
  assert.equal(
    answers.get(notHeld.challenge_id).body,
    '{"outcome":"refused","refusal":"not_held"}'
  )

  // Platform re-sends a pending challenge until its deadline; answering it
  // again is harmless and gives the same answer.
  challenges = [prove]
  clock.advance(10_000)
  await node.step()
  const repeated = platform.answers.filter(
    (entry) => entry.challengeId === prove.challenge_id
  )
  assert.equal(repeated.length, 2)
  assert.deepEqual(repeated[1].answer, repeated[0].answer)

  // A challenge for an object assigned in the same poll is answered before
  // the fill: the node does not hold it yet, so it says so, then fills it.
  const fresh = platform.add("fresh", 5000)
  const early = possession(fresh.digest, { length: 100 }, platform)
  platform.onPoll = () => ({
    assignments: [held, fresh].map(({ digest }) => platform.assignment(digest)),
    challenges: [early],
  })
  clock.advance(10_000)
  const sameTime = await node.step()
  assert.deepEqual(platform.answers.at(-1).answer, {
    outcome: "refused",
    refusal: "not_held",
  })
  assert.deepEqual(sameTime.filled, [fresh.digest])
  assert.deepEqual(platform.rejected, [])
})

test("a revocation deletes the object and every later challenge for it is refused as revoked", async (t) => {
  const clock = fakeClock()
  const platform = await fakePlatform(t, { clock })
  const kept = platform.add("kept", 500)
  const revoked = platform.add("revoked", 500)
  const { node, store } = await enrolledNode(t, platform, clock)
  const both = () =>
    [kept, revoked].map(({ digest }) => platform.assignment(digest))

  platform.onPoll = () => ({ assignments: both() })
  await node.step()
  assert.equal((await store.digests()).size, 2)

  // Revoked and challenged in the same poll: the object is deleted first, so
  // the challenge is refused as revoked, not proved.
  const sameTime = possession(revoked.digest, { length: 100 }, platform)
  platform.onPoll = () => ({
    assignments: [platform.assignment(kept.digest)],
    revocations: [revoked.digest],
    challenges: [sameTime],
  })
  clock.advance(30_000)
  const report = await node.step()
  assert.deepEqual(report.released, [revoked.digest])
  assert.equal(await store.has(revoked.digest), false)
  assert.deepEqual(platform.answers.at(-1).answer, {
    outcome: "refused",
    refusal: "revoked",
  })
  assert.deepEqual(platform.acks.at(-1), {
    held: [],
    released: [revoked.digest],
  })

  // A confused Platform lists it again and challenges it: the only correct
  // answer is a refusal, and it is neither refilled nor leased.
  const check = possession(revoked.digest, { length: 100 }, platform)
  platform.onPoll = () => ({ assignments: both(), challenges: [check] })
  clock.advance(30_000)
  await node.step()
  assert.deepEqual(platform.answers.at(-1).answer, {
    outcome: "refused",
    refusal: "revoked",
  })
  assert.equal(
    platform.fills.filter((fill) => fill.digest === revoked.digest).length,
    1
  )
  assert.equal(await store.has(revoked.digest), false)
  assert.equal(node.leases.has(revoked.digest), false)
})

test("an assignment is acknowledged again once its lease lapsed by Platform's clock", async (t) => {
  const clock = fakeClock()
  const platform = await fakePlatform(t, { clock })
  const item = platform.add("leased", 200)
  platform.onPoll = () => ({ assignments: [platform.assignment(item.digest)] })
  const { node } = await enrolledNode(t, platform, clock)
  await node.step()
  assert.equal(platform.acks.length, 1)

  // Renewed before the lease lapsed: nothing to acknowledge.
  clock.advance(30_000)
  await node.step()
  assert.equal(platform.acks.length, 1)

  // Back after the lease lapsed: Platform opened a new span that needs a
  // fresh acknowledgement, though the bytes never left the disk.
  clock.advance(2000 * 1000)
  await node.step()
  assert.equal(platform.acks.length, 2)
  assert.deepEqual(platform.acks[1], { held: [item.digest], released: [] })
  assert.equal(platform.fills.length, 1)
})

test("a listed object is kept even when its lease is already past by the node's clock", async () => {
  const item = object("ahead", 16)
  const listing = (serverTime) =>
    pollFixture({
      server_time: serverTime,
      assignments: [
        {
          digest: item.digest,
          size_bytes: 16,
          media_type: "text/plain",
          lease_expires_at: serverTime + 900,
        },
      ],
    })
  const transport = stubTransport([listing(1000), listing(1030)])
  transport.objects.set(item.digest, item.data)
  const store = new MemoryStore()
  // This node's clock runs a lease and more ahead of Platform's.
  const node = new edge.EdgeNode({
    transport,
    store,
    config: { quotaBytes: edge.GIB },
    clock: () => 5000,
  })
  await node.step()
  const report = await node.step()
  assert.deepEqual(report.released, [])
  assert.equal(await store.has(item.digest), true)
  assert.deepEqual(transport.calls.fills, [item.digest])
})

test("objects drop out only once unlisted and past their lease", async (t) => {
  const clock = fakeClock()
  const platform = await fakePlatform(t, { clock })
  const item = platform.add("lapsing", 300)
  platform.onPoll = () => ({
    assignments: [platform.assignment(item.digest, 900)],
  })
  const { node, store } = await enrolledNode(t, platform, clock)
  await node.step()

  platform.onPoll = () => ({})
  clock.advance(300 * 1000)
  assert.deepEqual((await node.step()).released, [])
  assert.equal(await store.has(item.digest), true)

  clock.advance(601 * 1000)
  assert.deepEqual((await node.step()).released, [item.digest])
  assert.equal(await store.has(item.digest), false)
  assert.deepEqual(platform.acks.at(-1), { held: [], released: [item.digest] })
})

test("leaving tells Platform first, then wipes the cache", async (t) => {
  const clock = fakeClock()
  const platform = await fakePlatform(t, { clock })
  const item = platform.add("leave", 100)
  platform.onPoll = () => ({ assignments: [platform.assignment(item.digest)] })
  const { node, store, key } = await enrolledNode(t, platform, clock)
  await node.step()
  await node.leave("done")
  assert.deepEqual(platform.leaves, [{ nodeId: key.nodeId, reason: "done" }])
  assert.equal((await store.digests()).size, 0)
  assert.equal(node.acked.size, 0)
})

// -- the node's bookkeeping, without a network --------------------------------

function stubTransport(polls) {
  const calls = { polls: [], fills: [], acks: [], answers: [] }
  const objects = new Map()
  return {
    calls,
    objects,
    async enroll() {
      throw new Error("not used")
    },
    async poll(request) {
      calls.polls.push(request)
      return polls.shift()
    },
    async fill(digest) {
      calls.fills.push(digest)
      return objects.get(digest)
    },
    async ack(request) {
      calls.acks.push(request)
      return {
        accepted: request.held.length + request.released.length,
        ignored: 0,
      }
    },
    async answer(challengeId, answer) {
      calls.answers.push({ challengeId, answer })
      return { received: true }
    },
  }
}

test("acknowledgements carry at most 512 digests in each list", async () => {
  const items = Array.from(
    { length: edge.MAX_ASSIGNMENTS_PER_POLL },
    (_, index) => object(`many-${index}`, 8)
  )
  const lease = {
    size_bytes: 8,
    media_type: "text/plain",
    lease_expires_at: 9e9,
  }
  const revoked = items.slice(0, 600).map(({ digest }) => digest)
  const transport = stubTransport([
    pollFixture({
      assignments: items.map(({ digest }) => ({ digest, ...lease })),
    }),
    pollFixture({
      assignments: items.slice(600).map(({ digest }) => ({ digest, ...lease })),
      revocations: revoked,
    }),
  ])
  for (const item of items) transport.objects.set(item.digest, item.data)
  const node = new edge.EdgeNode({
    transport,
    store: new MemoryStore(),
    config: { quotaBytes: edge.GIB },
  })
  await node.step()
  assert.deepEqual(
    transport.calls.acks.map((ack) => [ack.held.length, ack.released.length]),
    [
      [512, 0],
      [512, 0],
    ]
  )
  await node.step()
  assert.deepEqual(
    transport.calls.acks
      .slice(2)
      .map((ack) => [ack.held.length, ack.released.length]),
    [
      [0, 512],
      [0, 88],
    ]
  )
  assert.deepEqual(
    transport.calls.acks.slice(2).flatMap((ack) => ack.released),
    [...revoked].sort()
  )
})

test("free quota follows the lane's cap and oversized objects are never downloaded", async () => {
  const small = object("small", 60)
  const large = object("large", 80)
  const limits = { ...LIMITS, node_quota_cap_bytes: 100, max_object_bytes: 70 }
  const transport = stubTransport([
    pollFixture({
      limits,
      assignments: [small, large].map(({ digest, data }) => ({
        digest,
        size_bytes: data.length,
        media_type: "text/plain",
        lease_expires_at: 9e9,
      })),
    }),
    pollFixture({ limits }),
  ])
  for (const item of [small, large])
    transport.objects.set(item.digest, item.data)
  const node = new edge.EdgeNode({
    transport,
    store: new MemoryStore(),
    config: { quotaBytes: edge.GIB },
    clock: () => 1,
  })
  const report = await node.step()
  assert.deepEqual(report.filled, [small.digest])
  assert.equal(report.rejectedFills, 1)
  assert.deepEqual(transport.calls.fills, [small.digest])
  assert.equal(transport.calls.polls[0].free_bytes, edge.GIB)
  await node.step()
  assert.equal(transport.calls.polls[1].free_bytes, 40)
})

test("free quota is read once per poll and reduced by each verified fill", async () => {
  const items = ["a", "b", "c", "d"].map((label) =>
    object(`budget-${label}`, 40)
  )
  const bad = object("budget-bad", 40)
  const limits = { ...LIMITS, node_quota_cap_bytes: 100 }
  const transport = stubTransport([
    pollFixture({
      limits,
      assignments: [bad, ...items].map(({ digest }) => ({
        digest,
        size_bytes: 40,
        media_type: "text/plain",
        lease_expires_at: 9e9,
      })),
    }),
  ])
  for (const item of items) transport.objects.set(item.digest, item.data)
  // Bytes that do not verify must not use up any of the budget.
  transport.objects.set(bad.digest, Buffer.alloc(40))
  const store = new MemoryStore()
  let scans = 0
  const usedBytes = store.usedBytes.bind(store)
  store.usedBytes = () => {
    scans += 1
    return usedBytes()
  }
  const node = new edge.EdgeNode({
    transport,
    store,
    config: { quotaBytes: edge.GIB },
    clock: () => 1,
  })
  const report = await node.step()
  // 100 bytes of quota: the bad fill costs nothing, two good ones fit.
  assert.deepEqual(report.filled, [items[0].digest, items[1].digest])
  assert.equal(report.rejectedFills, 3)
  assert.deepEqual(transport.calls.fills, [
    bad.digest,
    items[0].digest,
    items[1].digest,
  ])
  assert.equal(scans, 2, "one read for the poll, one for the fills")
})

// -- transport ----------------------------------------------------------------

test("Platform is reached over https, or plain http on loopback only", () => {
  for (const url of [
    "http://platform.example.test",
    "http://127.0.0.1.attacker.example",
    "http://localhostly.example",
    "ftp://127.0.0.1",
    "https://",
    "https://platform-api.heyditto.ai/prefix",
    "https://user:pass@platform-api.heyditto.ai",
    "https://platform-api.heyditto.ai/?q=1",
  ])
    assert.throws(() => edge.platformOrigin(url), TypeError, url)
  for (const url of [
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://[::1]:8000",
    "https://platform-api.heyditto.ai",
    "https://platform-api.heyditto.ai/",
  ])
    assert.doesNotThrow(() => edge.platformOrigin(url), url)
})

test("redirects, oversized bodies and refusals surface as transport errors", async (t) => {
  const server = http.createServer((request, response) => {
    if (request.url === "/api/v1/edge/poll") {
      response.writeHead(302, { Location: "https://elsewhere.example/" })
      return response.end()
    }
    if (request.url === "/api/v1/edge/ack") {
      response.writeHead(200, { "Content-Type": "application/json" })
      return response.end(
        JSON.stringify({ accepted: 1, ignored: 0, padding: "x".repeat(4096) })
      )
    }
    if (request.url === "/api/v1/edge/nodes") {
      return json(response, 503, {
        error_code: 6002,
        message: "the edge lane is full",
      })
    }
    return json(response, 503, {
      error_code: 6001,
      message: "the edge lane is off",
    })
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(
    () =>
      new Promise(
        (resolve) => (server.closeAllConnections(), server.close(resolve))
      )
  )
  const transport = new edge.HttpTransport({
    apiUrl: `http://127.0.0.1:${server.address().port}`,
    key: edge.DeviceKey.generate(),
  })
  const redirected = await transport
    .poll({ protocol: "edge/v1", free_bytes: 0 })
    .catch((error) => error)
  assert.ok(redirected instanceof edge.TransportError)
  assert.equal(redirected.status, 0)
  const oversized = await transport
    .send("POST", edge.PATHS.ACK, "{}", 1024)
    .catch((error) => error)
  assert.ok(oversized instanceof edge.TransportError)
  assert.match(oversized.message, /size limit/)
  const full = await transport
    .enroll(
      edge.enrollRequest({
        publicKeyHex: transport.key.publicKeyHex,
        quotaBytes: 1,
        client: { name: "t", version: "1" },
      })
    )
    .catch((error) => error)
  assert.equal(full.status, 503)
  assert.equal(full.errorCode, 6002)
  assert.equal(edge.isLaneOff(full), false, "a full lane is not an off lane")
  const off = await transport.status().catch((error) => error)
  assert.equal(off.status, 503)
  assert.equal(off.errorCode, 6001)
  assert.equal(edge.isLaneOff(off), true)
})

// -- the desktop host ---------------------------------------------------------

function manualTimers() {
  const pending = []
  return {
    pending,
    set: (callback, ms) => {
      const timer = { callback, ms }
      pending.push(timer)
      return timer
    },
    clear: (timer) => {
      const index = pending.indexOf(timer)
      if (index >= 0) pending.splice(index, 1)
    },
  }
}

async function hostHarness(t, { lane = "shadow", userDataDir } = {}) {
  const clock = fakeClock()
  const platform = await fakePlatform(t, { clock, lane })
  const dir = userDataDir ?? tempDir(t)
  const timers = manualTimers()
  const statuses = []
  const waiters = []
  const logs = []
  const make = () =>
    createEdgeNodeHost({
      userDataDir: dir,
      apiBase: platform.url,
      version: "3.98.2",
      platform: { os: "Darwin", arch: "arm64", model: "", memory_gb: 16 },
      emit: (status) => {
        statuses.push(status)
        waiters.shift()?.(status)
      },
      logError: (message, error) =>
        logs.push(
          `${message} ${error instanceof Error ? `${error.message}\n${error.stack}` : String(error ?? "")}`
        ),
      now: clock.now,
      setTimer: timers.set,
      clearTimer: timers.clear,
    })
  const context = {
    clock,
    platform,
    dir,
    timers,
    statuses,
    logs,
    host: make(),
    make,
    settings: () =>
      JSON.parse(fs.readFileSync(path.join(dir, SETTINGS_FILE), "utf8")),
    objectsDir: path.join(dir, "edge", "objects"),
    keyFile: path.join(dir, "edge", "device.key"),
    /** Lets the next scheduled poll or retry run, as time passing would. */
    async fire() {
      const timer = timers.pending.shift()
      assert.ok(timer, "a poll or retry is scheduled")
      clock.advance(timer.ms)
      const published = new Promise((resolve) => waiters.push(resolve))
      timer.callback()
      return published
    },
  }
  t.after(() => context.host.close())
  return context
}

test("the host allows exactly two operations and refuses anything else", async (t) => {
  const { host } = await hostHarness(t)
  assert.deepEqual([...OPERATIONS].sort(), ["set-enabled", "status"])
  for (const operation of [
    "enable",
    "leave",
    "poll",
    "constructor",
    "__proto__",
    undefined,
    42,
  ])
    assert.deepEqual(await host.handle(operation, true), {
      ok: false,
      code: "invalid-operation",
    })
  for (const value of ["yes", 1, null, undefined])
    assert.deepEqual(await host.handle("set-enabled", value), {
      ok: false,
      code: "invalid-operation",
    })
  assert.deepEqual(await host.handle("status"), {
    ok: true,
    value: {
      enabled: false,
      state: "off",
      nodeId: null,
      heldObjects: 0,
      heldBytes: 0,
      quotaBytes: DEFAULT_QUOTA_BYTES,
      lastPollAt: null,
      nextAttemptAt: null,
    },
  })
  assert.equal(DEFAULT_QUOTA_BYTES, 2 * 1024 ** 3)
  await host.close()
  for (const operation of OPERATIONS)
    assert.deepEqual(await host.handle(operation, true), {
      ok: false,
      code: "closed",
    })
})

test("while the lane is off the node waits with exponential backoff capped at five minutes", async (t) => {
  const context = await hostHarness(t, { lane: "off" })
  const { host, platform, timers } = context
  const enabled = await host.handle("set-enabled", true)
  assert.equal(enabled.value.enabled, true)
  assert.match(enabled.value.nodeId, /^edn_[0-9a-f]{32}$/)
  assert.deepEqual(context.settings(), { enabled: true })
  assert.deepEqual(
    timers.pending.map((timer) => timer.ms),
    [0],
    "the first try is immediate"
  )

  const delays = []
  for (let attempt = 0; attempt < 9; attempt++) {
    const status = await context.fire()
    assert.equal(status.state, "waiting_for_lane")
    assert.equal(status.enabled, true, "the choice is kept")
    assert.equal(timers.pending.length, 1)
    delays.push(timers.pending[0].ms / 1000)
    assert.equal(
      status.nextAttemptAt,
      context.clock.now() + timers.pending[0].ms
    )
  }
  assert.deepEqual(delays, [5, 10, 20, 40, 80, 160, 300, 300, 300])
  assert.equal(
    platform.requests.length,
    9,
    "one request per attempt, never more"
  )
  assert.ok(
    platform.requests.every((request) => request.path === edge.PATHS.ENROLL)
  )
  assert.deepEqual(context.logs, [], "waiting for the lane is not an error")

  // The lane opens: the node enrolls, polls, and settles on Platform's interval.
  platform.lane = "shadow"
  const running = await context.fire()
  assert.equal(running.state, "running")
  assert.equal(running.lastPollAt, context.clock.now())
  assert.equal(timers.pending[0].ms, 30_000)
  assert.equal(platform.enrolls.length, 1)
  assert.equal(platform.enrolls[0].request.client.name, "ditto-desktop")
  assert.equal(platform.enrolls[0].request.client.version, "3.98.2")
  assert.equal(platform.enrolls[0].request.quota_bytes, DEFAULT_QUOTA_BYTES)
  assert.deepEqual(context.settings(), {
    enabled: true,
    enrolledNodeId: running.nodeId,
  })

  // The lane closes again: back to waiting, starting from the first delay.
  platform.lane = "off"
  const closed = await context.fire()
  assert.equal(closed.state, "waiting_for_lane")
  assert.equal(timers.pending[0].ms, 5000)
  assert.deepEqual(platform.rejected, [])
})

test("turning the node off tells Platform it left, stops the loop and wipes the cache", async (t) => {
  const context = await hostHarness(t)
  const { host, platform, timers } = context
  const items = [platform.add("one", 2000), platform.add("two", 3000)]
  platform.onPoll = () => ({
    assignments: items.map(({ digest }) => platform.assignment(digest)),
  })
  await host.handle("set-enabled", true)
  const running = await context.fire()
  assert.equal(running.state, "running")
  assert.equal(running.heldObjects, 2)
  assert.equal(running.heldBytes, 5000)
  for (const { digest } of items)
    assert.ok(
      fs.existsSync(path.join(context.objectsDir, digest.slice(0, 2), digest))
    )

  const off = await host.handle("set-enabled", false)
  assert.deepEqual(off, {
    ok: true,
    value: {
      enabled: false,
      state: "off",
      nodeId: null,
      heldObjects: 0,
      heldBytes: 0,
      quotaBytes: DEFAULT_QUOTA_BYTES,
      lastPollAt: null,
      nextAttemptAt: null,
    },
  })
  assert.deepEqual(platform.leaves, [
    { nodeId: running.nodeId, reason: "turned off in Ditto Desktop" },
  ])
  assert.equal(fs.existsSync(context.objectsDir), false)
  assert.equal(timers.pending.length, 0, "the loop stopped")
  assert.deepEqual(context.settings(), { enabled: false, enrolledNodeId: null })
  assert.ok(
    fs.existsSync(context.keyFile),
    "the device key stays for next time"
  )
  assert.deepEqual(context.statuses.at(-1), off.value)

  // Off again changes nothing and says nothing to Platform.
  await host.handle("set-enabled", false)
  assert.equal(platform.leaves.length, 1)
  assert.deepEqual(platform.rejected, [])
})

test("a node enrolled in an earlier session still leaves when turned off while the lane is off", async (t) => {
  const first = await hostHarness(t)
  await first.host.handle("set-enabled", true)
  const running = await first.fire()
  await first.host.close()

  // Relaunch with the lane closed: this session never enrolls. Platform still
  // knows the node from the first session, and leaving works while the lane
  // is off.
  const second = await hostHarness(t, { lane: "off", userDataDir: first.dir })
  second.platform.keys.set(
    running.nodeId,
    first.platform.keys.get(running.nodeId)
  )
  await second.host.start()
  assert.equal((await second.fire()).state, "waiting_for_lane")
  assert.equal(second.platform.enrolls.length, 0)
  await second.host.handle("set-enabled", false)
  assert.deepEqual(second.platform.leaves, [
    { nodeId: running.nodeId, reason: "turned off in Ditto Desktop" },
  ])
  assert.equal(fs.existsSync(second.objectsDir), false)
  assert.deepEqual(second.settings(), { enabled: false, enrolledNodeId: null })
})

test("an opted-in node resumes on launch, and quitting keeps the choice and the cache", async (t) => {
  const context = await hostHarness(t)
  const { platform } = context
  const item = platform.add("resume", 1000)
  platform.onPoll = () => ({ assignments: [platform.assignment(item.digest)] })
  await context.host.handle("set-enabled", true)
  await context.fire()
  assert.equal(platform.acks.length, 1)
  await context.host.close()
  assert.equal(context.timers.pending.length, 0)
  assert.deepEqual(context.settings().enabled, true)
  assert.ok(
    fs.existsSync(
      path.join(context.objectsDir, item.digest.slice(0, 2), item.digest)
    )
  )

  context.host = context.make()
  const resumed = await context.host.start()
  assert.equal(resumed.enabled, true)
  assert.equal(resumed.heldObjects, 1, "the cache survived the restart")
  const status = await context.fire()
  assert.equal(status.state, "running")
  assert.equal(platform.enrolls.length, 2, "a new session enrolls again")
  assert.equal(platform.fills.length, 1, "nothing is downloaded twice")
  assert.deepEqual(
    platform.acks.at(-1),
    { held: [item.digest], released: [] },
    "re-acknowledged"
  )
})

test("a turn-off interrupted by a crash is finished on the next launch", async (t) => {
  const context = await hostHarness(t)
  const { platform } = context
  const item = platform.add("crash", 100)
  platform.onPoll = () => ({ assignments: [platform.assignment(item.digest)] })
  await context.host.handle("set-enabled", true)
  const running = await context.fire()
  await context.host.close()
  // The crash: the choice was saved off, but Platform was never told.
  fs.writeFileSync(
    path.join(context.dir, SETTINGS_FILE),
    JSON.stringify({ enabled: false, enrolledNodeId: running.nodeId })
  )

  context.host = context.make()
  const status = await context.host.start()
  assert.equal(status.enabled, false)
  assert.deepEqual(platform.leaves, [
    { nodeId: running.nodeId, reason: "turned off in Ditto Desktop" },
  ])
  assert.equal(fs.existsSync(context.objectsDir), false)
  assert.deepEqual(context.settings(), { enabled: false, enrolledNodeId: null })
  assert.equal(context.timers.pending.length, 0)
})

test("other failures back off as errors, and an auth refusal enrolls again", async (t) => {
  const context = await hostHarness(t)
  const { host, platform, timers } = context
  await host.handle("set-enabled", true)
  assert.equal((await context.fire()).state, "running")

  platform.failNext.push({
    status: 500,
    body: { error_code: 5000, message: "boom" },
  })
  const failed = await context.fire()
  assert.equal(failed.state, "error")
  assert.equal(timers.pending[0].ms, 5000)
  assert.equal(context.logs.length, 1)

  // Platform forgot the node: the next attempt enrolls again.
  platform.keys.clear()
  assert.equal((await context.fire()).state, "error")
  assert.equal(timers.pending[0].ms, 10_000)
  const enrollsBefore = platform.enrolls.length
  const recovered = await context.fire()
  assert.equal(recovered.state, "running")
  assert.equal(platform.enrolls.length, enrollsBefore + 1)
  assert.equal(timers.pending[0].ms, 30_000)
})

test("nothing the host logs or reports carries the device key seed", async (t) => {
  const context = await hostHarness(t)
  const { host, platform } = context
  await host.handle("set-enabled", true)
  platform.failNext.push({ status: 500, body: { message: "boom" } })
  await context.fire()
  platform.keys.clear()
  await context.fire()
  await context.fire()
  const seed = fs.readFileSync(context.keyFile, "ascii").trim()
  assert.match(seed, /^[0-9a-f]{64}$/)
  assert.ok(context.logs.length > 0)
  for (const line of context.logs) assert.ok(!line.includes(seed))
  for (const status of context.statuses)
    assert.ok(!JSON.stringify(status).includes(seed))
  assert.ok(
    !fs
      .readFileSync(path.join(context.dir, SETTINGS_FILE), "utf8")
      .includes(seed)
  )
})

const LEASED = { size_bytes: 8, media_type: "text/plain" }

test("an unlisted object expires by Platform's clock, not the node's", async () => {
  const kept = object("kept-by-platform-time", 8)
  const transport = stubTransport([
    pollFixture({
      server_time: 1_000,
      assignments: [
        { digest: kept.digest, ...LEASED, lease_expires_at: 1_900 },
      ],
    }),
    pollFixture({ server_time: 1_030 }),
  ])
  transport.objects.set(kept.digest, kept.data)
  const store = new MemoryStore()
  // This node's clock runs far ahead of Platform's.
  const node = new edge.EdgeNode({
    transport,
    store,
    config: { quotaBytes: edge.GIB },
    clock: () => 100_000,
  })
  await node.step()
  await node.step()
  assert.equal(await store.has(kept.digest), true, "its lease is live on Platform")
})

test("one object Platform cannot serve does not stop the step", async () => {
  const [broken, fine] = [object("unservable", 8), object("servable", 8)]
  const transport = stubTransport([
    pollFixture({
      assignments: [broken, fine].map(({ digest }) => ({
        digest,
        ...LEASED,
        lease_expires_at: 9e9,
      })),
    }),
  ])
  transport.objects.set(fine.digest, fine.data)
  const fill = transport.fill
  transport.fill = async (digest) => {
    if (digest === broken.digest)
      throw new edge.TransportError(503, "object storage is unavailable", 6008)
    return fill(digest)
  }
  const node = new edge.EdgeNode({
    transport,
    store: new MemoryStore(),
    config: { quotaBytes: edge.GIB },
  })
  const report = await node.step()
  assert.equal(report.rejectedFills, 1)
  assert.deepEqual(report.filled, [fine.digest])
  assert.deepEqual(transport.calls.acks.flatMap((ack) => ack.held), [fine.digest])
})

test("a failed answer is counted and the step goes on; refused auth ends it", async () => {
  const held = object("challenged", 64)
  const challenge = {
    challenge_id: "c".repeat(32),
    kind: "possession",
    digest: held.digest,
    nonce_hex: "ab".repeat(16),
    offset: 0,
    length: 16,
    deadline_at: 9e9,
  }
  const assignment = { digest: held.digest, size_bytes: 64, media_type: "text/plain", lease_expires_at: 9e9 }
  const transport = stubTransport([
    pollFixture({ assignments: [assignment] }),
    pollFixture({ assignments: [assignment], challenges: [challenge] }),
    pollFixture({ assignments: [assignment], challenges: [challenge] }),
  ])
  transport.objects.set(held.digest, held.data)
  const node = new edge.EdgeNode({
    transport,
    store: new MemoryStore(),
    config: { quotaBytes: edge.GIB },
  })
  await node.step()
  transport.answer = async () => {
    throw new edge.TransportError(503, "object storage is unavailable", 6008)
  }
  const report = await node.step()
  assert.equal(report.failedAnswers, 1)
  transport.answer = async () => {
    throw new edge.TransportError(401, "unknown node")
  }
  await assert.rejects(node.step(), (error) => error.status === 401)
})

test("a poll refused because the lane is off drops the cache", async () => {
  const held = object("held-then-lane-off", 8)
  const transport = stubTransport([
    pollFixture({
      assignments: [{ digest: held.digest, ...LEASED, lease_expires_at: 9e9 }],
    }),
  ])
  transport.objects.set(held.digest, held.data)
  const store = new MemoryStore()
  const node = new edge.EdgeNode({
    transport,
    store,
    config: { quotaBytes: edge.GIB },
  })
  await node.step()
  assert.equal(await store.has(held.digest), true)
  transport.poll = async () => {
    throw new edge.TransportError(503, "the edge lane is off", edge.ERROR_CODE_LANE_OFF)
  }
  await assert.rejects(node.step(), (error) => edge.isLaneOff(error))
  assert.deepEqual([...(await store.digests())], [])
})

test("an enroll refused because the lane is off clears the cache and keeps the key and the opt-in", async (t) => {
  const context = await hostHarness(t, { lane: "off" })
  const stale = object("cached-before-the-lane-closed", 8)
  const store = await edge.DirectoryStore.open(context.objectsDir)
  await store.put(stale.digest, stale.data)
  await context.host.handle("set-enabled", true)
  const status = await context.fire()
  assert.equal(status.state, "waiting_for_lane")
  assert.equal(await store.has(stale.digest), false)
  assert.equal(fs.existsSync(context.keyFile), true)
  assert.deepEqual(context.settings(), { enabled: true })
})

test("a slow but steady download finishes; only a stalled one times out", async (t) => {
  const key = edge.DeviceKey.generate()
  const data = Buffer.alloc(64 * 1024, 7)
  const server = http.createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "application/octet-stream" })
    const chunks = 8
    const stall = request.url.endsWith("f".repeat(64))
    let sent = 0
    const next = () => {
      if (sent === chunks) return response.end()
      response.write(data.subarray((sent * data.length) / chunks, ((sent + 1) * data.length) / chunks))
      sent += 1
      setTimeout(next, stall && sent === 4 ? 1_000 : 60)
    }
    next()
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const transport = new edge.HttpTransport({
    apiUrl: `http://127.0.0.1:${server.address().port}`,
    key,
    timeoutMs: 200,
  })
  // Eight chunks 60 ms apart: about 480 ms in all, never 200 ms without data.
  const steady = await transport.fill("e".repeat(64), data.length)
  assert.equal(steady.length, data.length)
  await assert.rejects(
    transport.fill("f".repeat(64), data.length),
    (error) => error instanceof edge.TransportError && error.status === 0
  )
})


test("a cache that cannot be fully deleted still leaves the lane-off error and no stale state", async () => {
  const held = object("undeletable-at-lane-off", 8)
  const transport = stubTransport([
    pollFixture({
      assignments: [{ digest: held.digest, ...LEASED, lease_expires_at: 9e9 }],
    }),
  ])
  transport.objects.set(held.digest, held.data)
  const store = new MemoryStore()
  const warnings = []
  const node = new edge.EdgeNode({
    transport,
    store,
    config: { quotaBytes: edge.GIB },
    warn: (message) => warnings.push(message),
  })
  await node.step()
  store.delete = async () => {
    throw new Error("EBUSY: resource busy")
  }
  transport.poll = async () => {
    throw new edge.TransportError(503, "the edge lane is off", edge.ERROR_CODE_LANE_OFF)
  }
  await assert.rejects(node.step(), (error) => edge.isLaneOff(error))
  assert.equal(node.leases.size, 0)
  assert.equal(node.acked.size, 0)
  assert.match(warnings.join("\n"), /could not clear the cache: EBUSY/)
})

test("a fill the disk cannot store is rejected and the step still acknowledges", async () => {
  const [unstorable, storable] = [object("disk-full", 8), object("fits", 8)]
  const transport = stubTransport([
    pollFixture({
      assignments: [unstorable, storable].map(({ digest }) => ({
        digest,
        ...LEASED,
        lease_expires_at: 9e9,
      })),
    }),
  ])
  for (const item of [unstorable, storable]) transport.objects.set(item.digest, item.data)
  const store = new MemoryStore()
  const put = store.put.bind(store)
  store.put = async (digest, data) => {
    if (digest === unstorable.digest) throw new Error("ENOSPC: no space left on device")
    return put(digest, data)
  }
  const node = new edge.EdgeNode({
    transport,
    store,
    config: { quotaBytes: edge.GIB },
  })
  const report = await node.step()
  assert.equal(report.rejectedFills, 1)
  assert.deepEqual(report.filled, [storable.digest])
  assert.deepEqual(transport.calls.acks.flatMap((ack) => ack.held), [storable.digest])
})

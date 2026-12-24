"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const { EventEmitter } = require("node:events")
const {
  isBlockedIP,
  validateTarget,
  safeDial,
} = require("../src/egress-policy.cjs")

test("isBlockedIP blocks loopback, RFC1918, link-local, metadata, CGNAT, ULA, and mapped IPv6", () => {
  const blocked = [
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.1",
    "10.255.255.255",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.0.1",
    "192.168.1.100",
    "169.254.169.254",
    "169.254.0.1",
    "100.64.0.1",
    "100.127.255.254",
    "0.0.0.0",
    "0.1.2.3",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "fe80::1%en0",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:192.168.1.1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "64:ff9b::127.0.0.1",
    "2002:7f00:0001::1",
    "2001:db8::1",
    "",
    "not-an-ip",
  ]
  for (const ip of blocked) {
    assert.equal(isBlockedIP(ip), true, `expected ${ip} to be blocked`)
  }
})

test("isBlockedIP allows public IPv4 and IPv6 addresses", () => {
  const allowed = [
    "1.1.1.1",
    "8.8.8.8",
    "93.184.216.34",
    "104.244.42.1",
    "172.15.0.1",
    "172.32.0.1",
    "100.63.255.255",
    "100.128.0.1",
    "2606:4700:4700::1111",
    "2001:4860:4860::8888",
    "::ffff:93.184.216.34",
  ]
  for (const ip of allowed) {
    assert.equal(isBlockedIP(ip), false, `expected ${ip} to be allowed`)
  }
})

test("validateTarget blocks non-80/443 ports and local/internal hostnames", () => {
  for (const port of [0, -1, 22, 25, 53, 3000, 5432, 6379, 8080, 8443, 65536]) {
    assert.throws(
      () => validateTarget("example.com", port),
      (err) => err.code === "blocked_port",
      `expected port ${port} to be blocked`
    )
  }
  for (const host of [
    "localhost",
    "sub.localhost",
    "printer.local",
    "router.lan",
    "metadata.google.internal",
    "service.home.arpa",
    "127.0.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "[::1]",
    "[fc00::1]",
  ]) {
    assert.throws(
      () => validateTarget(host, 443),
      (err) => err.code === "blocked_ip",
      `expected host ${host} to be blocked`
    )
  }
  assert.deepEqual(validateTarget("x.com", 443), { host: "x.com", port: 443 })
  assert.deepEqual(validateTarget("example.com.", 80), { host: "example.com", port: 80 })
})

test("safeDial rejects DNS rebinding (private or mixed public+private DNS results) and dials resolved IP directly", async () => {
  // Hostname resolving to loopback -> blocked_ip
  await assert.rejects(
    () =>
      safeDial({
        host: "rebind.attacker.test",
        port: 443,
        lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
    (err) => err.code === "blocked_ip"
  )

  // Hostname resolving to mixed public + RFC1918 -> entire dial rejected!
  await assert.rejects(
    () =>
      safeDial({
        host: "mixed.attacker.test",
        port: 443,
        lookup: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "192.168.1.1", family: 4 },
        ],
      }),
    (err) => err.code === "blocked_ip"
  )

  // Hostname resolving to public IP -> dials the resolved IP directly, never the hostname.
  let dialedOpts = null
  const sock = await safeDial({
    host: "x.com",
    port: 443,
    lookup: async () => [{ address: "104.244.42.1", family: 4 }],
    createConnection: (opts) => {
      dialedOpts = opts
      const fake = new EventEmitter()
      fake.remoteAddress = opts.host
      fake.setNoDelay = () => {}
      fake.destroy = () => {}
      process.nextTick(() => fake.emit("connect"))
      return fake
    },
  })
  assert.ok(sock)
  assert.equal(dialedOpts.host, "104.244.42.1")
  assert.equal(dialedOpts.port, 443)
  assert.equal(dialedOpts.family, 4)
})

test("safeDial never reaches this computer's own public addresses or its IPv6 network", async () => {
  const networkInterfaces = () => ({
    lo0: [
      { address: "127.0.0.1", family: "IPv4", internal: true },
      { address: "::1", family: "IPv6", internal: true },
    ],
    en0: [
      { address: "93.184.216.34", family: "IPv4" },
      { address: "fe80::1%en0", family: "IPv6" },
      { address: "2606:4700:1:2::10", family: "IPv6" },
    ],
  })
  const dialed = []
  const dial = (host, address) =>
    safeDial({
      host,
      port: 443,
      networkInterfaces,
      lookup: async () => [{ address, family: address.includes(":") ? 6 : 4 }],
      createConnection: (opts) => {
        dialed.push(opts.host)
        const fake = new EventEmitter()
        fake.remoteAddress = opts.host
        fake.destroy = () => {}
        process.nextTick(() => fake.emit("connect"))
        return fake
      },
    })

  for (const address of [
    "93.184.216.34",
    "::ffff:93.184.216.34",
    "2606:4700:1:2::10",
    "2606:4700:1:2:abcd::1",
  ]) {
    await assert.rejects(
      () => dial("rebind.attacker.test", address),
      (err) => err.code === "blocked_ip",
      `expected a hostname resolving to ${address} to be blocked`
    )
    await assert.rejects(
      () => dial(address, address),
      (err) => err.code === "blocked_ip",
      `expected ${address} to be blocked`
    )
  }
  assert.deepEqual(dialed, [])

  await dial("x.com", "93.184.216.35")
  await dial("x.com", "2606:4700:1:3::10")
  assert.deepEqual(dialed, ["93.184.216.35", "2606:4700:1:3::10"])
})

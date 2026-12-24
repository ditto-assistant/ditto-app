"use strict"

const dns = require("node:dns")
const net = require("node:net")
const os = require("node:os")

const DEFAULT_ALLOWED_PORTS = Object.freeze(new Set([80, 443]))
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000
const DEFAULT_DNS_TIMEOUT_MS = 5_000

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "instance-data",
])

const BLOCKED_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".lan",
  ".localdomain",
]

function parseIPv4ToUint32(ip) {
  if (typeof ip !== "string" || net.isIPv4(ip) === false) return null
  const parts = ip.split(".")
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null
    if (part.length > 1 && part.startsWith("0")) return null
    const octet = Number(part)
    if (octet < 0 || octet > 255) return null
    value = (value * 256) + octet
  }
  return value >>> 0
}

function isBlockedIPv4Uint32(n) {
  const a = (n >>> 24) & 0xff
  const b = (n >>> 16) & 0xff
  const c = (n >>> 8) & 0xff
  if (a === 0) return true // 0.0.0.0/8 ("this network")
  if (a === 10) return true // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 (CGNAT / Tailscale)
  if (a === 127) return true // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && c === 0) return true // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 0 && c === 2) return true // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 88 && c === 99) return true // 192.88.99.0/24 (6to4 relay)
  if (a === 192 && b === 168) return true // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + 255.255.255.255
  return false
}

function isBlockedIPv4(ip) {
  const n = parseIPv4ToUint32(ip)
  if (n === null) return true
  return isBlockedIPv4Uint32(n)
}

function parseIPv6ToGroups(raw) {
  if (typeof raw !== "string") return null
  // Any zone index (%en0, %lo0) indicates link-local scope -> always reject.
  if (raw.includes("%")) return null
  let ip = raw.toLowerCase().trim()
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1)
  if (!net.isIPv6(ip)) return null

  // Handle embedded IPv4 tail (e.g. ::ffff:127.0.0.1 or 64:ff9b::192.168.1.1)
  const lastColon = ip.lastIndexOf(":")
  if (ip.includes(".")) {
    const v4Part = ip.slice(lastColon + 1)
    const v4 = parseIPv4ToUint32(v4Part)
    if (v4 === null) return null
    const hi = ((v4 >>> 16) & 0xffff).toString(16)
    const lo = (v4 & 0xffff).toString(16)
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`
  }

  const halves = ip.split("::")
  if (halves.length > 2) return null
  const left = halves[0] ? halves[0].split(":") : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : []
  const missing = 8 - (left.length + right.length)
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null

  const groups = [
    ...left,
    ...Array(missing).fill("0"),
    ...right,
  ]
  if (groups.length !== 8) return null
  const out = new Array(8)
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-f]{1,4}$/.test(groups[i])) return null
    out[i] = parseInt(groups[i], 16)
  }
  return out
}

function isBlockedIPv6(ip) {
  const g = parseIPv6ToGroups(ip)
  if (!g) return true

  // ::/128 (unspecified) and ::1/128 (loopback)
  const first6Zero =
    g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0
  if (first6Zero && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true

  // ::/96 (IPv4-compatible IPv6)
  if (first6Zero) {
    const v4 = ((g[6] << 16) | g[7]) >>> 0
    return isBlockedIPv4Uint32(v4)
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (
    g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff
  ) {
    const v4 = ((g[6] << 16) | g[7]) >>> 0
    return isBlockedIPv4Uint32(v4)
  }

  // ::ffff:0:0:0/96 (IPv4-translated)
  if (
    g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0
  ) {
    const v4 = ((g[6] << 16) | g[7]) >>> 0
    return isBlockedIPv4Uint32(v4)
  }

  // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
  if (g[0] === 0x0064 && g[1] === 0xff9b) return true

  // 100::/64 (discard-only)
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true

  // 2001::/32 (Teredo), 2001:2::/48 (benchmarking), 2001:db8::/32 (documentation)
  if (g[0] === 0x2001 && (g[1] === 0 || (g[1] === 0x0002 && g[2] === 0) || g[1] === 0x0db8)) {
    return true
  }

  // 2002::/16 (6to4 — can embed private IPv4)
  if (g[0] === 0x2002) return true

  // fc00::/7 (ULA private: fc00:: - fdff::)
  if ((g[0] & 0xfe00) === 0xfc00) return true

  // fe80::/10 (link-local) and fec0::/10 (deprecated site-local)
  if ((g[0] & 0xffc0) === 0xfe80) return true
  if ((g[0] & 0xffc0) === 0xfec0) return true

  // ff00::/8 (multicast)
  if ((g[0] & 0xff00) === 0xff00) return true

  return false
}

/**
 * Fail-closed check: returns true if the IP is loopback, RFC1918 private,
 * link-local, cloud-metadata, CGNAT, ULA, multicast, reserved, or unparseable.
 */
function isBlockedIP(ip) {
  if (typeof ip !== "string") return true
  let trimmed = ip.trim()
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    trimmed = trimmed.slice(1, -1)
  }
  if (!trimmed || trimmed.includes("%")) return true
  const version = net.isIP(trimmed)
  if (version === 4) return isBlockedIPv4(trimmed)
  if (version === 6) return isBlockedIPv6(trimmed)
  return true
}

/**
 * Matches this computer's own addresses, public ones included. A page can point
 * its hostname at them to reach services on this computer or, over IPv6, on its
 * local network, which shares the interface's /64 prefix.
 */
function ownNetworkBlockList(interfaces) {
  const list = new net.BlockList()
  for (const { address, family, internal } of Object.values(interfaces).flat()) {
    // isBlockedIP already rejects loopback. Its ::1/64 would also match every
    // IPv4 address here, because Node compares those as ::ffff:a.b.c.d.
    if (internal) continue
    if (family === "IPv4") list.addAddress(address, "ipv4")
    else list.addSubnet(address.split("%")[0], 64, "ipv6")
  }
  return list
}

function hasInvalidHostChar(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (code <= 0x20 || code >= 0x7f) return true
    const ch = str[i]
    if (ch === "/" || ch === "\\" || ch === "@" || ch === "?" || ch === "#" || ch === "%") {
      return true
    }
  }
  return false
}

function validateTarget(host, port, allowedPorts = DEFAULT_ALLOWED_PORTS) {
  if (typeof port !== "number" || !Number.isInteger(port) || !allowedPorts.has(port)) {
    const err = new Error(`Destination port ${String(port)} is not allowed.`)
    err.code = "blocked_port"
    throw err
  }
  if (typeof host !== "string") {
    const err = new Error("Destination host is required.")
    err.code = "invalid"
    throw err
  }
  let clean = host.trim()
  if (clean.startsWith("[") && clean.endsWith("]")) clean = clean.slice(1, -1)
  clean = clean.replace(/\.+$/, "")
  if (!clean || clean.length > 253 || hasInvalidHostChar(clean)) {
    const err = new Error("Destination host is invalid.")
    err.code = "invalid"
    throw err
  }
  const lower = clean.toLowerCase()
  if (BLOCKED_HOSTNAMES.has(lower) || BLOCKED_SUFFIXES.some((s) => lower.endsWith(s))) {
    const err = new Error("Local and internal hostnames are blocked.")
    err.code = "blocked_ip"
    throw err
  }
  if (net.isIP(clean) !== 0) {
    if (isBlockedIP(clean)) {
      const err = new Error("Non-public destination IP address is blocked.")
      err.code = "blocked_ip"
      throw err
    }
  }
  return { host: clean, port }
}

function defaultLookup(hostname) {
  return dns.promises.lookup(hostname, { all: true, verbatim: true })
}

function withTimeout(promise, ms, code, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(message)
      err.code = code
      reject(err)
    }, ms)
    timer.unref?.()
    promise.then(
      (val) => {
        clearTimeout(timer)
        resolve(val)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

/**
 * Resolves DNS on Ditto Desktop, rejects if ANY resolved IP is non-public or
 * belongs to this computer's own network
 * (preventing DNS rebinding and LAN/metadata SSRF), and dials the validated
 * resolved IP directly so DNS is never re-resolved at connect time.
 */
async function safeDial({
  host,
  port,
  allowedPorts = DEFAULT_ALLOWED_PORTS,
  lookup = defaultLookup,
  createConnection = net.createConnection,
  networkInterfaces = os.networkInterfaces,
  connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
  dnsTimeoutMs = DEFAULT_DNS_TIMEOUT_MS,
  bypassRemoteAddressCheck = false,
}) {
  const target = validateTarget(host, port, allowedPorts)
  // Read the interfaces on every dial because they change with the network.
  const ownNetwork = ownNetworkBlockList(networkInterfaces())
  const isBlocked = (ip) =>
    isBlockedIP(ip) || ownNetwork.check(ip, net.isIPv6(ip) ? "ipv6" : "ipv4")
  let addresses
  const literalVersion = net.isIP(target.host)
  if (literalVersion !== 0) {
    addresses = [{ address: target.host, family: literalVersion }]
  } else {
    try {
      addresses = await withTimeout(
        Promise.resolve(lookup(target.host)),
        dnsTimeoutMs,
        "timeout",
        "DNS resolution timed out."
      )
    } catch (err) {
      if (err && err.code === "timeout") throw err
      const wrapped = new Error("DNS resolution failed.")
      wrapped.code = "connect_failed"
      throw wrapped
    }
    if (!Array.isArray(addresses) || addresses.length === 0) {
      const err = new Error("DNS resolution returned no addresses.")
      err.code = "connect_failed"
      throw err
    }
    // Reject the entire dial if ANY resolved IP falls into a blocked range
    // (defends against mixed public+private DNS-rebinding answers).
    for (const entry of addresses) {
      if (!entry || typeof entry.address !== "string" || isBlocked(entry.address)) {
        const err = new Error("Resolved destination IP is in a blocked private or local range.")
        err.code = "blocked_ip"
        throw err
      }
    }
  }

  // Prefer IPv4 first if available for broadest residential ISP compatibility,
  // falling back to IPv6 if only AAAA records exist.
  const ordered = [
    ...addresses.filter((a) => a.family === 4 || net.isIPv4(a.address)),
    ...addresses.filter((a) => a.family === 6 || net.isIPv6(a.address)),
  ]
  const chosen = ordered[0]
  if (!chosen || isBlocked(chosen.address)) {
    const err = new Error("No allowed public IP address available.")
    err.code = "blocked_ip"
    throw err
  }

  return new Promise((resolve, reject) => {
    let settled = false
    const sock = createConnection({
      host: chosen.address,
      port: target.port,
      family: chosen.family || net.isIP(chosen.address),
    })
    sock.setNoDelay?.(true)

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      sock.destroy()
      const err = new Error("Outbound connection timed out.")
      err.code = "timeout"
      reject(err)
    }, connectTimeoutMs)
    timer.unref?.()

    sock.once("connect", () => {
      if (settled) return
      clearTimeout(timer)
      // Defense in depth: verify the actual connected peer address is public.
      if (!bypassRemoteAddressCheck && sock.remoteAddress && isBlocked(sock.remoteAddress)) {
        settled = true
        sock.destroy()
        const err = new Error("Connected remote address is blocked.")
        err.code = "blocked_ip"
        reject(err)
        return
      }
      settled = true
      resolve(sock)
    })

    sock.once("error", () => {
      if (settled) return
      clearTimeout(timer)
      settled = true
      sock.destroy()
      const err = new Error("Could not connect to destination.")
      err.code = "connect_failed"
      reject(err)
    })
  })
}

module.exports = {
  DEFAULT_ALLOWED_PORTS,
  DEFAULT_CONNECT_TIMEOUT_MS,
  DEFAULT_DNS_TIMEOUT_MS,
  isBlockedIPv4,
  isBlockedIPv6,
  isBlockedIP,
  validateTarget,
  safeDial,
}

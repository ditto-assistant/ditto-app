import { msg } from "@/i18n"

// Mirror safedial's literal-address policy for immediate form feedback. The
// backend also checks DNS and validates each address again when connecting.
const blockedIPv4: [number, number][] = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xc0000000, 24],
  [0xc0000200, 24],
  [0xc6336400, 24],
  [0xcb007100, 24],
  [0xe0000000, 4],
  [0xf0000000, 4],
]
const blockedIPv6: [string, number][] = [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["fec0::", 10],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["2002::", 16],
  ["2001::", 32],
  ["2001:db8::", 32],
  ["3fff::", 20],
  ["100::", 64],
]
const isPublicIPv4 = (address: number) =>
  !blockedIPv4.some(
    ([prefix, bits]) =>
      Math.floor(address / 2 ** (32 - bits)) ===
      Math.floor(prefix / 2 ** (32 - bits))
  )

function ipv6Number(host: string): bigint {
  const [left, right] = host.split("::")
  const start = left ? left.split(":") : []
  const end = right ? right.split(":") : []
  const words =
    right === undefined
      ? start
      : [
          ...start,
          ...Array<string>(8 - start.length - end.length).fill("0"),
          ...end,
        ]
  return words.reduce(
    (value, word) => (value << 16n) | BigInt(parseInt(word, 16)),
    0n
  )
}

function isPublicLiteral(host: string): boolean {
  if (host.startsWith("[")) {
    const address = ipv6Number(host.slice(1, -1))
    // Go treats IPv4-mapped IPv6 as IPv4, including mapped public addresses.
    if (address >> 32n === 0xffffn)
      return isPublicIPv4(Number(address & 0xffffffffn))
    return !blockedIPv6.some(([prefix, bits]) => {
      const shift = BigInt(128 - bits)
      return address >> shift === ipv6Number(prefix) >> shift
    })
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return isPublicIPv4(
      host.split(".").reduce((value, octet) => value * 256 + Number(octet), 0)
    )
  }
  return true
}

export function validateProviderBaseURLDraft(value: string): string | null {
  const raw = value.trim()
  if (!raw) return null // Required fields are handled by the provider schema.
  if (!/^https?:\/\/[^/]/i.test(raw) || /[\\\s]/.test(raw)) {
    return msg("Enter a full URL starting with http:// or https://.")
  }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return msg("Enter a valid HTTP or HTTPS base URL.")
  }
  if (url.username || url.password || raw.includes("?") || raw.includes("#")) {
    return msg("Use a base URL without credentials, a query, or a fragment.")
  }
  const authority = raw.slice(raw.indexOf("://") + 3).split(/[/?#]/, 1)[0]
  if (url.port === "0" || authority.endsWith(":"))
    return msg("Enter a valid HTTP or HTTPS base URL.")
  const host = url.hostname.toLowerCase().replace(/\.$/, "")
  if (
    !host ||
    host === "localhost" ||
    /\.(localhost|local|internal)$/.test(host) ||
    (!host.includes(".") && !host.startsWith("[")) ||
    !isPublicLiteral(host)
  ) {
    return msg(
      "Use a public provider URL. Local and private addresses are not supported."
    )
  }
  return null
}

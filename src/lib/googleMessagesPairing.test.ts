import { describe, expect, it } from "vitest"
import {
  parseGoogleMessagesCookies,
  REQUIRED_GOOGLE_MESSAGES_COOKIES,
} from "./googleMessagesPairing"

const HEADER =
  "SID=sid-value; HSID=hsid-value; SSID=ssid-value; APISID=apisid-value; SAPISID=sapisid-value; OSID=osid-value; __Secure-1PSIDTS=ts-value; _ga=GA1.2.tracking"

function expectGoogleCookies(cookies: Record<string, string>) {
  for (const name of REQUIRED_GOOGLE_MESSAGES_COOKIES) {
    expect(cookies[name]).toBe(`${name.toLowerCase()}-value`)
  }
  expect(cookies["__Secure-1PSIDTS"]).toBe("ts-value")
  expect(cookies).not.toHaveProperty("_ga")
}

describe("parseGoogleMessagesCookies", () => {
  const pairs = HEADER.split("; ").map((pair) => {
    const [name, value] = pair.split("=")
    return { name, value }
  })
  const object = Object.fromEntries(pairs.map((p) => [p.name, p.value]))
  const exported = [
    { name: "SID", value: "other-site", domain: "example.com" },
    ...pairs.map((p) => ({
      ...p,
      domain: p.name === "OSID" ? "messages.google.com" : ".google.com",
    })),
  ]

  it.each<[string, string]>([
    ["header", HEADER],
    ["header with prefix", `Cookie: ${HEADER}`],
    ["json object", JSON.stringify(object)],
    ["json wrapped object", JSON.stringify({ cookies: object })],
    ["cookie-manager array", JSON.stringify(exported)],
    [
      "curl single quotes",
      `curl 'https://messages.google.com/web/config' \\\n  -H 'accept: */*' \\\n  -H 'cookie: ${HEADER}' \\\n  -H 'user-agent: Mozilla/5.0'`,
    ],
    [
      "curl double quotes",
      `curl "https://messages.google.com/web/config" -H "Cookie: ${HEADER}" -H "accept: */*"`,
    ],
    [
      "curl cookie flag",
      `curl https://messages.google.com/web/config -b '${HEADER}'`,
    ],
    [
      "curl windows cmd",
      `curl ^"https://messages.google.com/web/config^" -H ^"cookie: ${HEADER}^" -H ^"accept: */*^"`,
    ],
  ])("accepts %s", (_label, input) => {
    const result = parseGoogleMessagesCookies(input)
    expect(result.err).toBeUndefined()
    expectGoogleCookies(result.ok!)
  })

  it.each<[string, string, string]>([
    ["empty", "   ", "Paste the cookies"],
    ["garbage", "hello world", "Paste the cookies as JSON"],
    [
      "curl without cookies",
      "curl 'https://messages.google.com/web' -H 'accept: */*'",
      "no cookie header",
    ],
    ["malformed json", "{not json", "JSON object"],
    [
      "missing OSID only",
      "SID=a; HSID=b; SSID=c; APISID=d; SAPISID=e",
      "OSID cookie is missing",
    ],
    ["missing everything", "NID=a; _ga=b", "No Google sign-in cookies"],
    ["missing several", "SID=a; OSID=f", "HSID, SSID, APISID, SAPISID"],
    [
      "control character",
      "SID=a\x01; HSID=b; SSID=c; APISID=d; SAPISID=e; OSID=f",
      "characters that aren't allowed",
    ],
  ])("rejects %s", (_label, input, message) => {
    const result = parseGoogleMessagesCookies(input)
    expect(result.ok).toBeUndefined()
    expect(result.err).toContain(message)
  })
})

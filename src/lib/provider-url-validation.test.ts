import { describe, expect, it } from "vitest"
import { validateProviderBaseURLDraft } from "./provider-url-validation"

describe("provider base URL validation", () => {
  it.each([
    "https:///api.example.com",
    "https://8.8.8.8:",
    "localhost:3400",
    "http://localhost:3400",
    "http://x.localhost.",
    "http://db.internal",
    "http://printer.local",
    "http://127.0.0.1/v1",
    "http://2130706433",
    "http://0x7f000001",
    "http://0177.0.0.1",
    "http://127.1",
    "http://10.0.0.1",
    "http://172.16.0.1",
    "http://192.168.0.1",
    "http://169.254.169.254",
    "http://100.64.0.1",
    "http://0.0.0.1",
    "http://198.18.0.1",
    "http://192.0.0.1",
    "http://192.0.2.1",
    "http://198.51.100.1",
    "http://203.0.113.1",
    "http://224.0.0.1",
    "http://240.0.0.1",
    "http://[::]",
    "http://[::1]",
    "http://[::ffff:127.0.0.1]",
    "http://[fc00::1]",
    "http://[fe80::1]",
    "http://[fec0::1]",
    "http://[ff02::1]",
    "http://[64:ff9b::a00:1]",
    "http://[64:ff9b:1::1]",
    "http://[2002:a00:1::]",
    "http://[2001::1]",
    "http://[2001:db8::1]",
    "http://[3fff::1]",
    "http://[100::1]",
    "ftp://8.8.8.8",
    "https://user:pass@8.8.8.8",
    "https://8.8.8.8?key=test",
    "https://8.8.8.8#",
    "https://8.8.8.8:0",
    "https://8.8.8.8:65536",
    "https://8.8.8.8\\private",
    "https://8.8.8.8/a b",
    "not a url",
  ])("rejects %s", (url) => {
    expect(validateProviderBaseURLDraft(url)).not.toBeNull()
  })
  it.each([
    "",
    " https://api.example.com/v1/ ",
    "HTTP://api.example.com:8080/v1",
    "https://8.8.8.8/v1",
    "https://[2606:4700:4700::1111]/v1",
    "https://[::ffff:8.8.8.8]/v1",
  ])("accepts %s", (url) => {
    expect(validateProviderBaseURLDraft(url)).toBeNull()
  })
})

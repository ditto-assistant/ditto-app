import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/** What browsers without the native codec run, and what the others must match. */
const native = {
  toBase64: Object.getOwnPropertyDescriptor(Uint8Array.prototype, "toBase64"),
  fromBase64: Object.getOwnPropertyDescriptor(Uint8Array, "fromBase64"),
}
function restore() {
  for (const [target, name] of [
    [Uint8Array.prototype, "toBase64"],
    [Uint8Array, "fromBase64"],
  ] as const) {
    const original = native[name]
    if (original) Object.defineProperty(target, name, original)
    else Reflect.deleteProperty(target, name)
  }
}
/** The built-in methods as specified, for runtimes that lack them. */
function install() {
  Object.defineProperty(Uint8Array.prototype, "toBase64", {
    configurable: true,
    value(
      this: Uint8Array,
      options: { alphabet: BufferEncoding; omitPadding?: boolean }
    ) {
      return Buffer.from(this).toString(options.alphabet)
    },
  })
  Object.defineProperty(Uint8Array, "fromBase64", {
    configurable: true,
    value(text: string, options: { alphabet: string }) {
      const value = text.replace(/\s/g, "")
      const allowed =
        options.alphabet === "base64url" ? /^[\w-]*=*$/ : /^[\w+/]*=*$/
      if (
        !allowed.test(value) ||
        value.length % 4 === 1 ||
        (value.endsWith("=") && value.length % 4 !== 0) ||
        (options.alphabet === "base64" && /_/.test(value))
      )
        throw new SyntaxError("invalid")
      return Uint8Array.from(Buffer.from(value, "base64"))
    },
  })
}

describe.each([
  ["with the browser's codec", true],
  ["without it", false],
])("base64 %s", (_name, present) => {
  beforeEach(() => {
    vi.resetModules()
    if (present) install()
    else {
      Reflect.deleteProperty(Uint8Array.prototype, "toBase64")
      Reflect.deleteProperty(Uint8Array, "fromBase64")
    }
  })
  afterEach(restore)

  it("writes the same text and reads it back", async () => {
    const { fromB64, fromB64u, toB64, toB64u } = await import("./bytes")
    const all = Uint8Array.from({ length: 256 }, (_, i) => i)
    for (const length of [0, 1, 2, 3, 255, 256]) {
      const bytes = all.slice(256 - length)
      const text = Buffer.from(bytes).toString("base64")
      expect(toB64(bytes)).toBe(text)
      expect(toB64u(bytes)).toBe(Buffer.from(bytes).toString("base64url"))
      expect([...fromB64(text)]).toEqual([...bytes])
      expect([...fromB64u(toB64u(bytes))]).toEqual([...bytes])
      // Values stored by older builds may use the standard alphabet.
      expect([...fromB64u(text)]).toEqual([...bytes])
    }
  })

  it("refuses malformed text", async () => {
    const { Base64Error, fromB64, fromB64uStrict } = await import("./bytes")
    for (const bad of [
      "A",
      "AA",
      "AA=A",
      "A-==",
      "A A=",
      "AAAA    ",
      "AA\n==",
      "AA  ",
      "AAA ",
    ])
      expect(() => fromB64(bad)).toThrow(Base64Error)
    for (const bad of ["A", "A+AA", "AA=="])
      expect(() => fromB64uStrict(bad)).toThrow(Base64Error)
  })
})

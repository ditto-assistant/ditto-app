// bun test scripts/simulator-gates
import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { scanText } from "./pii"
import { scanBuild } from "./prod-clean"

describe("pii", () => {
  test("reserved and first-party addresses pass", () => {
    const text = [
      'email: "maya@northstar.example"',
      'email: "sam@example.com", other: "a@b.example.org"',
      'support: "simulator@heyditto.ai"',
      'jid: "15550100123@s.whatsapp.net", group: "123@g.us"',
      'phone: "+1 555-012-3456"',
      'card: "4242 4242 4242 4242"',
      'postId: "1866204417305190400"',
      'uuid: "00000000-0000-4000-8000-000000000001"',
    ].join("\n")
    expect(scanText("f.ts", text)).toEqual([])
  })

  test("real-looking personal data fails", () => {
    const findings = scanText(
      "f.ts",
      [
        'email: "maya.rivera@gmail.com"',
        'phone: "(415) 867-5309"',
        'card: "4111 1111 1111 1112"',
        'card2: "5500005555555559"',
        'diners: "36227206001239"',
        'visa13: "4222222222222"',
      ].join("\n")
    )
    expect(findings.map((f) => [f.kind, f.line])).toEqual([
      ["email", 1],
      ["phone", 2],
      ["card", 4],
      ["card", 5],
      ["card", 6],
    ])
  })
})

describe("prod-clean", () => {
  const build = (files: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "prod-clean-"))
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(join(dir, name, ".."), { recursive: true })
      writeFileSync(join(dir, name), body)
    }
    return dir
  }

  test("a clean build passes; devtools naming __dittoSimulator is not a marker", () => {
    expect(
      scanBuild(
        build({
          "assets/index.js": 'window.__dittoSimulator?.emitChatFrame("x")',
        })
      )
    ).toEqual([])
  })

  test("simulator code in the build fails", () => {
    const hits = scanBuild(
      build({
        "assets/a.js": "window.__dittoSim={version:1}",
        "assets/b.js": 'const c={domain:"northstar.example"}',
        "index.html": "<script>/* src/simulator/mockFetch.ts */</script>",
      })
    )
    expect(hits.map((h) => h.marker).sort()).toEqual([
      "__dittoSim control API",
      "fixture domain northstar.example",
      "src/simulator module path",
    ])
  })
})

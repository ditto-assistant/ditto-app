#!/usr/bin/env bun
/**
 * The `pii` simulator gate ([simulator.gates] in .ditto/config.toml): the
 * simulator's fixtures and committed videos hold fictional data only
 * ([simulator.policy] fixture_pii = "fictional-only").
 *
 *   bun scripts/simulator-gates/pii.ts            # exit 1 on a finding
 *
 * It fails on, outside test files:
 *   - email addresses outside the reserved example domains (example.com/.org/
 *     .net, *.example, *.test, *.invalid, localhost), Ditto's own heyditto.ai
 *     product addresses, and WhatsApp protocol ids (s.whatsapp.net, g.us);
 *   - North American phone numbers written as phone numbers that are not
 *     fictional 555-01xx numbers;
 *   - Luhn-valid card numbers that are not published processor test cards.
 *
 * Real-looking URLs are not flagged: the app's fixtures link to real public
 * products (GitHub, Slack) on purpose, which is not personal data.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Glob } from "bun"

const root = join(import.meta.dir, "..", "..")

const SCAN = [
  "src/simulator/**/*.{ts,tsx,json}",
  ".ditto/videos/**/*.{json,ts}",
  ".ditto/simulator/**/*.{json,ts}",
]
const EXCLUDED = /(\.test\.|\.spec\.|\/__tests__\/)/

const ALLOWED_EMAIL_DOMAIN =
  /^(([a-z0-9-]+\.)*example\.(com|org|net)|[a-z0-9.-]+\.(example|test|invalid)|localhost|heyditto\.ai|s\.whatsapp\.net|g\.us)$/i
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g
// (555) 012-3456, 555-012-3456, +1 555 012 3456: separators required, so ids
// and timestamps are not phone numbers.
const PHONE =
  /(?<![\w-])(?:\+?1[ .-])?\(?([2-9]\d{2})\)?[ .-](\d{3})[ .-](\d{4})(?![\w-])/g
// Grouped (4242 4242 4242 4242) or a bare 13-16 digit run. Longer bare runs
// are ids (an X post id is 18-19 digits), not cards.
const CARD =
  /(?<![\w-])(?:\d{4}[ -]){3}\d{1,7}(?![\w-])|(?<![\w-])\d{13,16}(?![\w-])/g
// Stripe / Adyen / Braintree published test numbers.
const TEST_CARDS = new Set([
  "4242424242424242",
  "4000056655665556",
  "5555555555554444",
  "2223003122003222",
  "5200828282828210",
  "5105105105105100",
  "378282246310005",
  "371449635398431",
  "6011111111111117",
  "6011000990139424",
  "3056930009020004",
  "36227206271667",
  "3566002020360505",
  "6200000000000005",
  "4000000000000002",
  "4000000000009995",
  "4000000000000077",
  "4111111111111111",
])

function luhn(digits: string): boolean {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return sum % 10 === 0
}

/** A run of one repeated digit, or 0000…0001-style ids, is not a card. */
function placeholderDigits(digits: string): boolean {
  return (
    /^(\d)\1+$/.test(digits) ||
    /^0+\d{0,3}$/.test(digits) ||
    /^(\d)\1{7,}\d{0,4}$/.test(digits)
  )
}

export interface Finding {
  file: string
  line: number
  kind: "email" | "phone" | "card"
  value: string
}

export function scanText(file: string, text: string): Finding[] {
  const findings: Finding[] = []
  const lines = text.split("\n")
  lines.forEach((content, i) => {
    for (const m of content.matchAll(EMAIL)) {
      if (!ALLOWED_EMAIL_DOMAIN.test(m[1]))
        findings.push({ file, line: i + 1, kind: "email", value: m[0] })
    }
    for (const m of content.matchAll(PHONE)) {
      const fictional = m[1] === "555" && m[2].startsWith("01")
      if (!fictional)
        findings.push({ file, line: i + 1, kind: "phone", value: m[0] })
    }
    for (const m of content.matchAll(CARD)) {
      const digits = m[0].replace(/[ -]/g, "")
      if (digits.length < 13 || digits.length > 19) continue
      if (!luhn(digits) || TEST_CARDS.has(digits) || placeholderDigits(digits))
        continue
      findings.push({ file, line: i + 1, kind: "card", value: m[0] })
    }
  })
  return findings
}

async function main(): Promise<number> {
  const findings: Finding[] = []
  let scanned = 0
  for (const pattern of SCAN) {
    for await (const file of new Glob(pattern).scan({ cwd: root, dot: true })) {
      if (EXCLUDED.test(file)) continue
      scanned++
      findings.push(...scanText(file, readFileSync(join(root, file), "utf8")))
    }
  }
  if (findings.length === 0) {
    console.log(`pii: ${scanned} fixture files, no personal data`)
    return 0
  }
  for (const f of findings)
    console.error(`${f.file}:${f.line}: ${f.kind} ${f.value}`)
  console.error(
    `pii: ${findings.length} finding(s) in ${scanned} files. Fixtures must be fictional: use example.com/.org/.net or *.example addresses, 555-01xx numbers and processor test cards.`
  )
  return 1
}

if (import.meta.main) process.exit(await main())

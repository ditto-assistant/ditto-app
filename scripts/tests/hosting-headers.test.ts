import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  getDesktopContentSecurityPolicy,
  withDesktopContentSecurityPolicy,
} from "../../desktop/security"

interface FirebaseHostingHeader {
  key: string
  value: string
}

interface FirebaseHostingHeaderRule {
  source: string
  headers: FirebaseHostingHeader[]
}

interface FirebaseConfig {
  hosting: {
    headers: FirebaseHostingHeaderRule[]
  }
}

const EXPECTED_EXTENSION_ID = "mfomnbkcgpacpknanlcfhbcofpcjjhoh"
const EXPECTED_FRAME_ANCESTORS = `frame-ancestors 'self' chrome-extension://${EXPECTED_EXTENSION_ID}`

test("PUBLISHED_COMPANION_EXTENSION_ID matches the pinned Chrome Web Store ID", () => {
  const source = readRepoFile(
    "desktop/runtime/src/browser-companion-bridge.cjs"
  )
  const match = source.match(
    /^const PUBLISHED_COMPANION_EXTENSION_ID = "([a-p]{32})";$/m
  )
  assert.ok(
    match,
    "desktop/runtime/src/browser-companion-bridge.cjs must pin a 32-char PUBLISHED_COMPANION_EXTENSION_ID"
  )
  assert.equal(match[1], EXPECTED_EXTENSION_ID)
})

function readRepoFile(relativePath: string): string {
  return readFileSync(new URL(`../../${relativePath}`, import.meta.url), "utf8")
}

function parseCloudflareHeaders(content: string): Map<string, string[]> {
  const rules = new Map<string, string[]>()
  let currentPath: string | null = null
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    if (!rawLine.startsWith(" ") && !rawLine.startsWith("\t")) {
      currentPath = trimmed
      if (!rules.has(currentPath)) rules.set(currentPath, [])
      continue
    }
    if (currentPath) {
      rules.get(currentPath)!.push(trimmed)
    }
  }
  return rules
}

test("Firebase Hosting configs set CSP frame-ancestors without X-Frame-Options", () => {
  for (const file of ["firebase.json", "firebase.v2.json"]) {
    const config = JSON.parse(readRepoFile(file)) as FirebaseConfig
    const allRoutesRule = config.hosting.headers.find(
      (rule) => rule.source === "**"
    )
    assert.ok(allRoutesRule, `${file}: missing "**" header rule`)
    assert.ok(
      allRoutesRule.headers.some(
        (header) =>
          header.key === "Content-Security-Policy" &&
          header.value === EXPECTED_FRAME_ANCESTORS
      ),
      `${file}: missing Content-Security-Policy "${EXPECTED_FRAME_ANCESTORS}" on "**"`
    )
    for (const rule of config.hosting.headers) {
      for (const header of rule.headers) {
        assert.notEqual(
          header.key.toLowerCase(),
          "x-frame-options",
          `${file}: must not set X-Frame-Options (blocks Chrome extension side-panel framing)`
        )
      }
    }
    const rootRule = config.hosting.headers.find((rule) => rule.source === "/*")
    assert.ok(
      rootRule?.headers.some(
        (header) =>
          header.key === "Cache-Control" && header.value === "no-store"
      ),
      `${file}: must preserve Cache-Control: no-store on "/*"`
    )
  }
})

test("Cloudflare Pages public/_headers sets matching CSP frame-ancestors without X-Frame-Options", () => {
  const content = readRepoFile("public/_headers")
  const rules = parseCloudflareHeaders(content)
  const allRoutes = rules.get("/*") ?? []
  assert.ok(
    allRoutes.includes(`Content-Security-Policy: ${EXPECTED_FRAME_ANCESTORS}`),
    `public/_headers: missing Content-Security-Policy "${EXPECTED_FRAME_ANCESTORS}" under "/*"`
  )
  for (const [route, headers] of rules.entries()) {
    for (const header of headers) {
      assert.doesNotMatch(
        header,
        /^x-frame-options\s*:/i,
        `public/_headers (${route}): must not set X-Frame-Options`
      )
    }
  }
  assert.ok(
    (rules.get("/sw.js") ?? []).some((h) =>
      h.startsWith("Cache-Control: no-cache, no-store")
    ),
    "public/_headers: must preserve /sw.js Cache-Control"
  )
})

test("Electron desktop CSP stays enforced alongside hosted frame-ancestors header", () => {
  const config = JSON.parse(readRepoFile("firebase.json")) as FirebaseConfig
  const cspHeader = config.hosting.headers
    .find((rule) => rule.source === "**")
    ?.headers.find((header) => header.key === "Content-Security-Policy")
  assert.ok(cspHeader, "firebase.json must define Content-Security-Policy")

  const merged = withDesktopContentSecurityPolicy(
    { "content-security-policy": [cspHeader.value] },
    "https://app.heyditto.ai/",
    "https://app.heyditto.ai"
  )
  assert.deepEqual(merged, {
    "content-security-policy": [
      cspHeader.value,
      getDesktopContentSecurityPolicy(),
    ],
  })
})

test("Ditto Companion extension sidepanel still targets app.heyditto.ai", () => {
  const manifest = JSON.parse(
    readRepoFile("extensions/ditto-companion/manifest.json")
  ) as { content_security_policy?: { extension_pages?: string } }
  assert.match(
    manifest.content_security_policy?.extension_pages ?? "",
    /frame-src https:\/\/app\.heyditto\.ai/
  )
  const sidepanel = readRepoFile("extensions/ditto-companion/sidepanel.html")
  assert.match(
    sidepanel,
    /src="https:\/\/app\.heyditto\.ai\/\?surface=chrome-sidepanel"/
  )
})

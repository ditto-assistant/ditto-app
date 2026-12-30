/**
 * Run the BUILT auth target against an independent loopback API fixture:
 *   bun run build:auth
 *   node --experimental-strip-types scripts/tests/run-browser-test.ts scripts/tests/auth-ssr-smoke.ts
 *
 * Boat only. No Firebase credential or production identity is used. The API
 * fixture records the actual wire requests instead of invoking the form parser.
 */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { mkdir, readdir, stat, writeFile } from "node:fs/promises"
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http"
import { createServer as createPortServer } from "node:net"
import { resolve } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { type BrowserContext, chromium, type Page } from "playwright"

type WireCall = {
  method: string
  path: string
  actor: string
  origin: string
  cookieNames: string[]
  body: Record<string, unknown>
}

const output = resolve(process.env.AUTH_SMOKE_OUTPUT || ".tmp/auth-ssr-smoke")
const artifact = resolve(
  process.env.AUTH_SMOKE_SERVER_ARTIFACT || "apps/auth/dist/server/node.js"
)
const built = await stat(artifact)
async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  return (
    await Promise.all(
      entries.map((entry) =>
        entry.isDirectory()
          ? sourceFiles(resolve(directory, entry.name))
          : Promise.resolve(
              /\.test\./.test(entry.name)
                ? []
                : [resolve(directory, entry.name)]
            )
      )
    )
  ).flat()
}
const watched = [
  ...(await sourceFiles(resolve("apps/auth/src"))),
  resolve("apps/auth/vite.config.ts"),
  ...["button", "card", "input"].map((name) =>
    resolve(`src/components/ui/${name}.tsx`)
  ),
  resolve("src/components/brand/DittoLogo.tsx"),
  resolve("src/lib/brand-icons.tsx"),
  // The Terms + AI consent step shared with the app (DITTO-2792).
  resolve("src/api/aiDataConsentPolicy.ts"),
  resolve("src/api/termsOfServicePolicy.ts"),
  resolve("src/components/AIDataConsentDetails.tsx"),
  ...[
    "ConsentDisclosure.tsx",
    "consentStepCopy.tsx",
    "recordConsent.ts",
    "SignupEmailChoices.tsx",
  ].map((name) => resolve(`src/components/onboarding/${name}`)),
  ...[
    "cn",
    "agentConnectionValue",
    "appConsentScopes",
    "connectionDuration",
    "oauthConsent",
    "oauthRedirect",
    "oauthOptInScopes",
    "oauthSpendingConsent",
  ].map((name) => resolve(`src/lib/${name}.ts`)),
]
const sourceTimes = await Promise.all(
  watched.map(async (path) => ({ path, modified: (await stat(path)).mtimeMs }))
)
const newestSource = sourceTimes.reduce((latest, entry) =>
  entry.modified > latest.modified ? entry : latest
)
assert.ok(
  built.mtimeMs >= newestSource.modified,
  `Stale auth artifact: rebuild after ${newestSource.path}`
)
await mkdir(output, { recursive: true })
const calls: WireCall[] = []
const callbackReferrers: string[] = []
const cases: Array<{
  name: string
  status: "pass" | "fail"
  assertions: number
  error?: string
}> = []
let assertions = 0
let currentPage: Page | undefined
let authOrigin = ""
let apiOrigin = ""
let leakedRequests = 0
let runtimeLog = ""
let completed = false
let bfcacheRestores = 0
const sentinel = "UPSTREAM_PRIVATE_SQL_SENTINEL_2294"
const claudeCodeClient = "https://claude.ai/oauth/claude-code-client-metadata"
const unreachableProfileClient = "https://unreachable.invalid/client.json"
const accounts = {
  "person-a": { email: "a@fixture.invalid", displayName: "Fixture A" },
  "person-b": { email: "b@fixture.invalid", displayName: "Fixture B" },
}

function check(condition: unknown, message: string): asserts condition {
  assertions++
  assert.ok(condition, message)
}

async function runCase(name: string, run: () => Promise<void>) {
  const before = assertions
  try {
    await run()
    cases.push({ name, status: "pass", assertions: assertions - before })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    cases.push({
      name,
      status: "fail",
      assertions: assertions - before,
      error: detail,
    })
    if (currentPage && !currentPage.isClosed())
      await currentPage
        .screenshot({
          path: `${output}/failure-${cases.length}.png`,
          fullPage: true,
        })
        .catch(() => {})
    throw error
  }
}

function cookieJar(request: IncomingMessage): Map<string, string> {
  return new Map(
    (request.headers.cookie || "").split(";").flatMap((pair) => {
      const split = pair.indexOf("=")
      return split > 0
        ? [[pair.slice(0, split).trim(), pair.slice(split + 1).trim()]]
        : []
    })
  )
}

async function requestJSON(
  request: IncomingMessage
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.from(chunk))
  if (!chunks.length) return {}
  return JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>
}

function json(
  response: ServerResponse,
  status: number,
  body: unknown,
  cookies?: string[]
) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Request-Id": "fixture-ref-2294",
    ...(cookies ? { "Set-Cookie": cookies } : {}),
  })
  response.end(JSON.stringify(body))
}

// Whether the fixture backend says a never-expiring consent gets no expiry
// (its rollout is on). A case flips it to check the 30-day copy.
let fixtureUntilRevoked = true

// DITTO-2792: approvals for this client are refused with the backend consent
// gate's consent_required / accept_terms until the acting account has agreed
// to the current Terms and the AI processing notice (pkg/services/consentgate).
const consentGatedClient = "consent-gated-client"
const aiConsentKey = "ai-data-sharing-consent:2026-05-apple-ai-data-sharing"
const fixtureConsent = new Map<string, { terms: boolean; ai: boolean }>()
const consentOf = (actor: string) => {
  if (!fixtureConsent.has(actor))
    fixtureConsent.set(actor, { terms: false, ai: false })
  return fixtureConsent.get(actor)!
}

const fixture = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", apiOrigin || "http://127.0.0.1")
    if (url.pathname === "/callback") {
      callbackReferrers.push(request.headers.referer || "")
      response.writeHead(200, { "Content-Type": "text/plain" })
      response.end("Fixture authorization callback")
      return
    }
    if (url.pathname === "/pwa-shell") {
      response.writeHead(200, { "Content-Type": "text/html" })
      response.end(
        '<!doctype html><html><body><div id="root"></div><script type="module" src="/assets/app.js"></script></body></html>'
      )
      return
    }
    const jar = cookieJar(request)
    const actor = jar.get("__session") || ""
    const body = request.method === "GET" ? {} : await requestJSON(request)
    calls.push({
      method: request.method || "GET",
      path: url.pathname,
      actor,
      origin: request.headers.origin || "",
      cookieNames: [...jar.keys()],
      body,
    })
    const roster = new Set(
      [...jar]
        .filter(([name]) => name.startsWith("__session_a_"))
        .map(([, value]) => value)
    )
    if (actor in accounts) roster.add(actor)
    if (url.pathname === "/api/v5/auth/session" && request.method === "GET") {
      if (!(actor in accounts) && roster.size === 0) {
        json(response, 401, { code: "unauthorized" })
        return
      }
      json(response, 200, {
        userID: actor,
        email: accounts[actor as keyof typeof accounts]?.email || "",
        emailVerified: true,
        canAccess: true,
        accounts: [...roster]
          .filter((id) => id in accounts)
          .map((id) => ({
            userID: id,
            ...accounts[id as keyof typeof accounts],
            emailVerified: true,
            canAccess: true,
            active: id === actor,
          })),
      })
      return
    }
    if (
      url.pathname === "/api/v5/auth/session/switch" &&
      request.method === "POST"
    ) {
      const target = typeof body.userID === "string" ? body.userID : ""
      if (!roster.has(target)) {
        json(response, 401, { code: "session_ended" })
        return
      }
      json(response, 200, { userID: target }, [
        `__session=${target}; Path=/; HttpOnly; SameSite=Lax`,
      ])
      return
    }
    if (
      url.pathname === "/api/v5/auth/session" &&
      request.method === "DELETE"
    ) {
      const target = url.searchParams.get("userID") || ""
      if (!roster.has(target)) {
        json(response, 401, { code: "session_ended" })
        return
      }
      // Only the active account's cookie is expired here, so signing out any
      // other account is refused rather than faked: a caller that names the
      // wrong account fails the case.
      if (target !== actor) {
        json(response, 409, { code: "fixture_signs_out_active_only" })
        return
      }
      json(response, 200, {}, [`__session=; Path=/; Max-Age=0`])
      return
    }
    if (
      url.pathname === "/api/v2/terms-of-service" &&
      request.method === "GET"
    ) {
      json(response, 200, {
        id: 7,
        version: "2.0",
        content:
          "# Terms of Service\n\nYou keep **what you make**.\n\n<script>document.title = 'pwned'</script>",
        published_at: "2026-05-17T00:00:00Z",
      })
      return
    }
    if (url.pathname === `/api/v2/users/${actor}/tos-status`) {
      json(
        response,
        200,
        consentOf(actor).terms
          ? { has_accepted: true, ever_accepted: true, tos_version: "2.0" }
          : { has_accepted: false, ever_accepted: false }
      )
      return
    }
    if (
      url.pathname === "/api/v2/terms-of-service/accept" &&
      request.method === "POST"
    ) {
      if (body.userID !== actor || body.ageAcknowledged !== true) {
        json(response, 400, { code: "fixture_bad_terms_acceptance" })
        return
      }
      consentOf(actor).terms = true
      json(response, 200, { success: true })
      return
    }
    if (url.pathname === "/api/v5/user-acknowledgements") {
      if (request.method === "PUT") {
        if (body.acknowledgementKey === aiConsentKey) consentOf(actor).ai = true
        json(response, 200, body)
        return
      }
      json(response, 200, {
        acknowledgements: consentOf(actor).ai
          ? [{ acknowledgementKey: aiConsentKey }]
          : [],
      })
      return
    }
    if (
      url.pathname ===
      `/api/v5/consent-profile/${encodeURIComponent(claudeCodeClient)}`
    ) {
      // A client-metadata client's profile is only the name its document
      // publishes.
      json(response, 200, {
        appID: claudeCodeClient,
        name: "Claude Code",
        enabled: true,
        rationale: {},
        endpoints: [],
      })
      return
    }
    if (
      url.pathname ===
      `/api/v5/consent-profile/${encodeURIComponent(unreachableProfileClient)}`
    ) {
      // The lookup fails in transport, as a timeout or a dropped connection.
      request.socket.destroy()
      return
    }
    if (url.pathname.startsWith("/api/v5/consent-profile/")) {
      json(response, 200, {
        appID: "fixture-app",
        name: "Fixture Application",
        enabled: true,
        ownerName: "Fixture Organization",
        description: "A fixture requesting consent",
        rationale: {},
        endpoints: [],
      })
      return
    }
    if (url.pathname === "/api/v2/oauth/consent-context") {
      const trusted = url.searchParams.get("client_id") === "trusted-client"
      json(response, 200, {
        isApp: true,
        allowed: true,
        member: trusted,
        external: !trusted,
        trusted,
        canLinkAccounts: false,
        visibility: "public",
        ownerName: "Fixture Organization",
      })
      return
    }
    if (url.pathname === "/api/v5/chat-agents") {
      const prefix = actor === "person-b" ? "b" : "a"
      json(response, 200, {
        agents: [
          { id: "main", name: "Main Agent", kind: "main", status: "active" },
          {
            id: `${prefix}-research`,
            name: `${prefix.toUpperCase()} Research`,
            kind: "chat",
            status: "active",
          },
          {
            id: "hidden-inference",
            name: "Should not be attachable",
            kind: "inference_endpoint",
            status: "active",
          },
        ],
      })
      return
    }
    if (url.pathname === "/api/v5/features") {
      json(response, 200, {
        features: {
          partner_program: true,
          oauth_connections_until_revoked: fixtureUntilRevoked,
        },
      })
      return
    }
    if (/^\/api\/v5\/consent-requests\/[^/]+$/.test(url.pathname)) {
      json(response, 200, {
        consentRequest: {
          consentID: "fixture-request",
          appID: "fixture-app",
          appName: "Fixture Application",
          adminEmail: "admin@fixture.invalid",
          status: "pending",
          requestedScopes: ["memories:read:main", "memories:create:app"],
          approvedScopes: [],
        },
      })
      return
    }
    if (
      /^\/api\/v5\/consent-requests\/[^/]+\/(approve|decline)$/.test(
        url.pathname
      )
    ) {
      json(response, 200, {
        ok: true,
        status: url.pathname.endsWith("/approve") ? "approved" : "declined",
        approvedScopes: body.approvedScopes || [],
        consentID: "fixture-request",
      })
      return
    }
    if (
      url.pathname === "/api/v2/oauth/authorize" ||
      url.pathname === "/api/v2/oauth/deny"
    ) {
      if (body.client_id === "upstream-error") {
        json(response, 500, {
          message: sentinel,
          detail: sentinel,
          ref: "fixture-ref-2294",
        })
        return
      }
      if (
        body.client_id === consentGatedClient &&
        url.pathname.endsWith("/authorize") &&
        !(consentOf(actor).terms && consentOf(actor).ai)
      ) {
        json(response, 403, {
          message: sentinel,
          code: "consent_required",
          action: "accept_terms",
          ref: "fixture-ref-2294",
        })
        return
      }
      const target = new URL(String(body.redirect_uri))
      target.searchParams.set(
        url.pathname.endsWith("/deny") ? "error" : "code",
        url.pathname.endsWith("/deny")
          ? "access_denied"
          : "fixture-authorization-code"
      )
      target.searchParams.set("state", String(body.state))
      json(response, 200, {
        redirect_url: target.href,
        account_links: Array.from(
          { length: Number(body.link_accounts || 0) },
          (_, index) => ({ user_code: `fixture-link-${index}` })
        ),
      })
      return
    }
    if (url.pathname === "/api/v2/mcp/device-verify") {
      json(response, 200, { success: true })
      return
    }
    json(response, 404, { code: "fixture_route_not_implemented" })
  } catch {
    json(response, 500, { code: "fixture_failure" })
  }
})

const trap = createServer((_request, response) => {
  leakedRequests++
  response.writeHead(500)
  response.end("Credentials reached the leak trap")
})

async function listen(
  server: ReturnType<typeof createServer>
): Promise<string> {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  assert.ok(address && typeof address !== "string")
  return `http://127.0.0.1:${address.port}`
}

async function freePort(): Promise<number> {
  const server = createPortServer()
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  assert.ok(address && typeof address !== "string")
  await new Promise<void>((done, reject) =>
    server.close((error) => (error ? reject(error) : done()))
  )
  return address.port
}

function oauthPath(
  scope = "memory:read memory:write offline_access",
  client = "fixture-client"
): string {
  return (
    "/oauth/consent?" +
    new URLSearchParams({
      client_id: client,
      redirect_uri: `${apiOrigin}/callback`,
      response_type: "code",
      state: "fixture-state",
      nonce: "fixture-nonce",
      code_challenge: "fixture-pkce-S256",
      code_challenge_method: "S256",
      scope,
      resource: "https://api.heyditto.ai/mcp",
    })
  )
}

function meaningfulOAuthHTML(html: string): void {
  const text = html
    .replace(/<!--[^]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
  assert.match(html, /data-testid="auth-oauth-consent"/)
  assert.match(html, /name="csrfToken"/)
  assert.match(html, /name="actingUserID"[^>]*value="person-a"/)
  assert.match(text, /Fixture Application/)
  assert.match(text, /Read your memories/)
  assert.match(text, /a@fixture\.invalid/)
}

const mutationCalls = () => calls.filter((call) => call.method !== "GET")
const latestCall = (path: string) =>
  calls.filter((call) => call.path === path && call.method === "POST").at(-1)
const contexts: BrowserContext[] = []
const authPort = await freePort()
apiOrigin = await listen(fixture)
const trapOrigin = await listen(trap)
authOrigin = `http://127.0.0.1:${authPort}`
const runtime = spawn(process.execPath, [artifact], {
  env: {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: String(authPort),
    AUTH_PUBLIC_ORIGIN: authOrigin,
    AUTH_API_BASE_URL: apiOrigin,
  },
  stdio: ["ignore", "pipe", "pipe"],
})
runtime.stdout.on("data", (chunk) => {
  runtimeLog += String(chunk).slice(0, 8000)
})
runtime.stderr.on("data", (chunk) => {
  runtimeLog += String(chunk).slice(0, 8000)
})
const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  process.env.CHROME_BIN,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  chromium.executablePath(),
].find((path) => path && existsSync(path))
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined

async function context(javaScriptEnabled = false): Promise<BrowserContext> {
  assert.ok(browser)
  const created = await browser.newContext({
    javaScriptEnabled,
    viewport: { width: 1280, height: 900 },
    locale: "en-US",
  })
  await created.addCookies([
    {
      name: "__session",
      value: "person-a",
      url: authOrigin,
      httpOnly: true,
      sameSite: "Lax",
    },
    {
      name: "__session_a_0000000000000001",
      value: "person-a",
      url: authOrigin,
      httpOnly: true,
      sameSite: "Lax",
    },
    {
      name: "__session_a_0000000000000002",
      value: "person-b",
      url: authOrigin,
      httpOnly: true,
      sameSite: "Lax",
    },
    { name: "unrelated_cookie", value: "must-not-forward", url: authOrigin },
  ])
  contexts.push(created)
  return created
}

async function open(
  path: string,
  javaScriptEnabled = false
): Promise<{ context: BrowserContext; page: Page }> {
  const created = await context(javaScriptEnabled)
  const page = await created.newPage()
  currentPage = page
  const response = await page.goto(authOrigin + path)
  check(response?.status() === 200, `auth GET should render 200: ${path}`)
  await checkDarkPage(page, path)
  return { context: created, page }
}

let darkPages = 0
/**
 * Every auth page renders dark from the server (DITTO-2489): the Carbon dark
 * palette, a dark canvas, and visible text at WCAG AA contrast (4.5:1, or
 * 3:1 for large text) against whatever it is painted on. Each page checked
 * is also kept as a screenshot.
 */
async function checkDarkPage(page: Page, path: string) {
  const seen = await page.evaluate(() => {
    const root = document.documentElement
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!
    // Resolve any CSS color (oklch, color-mix, rgba) to sRGB over a base.
    const rgb = (color: string, base = "#000"): number[] => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = base
      ctx.fillRect(0, 0, 1, 1)
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3))
    }
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => {
        v /= 255
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    }
    const transparent = (c: string) =>
      !c || c === "transparent" || /rgba\(0, 0, 0, 0\)/.test(c)
    // The painted background: layers from the element up, composited.
    const backdrop = (el: Element | null): number[] => {
      const layers: string[] = []
      for (; el; el = el.parentElement) {
        const c = getComputedStyle(el).backgroundColor
        if (!transparent(c)) layers.push(c)
      }
      let base = "#fff"
      for (const layer of layers.reverse()) {
        const [r, g, b] = rgb(layer, base)
        base = `rgb(${r}, ${g}, ${b})`
      }
      return rgb(base)
    }
    let worst = 99
    let worstText = ""
    let inspected = 0
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      const own = Array.from(el.childNodes).some(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()
      )
      const box = (el as HTMLElement).getBoundingClientRect()
      if (!own || box.width === 0 || box.height === 0) continue
      if (
        el.closest(
          '[disabled], [aria-disabled="true"], [data-disabled], [hidden]'
        )
      )
        continue
      const style = getComputedStyle(el)
      if (style.visibility === "hidden" || Number(style.opacity) === 0) continue
      const back = backdrop(el)
      const fore = rgb(style.color, `rgb(${back.join(", ")})`)
      const [hi, lo] = [lum(fore), lum(back)].sort((a, b) => b - a)
      const ratio = (hi + 0.05) / (lo + 0.05)
      const size = parseFloat(style.fontSize)
      const large =
        size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700)
      const score = large ? (ratio * 4.5) / 3 : ratio
      inspected++
      if (score < worst) {
        worst = score
        worstText = `${el.tagName.toLowerCase()} "${el.textContent!.trim().slice(0, 50)}" ${ratio.toFixed(2)}:1`
      }
    }
    return {
      cls: root.className,
      mode: root.getAttribute("data-ditto-mode"),
      theme: root.getAttribute("data-ditto-theme"),
      scheme: getComputedStyle(root).colorScheme,
      canvas: lum(backdrop(document.body)),
      worst,
      worstText,
      inspected,
    }
  })
  check(
    /\bdark\b/.test(seen.cls) &&
      !/\blight\b/.test(seen.cls) &&
      seen.mode === "dark" &&
      seen.theme === "carbon",
    `auth renders the Carbon dark palette: ${path} (${JSON.stringify(seen)})`
  )
  check(seen.scheme === "dark", `native controls are dark: ${path}`)
  check(seen.canvas < 0.05, `the page canvas is dark: ${path} (${seen.canvas})`)
  check(seen.inspected > 0, `contrast inspected some text: ${path}`)
  check(
    seen.worst >= 4.5,
    `all visible text meets WCAG AA contrast: ${path} (worst ${seen.worstText})`
  )
  darkPages++
  await page.screenshot({
    path: `${output}/dark-${String(darkPages).padStart(2, "0")}-${
      path
        .split("?")[0]
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "") || "root"
    }.png`,
    fullPage: true,
  })
}

try {
  for (let attempt = 0; ; attempt++) {
    if (runtime.exitCode !== null)
      throw new Error(`Auth runtime exited before startup: ${runtimeLog}`)
    try {
      if ((await fetch(authOrigin)).status === 200) break
    } catch {
      /* Wait for our child only. */
    }
    if (attempt >= 150)
      throw new Error(`Auth runtime did not start: ${runtimeLog}`)
    await delay(100)
  }
  browser = await chromium.launch({
    headless: true,
    executablePath: chrome,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  })

  await runCase(
    "Chrome email return serves a private static page",
    async () => {
      const path = "/chrome-email-sign-in.html?state=fixture&oobCode=fixture"
      const backendRequests = calls.length
      const response = await fetch(authOrigin + path)
      const html = await response.text()
      check(response.status === 200, "the exact return path should respond")
      check(
        /id="status"/.test(html),
        "the extension can update the page status"
      )
      check(!/<script\b/.test(html), "the return page has no page scripts")
      check(
        response.headers.get("cache-control") === "no-store",
        "the response is not cached"
      )
      check(
        response.headers.get("referrer-policy") === "no-referrer",
        "the link cannot be sent as a referrer"
      )
      check(
        !response.headers.has("set-cookie"),
        "the return page sets no session cookies"
      )
      const head = await fetch(authOrigin + path, { method: "HEAD" })
      check(
        head.status === 200 && head.headers.get("cache-control") === "no-store",
        "HEAD returns the same uncached status"
      )
      const post = await fetch(authOrigin + path, { method: "POST" })
      check(
        post.status === 405 && post.headers.get("allow") === "GET, HEAD",
        "the return path accepts GET and HEAD only"
      )
      check(
        calls.length === backendRequests,
        "the return path does not call the Ditto API"
      )
    }
  )

  await runCase("SSR assertion rejects an empty PWA shell", async () => {
    const empty = await (await fetch(`${apiOrigin}/pwa-shell`)).text()
    let rejected = false
    try {
      meaningfulOAuthHTML(empty)
    } catch {
      rejected = true
    }
    check(rejected, "the SSR assertion must fail on a script-only PWA shell")
  })

  await runCase(
    "a client-metadata client is named by its document, not its URL",
    async () => {
      const { page } = await open(
        oauthPath("mcp:read mcp:write offline_access", claudeCodeClient)
      )
      const heading = await page.locator("h1").innerText()
      check(
        /Connect Claude Code with Ditto/.test(heading) &&
          !heading.includes(claudeCodeClient),
        `the heading names the client, not its metadata URL: ${heading}`
      )
      check(
        /Client hosted at\s+claude\.ai/.test(
          await page.getByTestId("oauth-client-hosts").innerText()
        ),
        "the client's host stays beside its self-published name"
      )
      check(
        (await page.locator('input[name="connection_name"]').inputValue()) ===
          "Claude Code",
        "the connection is named after the client"
      )
    }
  )

  await runCase(
    "a client-metadata client's failed name lookup still renders consent",
    async () => {
      const { page } = await open(
        oauthPath("mcp:read mcp:write offline_access", unreachableProfileClient)
      )
      check(
        (await page.getByTestId("auth-oauth-consent").count()) === 1 &&
          (await page.locator('input[name="connection_name"]').count()) === 1,
        "the consent form renders without the optional profile"
      )
      check(
        /Client hosted at\s+unreachable\.invalid/.test(
          await page.getByTestId("oauth-client-hosts").innerText()
        ),
        "the client's host is still shown"
      )
    }
  )

  await runCase(
    "JS-disabled OAuth renders app, identity, permissions and native approval",
    async () => {
      const { page } = await open(oauthPath())
      meaningfulOAuthHTML(await page.content())
      check(
        await page.locator('input[name="agent_ids"][value="main"]').isChecked(),
        "the main agent is the fresh default"
      )
      check(
        !(await page.content()).includes("Main Agent"),
        "the main agent shows as Ditto, as in the app"
      )
      check(
        (await page
          .locator('input[name="agent_ids"][value="hidden-inference"]')
          .count()) === 0,
        "unattachable active agents must not be offered"
      )
      await page.screenshot({ path: `${output}/oauth-ssr.png`, fullPage: true })
      // DITTO-2489: no expiry picker; the page says the connection stays
      // until it is disconnected, and that Ditto is not told which account
      // of the app is connecting.
      check(
        (await page
          .locator('select[name="connection_duration"], #oauth-duration')
          .count()) === 0,
        "the consent screen offers no expiry picker"
      )
      const consentText = await page.locator("body").innerText()
      check(
        /stays until you disconnect it/.test(consentText) &&
          !/Allow access for/.test(consentText),
        "the consent screen says the connection lasts until disconnected"
      )
      check(
        /not told which account is connecting/.test(consentText),
        "the naming hint is honest about which account connects"
      )
      // Before the backend's rollout the same consent lasts 30 days, and the
      // page must not promise more.
      fixtureUntilRevoked = false
      try {
        const gated = await context()
        const gatedPage = await gated.newPage()
        await gatedPage.goto(authOrigin + oauthPath())
        const gatedText = await gatedPage.locator("body").innerText()
        check(
          /lasts up to 30 days/.test(gatedText) &&
            !/stays until you disconnect it/.test(gatedText),
          "before the rollout the consent screen says the connection lasts up to 30 days"
        )
        await gated.close()
      } finally {
        fixtureUntilRevoked = true
      }
      const csrf = await page
        .locator('form[action="/auth/oauth/approve"] input[name="csrfToken"]')
        .inputValue()
      const cookie = (await page.context().cookies(authOrigin)).find(
        (item) => item.name === "ditto_auth_csrf"
      )
      check(
        cookie?.value === csrf,
        `native form CSRF must match its cookie (cookie present: ${!!cookie})`
      )
      const nativeSubmit = await page
        .getByRole("button", { name: "Continue", exact: true })
        .evaluate((element) => {
          const button = element as HTMLButtonElement
          return {
            type: button.type,
            form: !!button.form,
            valid: button.form?.checkValidity(),
          }
        })
      check(
        nativeSubmit.type === "submit" &&
          nativeSubmit.form &&
          nativeSubmit.valid,
        `Continue must be a valid native submit button: ${JSON.stringify(nativeSubmit)}`
      )
      let blockedRequest = ""
      let cspFormAction = false
      page.on("requestfailed", (request) => {
        if (new URL(request.url()).pathname === "/auth/oauth/approve")
          blockedRequest = request.failure()?.errorText || "unknown"
      })
      page.on("console", (message) => {
        if (message.text().includes("form-action")) cspFormAction = true
      })
      const [decision] = await Promise.all([
        page
          .waitForResponse(
            (response) =>
              response.request().method() === "POST" &&
              new URL(response.url()).pathname === "/auth/oauth/approve",
            { timeout: 5000 }
          )
          .catch(() => null),
        page.getByRole("button", { name: "Continue", exact: true }).click(),
      ])
      check(
        decision,
        `native POST response missing: requestFailed=${blockedRequest}, CSP form-action=${cspFormAction}`
      )
      const decisionRequest = decision.request()
      const posted = new URLSearchParams(decisionRequest.postData() || "")
      check(
        decision.status() >= 200 && decision.status() < 400,
        `native approve status=${decision.status()}, origin=${decisionRequest.headers().origin}, contentType=${decisionRequest.headers()["content-type"]}, csrfMatches=${posted.get("csrfToken") === csrf}`
      )
      await page.waitForURL(`${apiOrigin}/callback?**`)
      const callbackReferrer = callbackReferrers.at(-1)
      check(
        callbackReferrer === authOrigin + "/",
        "strict-origin callback referrer contains only the auth origin, never OAuth path or parameters"
      )
      const call = latestCall("/api/v2/oauth/authorize")
      check(
        call?.actor === "person-a",
        "approval acts as the displayed account"
      )
      check(
        call?.body.code_challenge === "fixture-pkce-S256" &&
          call.body.nonce === "fixture-nonce",
        "PKCE and nonce survive native POST"
      )
      check(
        call?.body.state === "fixture-state" &&
          call.body.resource === "https://api.heyditto.ai/mcp",
        "state and resource survive native POST"
      )
      check(call?.body.agent_id === "main", "the selected destination is sent")
      check(
        call?.body.authorization_never_expires === true &&
          !("authorization_duration_seconds" in (call?.body ?? {})),
        `a connection asks to last until revoked, with no duration (sent ${JSON.stringify({ never: call?.body.authorization_never_expires, seconds: call?.body.authorization_duration_seconds })})`
      )
    }
  )

  await runCase(
    "consent_required shows the Terms step; agreeing completes the approval",
    async () => {
      fixtureConsent.delete("person-a")
      const { page } = await open(oauthPath(undefined, consentGatedClient))
      const [refused] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            new URL(response.url()).pathname === "/auth/oauth/approve"
        ),
        page.getByRole("button", { name: "Continue", exact: true }).click(),
      ])
      check(
        refused.status() === 200,
        `refused approval renders the step: ${refused.status()}`
      )
      const firstAuthorize = latestCall("/api/v2/oauth/authorize")
      check(
        firstAuthorize?.body.client_id === consentGatedClient,
        "the approval reached the backend and was refused"
      )
      const html = await page.content()
      check(!html.includes(sentinel), "the backend's message is never rendered")
      check(
        (await page.getByTestId("auth-terms-consent").count()) === 1 &&
          (await page.getByTestId("auth-oauth-consent").count()) === 0,
        "the consent step replaces the approval form"
      )
      const text = await page.locator("body").innerText()
      check(
        /Meet Ditto/.test(text) &&
          /consent to Ditto sending my messages, uploads, voice data/.test(
            text
          ) &&
          /Continuing also confirms you're 18 or older\./.test(text) &&
          !/could not be completed/.test(text),
        "the step shows the app's consent copy, not the generic error"
      )
      await checkDarkPage(page, "/auth/oauth/approve (consent step)")

      // The box is required: an unticked Continue posts nothing.
      const before = mutationCalls().length
      const box = page.getByRole("checkbox", {
        name: "I agree to the Terms of Service and to AI processing, and I'm 18 or older.",
      })
      check(
        !(await box.evaluate((element) =>
          (element as HTMLInputElement).form!.checkValidity()
        )),
        "the form is invalid until the box is ticked"
      )
      await page.getByRole("button", { name: "Continue", exact: true }).click()
      await delay(300)
      check(mutationCalls().length === before, "nothing is recorded unticked")

      // The full Terms open without JavaScript and render as text.
      await page.getByText("Read the full Terms of Service").click()
      const terms = page.getByTestId("auth-terms-text")
      check(
        (await terms.isVisible()) &&
          /You keep what you make\./.test(await terms.innerText()) &&
          (await terms.locator("script").count()) === 0 &&
          (await page.title()) !== "pwned",
        "the Terms render as text, never as script"
      )
      await page.screenshot({
        path: `${output}/consent-step.png`,
        fullPage: true,
      })

      let cspFormAction = false
      page.on("console", (message) => {
        if (message.text().includes("form-action")) cspFormAction = true
      })
      await box.check()
      await Promise.all([
        page.waitForURL(`${apiOrigin}/callback?**`),
        page.getByRole("button", { name: "Continue", exact: true }).click(),
      ])
      check(!cspFormAction, "the retried approval may redirect to the callback")
      const callback = new URL(page.url())
      check(
        callback.searchParams.get("code") === "fixture-authorization-code" &&
          callback.searchParams.get("state") === "fixture-state",
        "the original approval completes with its state"
      )
      const accepted = latestCall("/api/v2/terms-of-service/accept")
      check(
        accepted?.actor === "person-a" &&
          accepted.body.tosID === 7 &&
          accepted.body.ageAcknowledged === true &&
          (accepted.body.emailChoices as { onboarding?: boolean })
            ?.onboarding === true,
        `the Terms are recorded as the app records them: ${JSON.stringify(accepted?.body)}`
      )
      const acknowledged = calls
        .filter(
          (call) =>
            call.method === "PUT" &&
            call.path === "/api/v5/user-acknowledgements"
        )
        .at(-1)
      check(
        acknowledged?.actor === "person-a" &&
          acknowledged.body.acknowledgementKey === aiConsentKey,
        "the AI processing consent is recorded"
      )
      const retried = latestCall("/api/v2/oauth/authorize")
      check(
        retried !== firstAuthorize &&
          JSON.stringify(retried?.body) ===
            JSON.stringify(firstAuthorize?.body),
        "the same approval is made again, unchanged"
      )
    }
  )

  await runCase(
    "the consent step's Decline signs this account out and approves nothing",
    async () => {
      fixtureConsent.delete("person-a")
      const { page } = await open(oauthPath(undefined, consentGatedClient))
      await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === "/auth/oauth/approve"
        ),
        page.getByRole("button", { name: "Continue", exact: true }).click(),
      ])
      const before = mutationCalls().length
      const [logout] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            new URL(response.url()).pathname === "/auth/logout"
        ),
        page.getByRole("button", { name: "Decline and sign out" }).click(),
      ])
      check(logout.status() === 303, `decline signs out: ${logout.status()}`)
      check(
        new URLSearchParams(logout.request().postData() || "").get("userID") ===
          "person-a",
        "decline signs out the account the step was shown for"
      )
      const after = mutationCalls().slice(before)
      check(
        after.some(
          (call) =>
            call.method === "DELETE" && call.path === "/api/v5/auth/session"
        ) &&
          !after.some((call) =>
            [
              "/api/v2/terms-of-service/accept",
              "/api/v5/user-acknowledgements",
              "/api/v2/oauth/authorize",
            ].includes(call.path)
          ),
        `decline records no consent and approves nothing: ${after.map((call) => call.method + " " + call.path).join(", ")}`
      )
    }
  )

  await runCase(
    "JS-disabled deny returns the backend access_denied callback",
    async () => {
      const { page } = await open(oauthPath())
      await page.getByRole("button", { name: "Deny", exact: true }).click()
      await page.waitForURL(`${apiOrigin}/callback?**`)
      check(
        new URL(page.url()).searchParams.get("error") === "access_denied",
        "deny follows backend error redirect"
      )
      check(
        latestCall("/api/v2/oauth/deny")?.body.state === "fixture-state",
        "deny retains request state"
      )
    }
  )

  await runCase(
    "credit spending defaults off and exact opted-in cap reaches the API",
    async () => {
      const first = await open(oauthPath("openid credits:spend"))
      check(
        !(await first.page
          .locator('input[name="spending_enabled"]')
          .isChecked()),
        "spending must start unchecked"
      )
      await first.page
        .getByRole("button", { name: "Continue", exact: true })
        .click()
      await first.page.waitForURL(`${apiOrigin}/callback?**`)
      const unchecked = latestCall("/api/v2/oauth/authorize")
      check(
        unchecked?.body.scope === "openid" &&
          unchecked.body.spend_limit_tokens === undefined,
        "unchecked spending never grants a cap"
      )
      const second = await open(oauthPath("openid credits:spend"))
      await second.page.locator('input[name="spending_enabled"]').check()
      await second.page
        .locator('input[name="daily_spend_usd"]')
        .fill("1.123456789")
      await second.page
        .getByRole("button", { name: "Continue", exact: true })
        .click()
      await second.page.waitForURL(`${apiOrigin}/callback?**`)
      const checked = latestCall("/api/v2/oauth/authorize")
      check(
        checked?.body.spend_limit_tokens === 1123456789,
        "daily cap is exact integer tokens"
      )
      check(
        checked?.body.scope === "openid credits:spend",
        "explicit spending preserves only requested scopes"
      )
    }
  )

  await runCase(
    "account switch resets scoped choices and replaces owned-agent options",
    async () => {
      const { page } = await open(
        oauthPath("mcp:write credits:spend partner:crm:read")
      )
      await page.locator('input[name="spending_enabled"]').check()
      await page
        .locator('input[name="confirmed_scope"][value="partner:crm:read"]')
        .check()
      await page.locator('input[name="daily_spend_usd"]').fill("7")
      await page
        .locator('input[name="new_agent_name"]')
        .fill("Account A private name")
      await page.getByText("Switch account", { exact: true }).click()
      await page
        .locator('form[action="/auth/switch"]')
        .filter({ has: page.locator('input[name="userID"][value="person-b"]') })
        .getByRole("button")
        .click()
      await page.waitForLoadState("load")
      check(
        (await page.locator('input[name="actingUserID"]').inputValue()) ===
          "person-b",
        "new page captures account B"
      )
      check(
        !(await page.locator('input[name="spending_enabled"]').isChecked()),
        "switch clears spending consent"
      )
      check(
        !(await page
          .locator('input[name="confirmed_scope"][value="partner:crm:read"]')
          .isChecked()),
        "switch clears optional access"
      )
      check(
        (await page.locator('input[name="daily_spend_usd"]').inputValue()) ===
          "1",
        "switch restores default cap"
      )
      check(
        (await page.locator('input[name="new_agent_name"]').inputValue()) ===
          "",
        "switch clears account A draft choices"
      )
      check(
        (await page
          .locator('input[name="agent_ids"][value="a-research"]')
          .count()) === 0 &&
          (await page
            .locator('input[name="agent_ids"][value="b-research"]')
            .count()) === 1,
        "agent options are scoped to account B"
      )
    }
  )

  await runCase(
    "a concurrent browser account switch cannot retarget a displayed consent",
    async () => {
      const { context: created, page } = await open(
        oauthPath("openid credits:spend")
      )
      await page.locator('input[name="spending_enabled"]').check()
      await page.locator('input[name="daily_spend_usd"]').fill("2")
      await created.addCookies([
        {
          name: "__session",
          value: "person-b",
          url: authOrigin,
          httpOnly: true,
          sameSite: "Lax",
        },
      ])
      await page.getByRole("button", { name: "Continue", exact: true }).click()
      await page.waitForURL(`${apiOrigin}/callback?**`)
      check(
        latestCall("/api/v2/oauth/authorize")?.actor === "person-a",
        "form snapshot retains account A authority"
      )
      check(
        (await created.cookies(authOrigin)).find(
          (cookie) => cookie.name === "__session"
        )?.value === "person-b",
        "internal actor selection must not switch the browser back"
      )
    }
  )

  await runCase(
    "JS-disabled app consent defaults private scopes off and approves an exact subset",
    async () => {
      const { page } = await open("/apps/consent/fixture-request")
      check(
        (await page.locator('[data-testid="auth-app-consent"]').count()) === 1,
        "app consent is SSR markup"
      )
      check(
        !(await page
          .locator('input[name="approved_scope"][value="memories:read:main"]')
          .isChecked()),
        "private Space read starts unchecked"
      )
      check(
        await page
          .locator('input[name="approved_scope"][value="memories:create:app"]')
          .isChecked(),
        "isolated app memory starts checked"
      )
      await page.screenshot({
        path: `${output}/app-consent-ssr.png`,
        fullPage: true,
      })
      await page.getByRole("button", { name: "Approve", exact: true }).click()
      await page.waitForLoadState("load")
      const call = latestCall(
        "/api/v5/consent-requests/fixture-request/approve"
      )
      check(
        JSON.stringify(call?.body.approvedScopes) ===
          JSON.stringify(["memories:create:app"]),
        "only checked app scope reaches approval"
      )
      check(call?.actor === "person-a", "app approval uses displayed account")
      check(
        /connected/i.test(await page.locator("#auth-result-title").innerText()),
        "approval renders a successful completion state"
      )
    }
  )

  await runCase(
    "JS-disabled app consent decline reaches the correct backend route",
    async () => {
      const { page } = await open("/apps/consent/fixture-request")
      await page.getByRole("button", { name: "Decline", exact: true }).click()
      await page.waitForLoadState("load")
      check(
        latestCall("/api/v5/consent-requests/fixture-request/decline")
          ?.actor === "person-a",
        "app decline reaches backend with displayed actor"
      )
      check(
        /declined/i.test(await page.locator("#auth-result-title").innerText()),
        "decline renders its final state"
      )
    }
  )

  await runCase(
    "wrong-origin and wrong-CSRF POSTs perform no backend mutation",
    async () => {
      const { context: created, page } = await open(oauthPath())
      const csrf = await page
        .locator('input[name="csrfToken"]')
        .last()
        .inputValue()
      const snapshot = mutationCalls().length
      for (const invalid of [
        { origin: "https://attacker.invalid", token: csrf },
        { origin: authOrigin, token: "0".repeat(64) },
      ]) {
        const response = await created.request.post(
          `${authOrigin}/auth/oauth/approve`,
          {
            headers: {
              Origin: invalid.origin,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            data: new URLSearchParams({
              csrfToken: invalid.token,
              actingUserID: "person-a",
              returnTo: oauthPath(),
            }).toString(),
          }
        )
        check(
          response.status() === 403,
          "invalid CSRF/origin should return 403"
        )
      }
      check(
        mutationCalls().length === snapshot,
        "rejected browser writes must not invoke even an internal account switch"
      )
    }
  )

  await runCase(
    "link-controlled API origins never receive session cookies",
    async () => {
      const { page } = await open(
        `${oauthPath()}&_api_base=${encodeURIComponent(trapOrigin)}`
      )
      meaningfulOAuthHTML(await page.content())
      check(
        leakedRequests === 0,
        "the _api_base leak trap received no requests"
      )
      // The controlled callback shares a hostname on another port, so browser
      // favicon requests carry host cookies. Only /api/* calls come from the facade.
      const proxied = calls.filter((call) => call.path.startsWith("/api/"))
      check(
        proxied.length > 0,
        "the namespace check must inspect real proxied API requests"
      )
      check(
        proxied.every((call) =>
          call.cookieNames.every(
            (name) =>
              name === "__session" || /^__session_a_[0-9a-f]{16}$/.test(name)
          )
        ),
        "only the auth session namespace is forwarded on every proxied API request"
      )
      check(
        proxied.every((call) => call.origin === authOrigin),
        "server calls use the trusted auth origin"
      )
    }
  )

  await runCase(
    "upstream failures expose a reference without private upstream text",
    async () => {
      const { page } = await open(oauthPath("openid", "upstream-error"))
      await page.getByRole("button", { name: "Continue", exact: true }).click()
      await page.waitForLoadState("load")
      const html = await page.content()
      check(
        html.includes("fixture-ref-2294"),
        "safe error carries the upstream request reference"
      )
      check(
        !html.includes(sentinel),
        "raw upstream sentinel must not reach HTML"
      )
      await checkDarkPage(page, "upstream error")
    }
  )

  await runCase(
    "signed-out sign-in, sign-up and consent pages render dark",
    async () => {
      assert.ok(browser)
      for (const javaScriptEnabled of [false, true]) {
        const created = await browser.newContext({
          javaScriptEnabled,
          viewport: { width: 390, height: 844 },
          locale: "en-US",
        })
        contexts.push(created)
        for (const path of ["/login", "/signup", oauthPath()]) {
          const page = await created.newPage()
          currentPage = page
          const response = await page.goto(authOrigin + path)
          check(
            response?.status() === 200,
            `signed-out auth GET should render 200: ${path}`
          )
          await checkDarkPage(
            page,
            `${javaScriptEnabled ? "js" : "no-js"} signed-out ${path}`
          )
        }
      }
    }
  )

  await runCase(
    "JS-enabled consent downloads only the small auth client and registers no PWA",
    async () => {
      const created = await context(true)
      const page = await created.newPage()
      currentPage = page
      const requests: string[] = []
      const scripts: Array<Promise<{ url: string; bytes: number }>> = []
      const styles: Array<Promise<{ url: string; bytes: number }>> = []
      const sockets: string[] = []
      page.on("request", (request) => {
        requests.push(request.url())
      })
      page.on("websocket", (socket) => {
        sockets.push(socket.url())
      })
      page.on("response", (response) => {
        if (response.request().resourceType() === "script")
          scripts.push(
            response
              .body()
              .then((body) => ({ url: response.url(), bytes: body.length }))
          )
        if (response.request().resourceType() === "stylesheet")
          styles.push(
            response
              .body()
              .then((body) => ({ url: response.url(), bytes: body.length }))
          )
      })
      const response = await page.goto(authOrigin + oauthPath())
      await page.waitForLoadState("networkidle")
      check(
        response?.headers()["cache-control"]?.includes("no-store"),
        "private auth HTML cannot be cached"
      )
      const downloaded = await Promise.all(scripts)
      const downloadedStyles = await Promise.all(styles)
      const bytes = downloaded.reduce((sum, script) => sum + script.bytes, 0)
      await writeFile(
        `${output}/network.json`,
        JSON.stringify(
          {
            authOrigin,
            apiOrigin,
            scripts: downloaded,
            styles: downloadedStyles,
            requests,
            sockets,
            scriptTags: await page.locator("script").evaluateAll((elements) =>
              elements.map((element) => ({
                src: element.getAttribute("src"),
                type: element.getAttribute("type"),
              }))
            ),
          },
          null,
          2
        ) + "\n"
      )
      check(
        downloaded.length > 0 && bytes < 150_000,
        `auth boot should stay small: ${downloaded.length} scripts, ${bytes} bytes`
      )
      check(
        (await page.locator('link[rel="stylesheet"]').count()) > 0 &&
          downloadedStyles.some((style) => style.bytes > 0),
        "auth SSR emits a real initial stylesheet that the browser downloads"
      )
      check(
        requests.every(
          (url) =>
            !/FullApp|ChatFeed|useConversationHistory|firebase|identitytoolkit|securetoken|service-worker|sw\.js/i.test(
              url
            )
        ),
        "no PWA/chat/Firebase script or request at boot"
      )
      check(sockets.length === 0, "consent opens no chat websocket")
      check(
        (await page.evaluate(() =>
          navigator.serviceWorker.getRegistrations().then((rows) => rows.length)
        )) === 0,
        "auth registers no service worker"
      )
      check(
        created.serviceWorkers().length === 0,
        "browser has no service worker process"
      )
    }
  )
  await runCase(
    "trusted identity requests auto-submit once and retain a native fallback",
    async () => {
      const approvals = () =>
        calls.filter(
          (call) =>
            call.path === "/api/v2/oauth/authorize" &&
            call.body.client_id === "trusted-client"
        )
      const before = approvals().length
      const fallback = await open(
        oauthPath("openid email profile", "trusted-client")
      )
      check(
        (await fallback.page
          .locator("form[data-auth-auto-continue='true']")
          .count()) === 1,
        "SSR marks only the verified trusted identity request for continuation"
      )
      check(
        approvals().length === before,
        "GET never approves even a trusted app without JavaScript"
      )
      await fallback.page
        .getByRole("button", { name: "Continue", exact: true })
        .click()
      await fallback.page.waitForURL(`${apiOrigin}/callback?**`)
      check(
        approvals().length === before + 1,
        "trusted sign-in remains usable through native Continue"
      )
      const created = await context(true)
      const page = await created.newPage()
      currentPage = page
      await page.goto(
        authOrigin + oauthPath("openid email profile", "trusted-client")
      )
      await page.waitForURL(`${apiOrigin}/callback?**`)
      await page.waitForLoadState("networkidle")
      check(
        approvals().length === before + 2,
        "tiny client auto-submits exactly one real POST for trusted identity"
      )
    }
  )
  await runCase(
    "Back permits a new native decision; persisted-pageshow guard has a failing control",
    async () => {
      const created = await context(true)
      await created.addInitScript(() => {
        // Register before the real client listener; listeners on window itself
        // retain registration order even when capture is requested later.
        window.addEventListener(
          "pageshow",
          (event) => {
            if (
              (window as Window & { authSmokeSuppressReset?: boolean })
                .authSmokeSuppressReset
            )
              event.stopImmediatePropagation()
          },
          { capture: true }
        )
        window.addEventListener("pageshow", (event) => {
          ;(
            window as Window & { authSmokeRestored?: boolean }
          ).authSmokeRestored = event.persisted
        })
      })
      const page = await created.newPage()
      currentPage = page
      await page.goto(authOrigin + oauthPath())
      await page.waitForLoadState("networkidle")
      await page
        .locator('input[name="connection_name"]')
        .fill("Preserved native choice")
      const first = await page.evaluate(() => {
        const form = document.querySelector<HTMLFormElement>(
          'form[action="/auth/oauth/approve"]'
        )!
        form.dataset.authSubmitted = "true"
        window.dispatchEvent(
          new PageTransitionEvent("pageshow", { persisted: false })
        )
        const initialLatch = form.dataset.authSubmitted === "true"
        // Suppress the app's reset only in this negative-control arm.
        ;(
          window as Window & { authSmokeSuppressReset?: boolean }
        ).authSmokeSuppressReset = true
        form.dataset.authSubmitted = "true"
        window.dispatchEvent(
          new PageTransitionEvent("pageshow", { persisted: true })
        )
        const rejected = !form.dispatchEvent(
          new SubmitEvent("submit", { bubbles: true, cancelable: true })
        )
        ;(
          window as Window & { authSmokeSuppressReset?: boolean }
        ).authSmokeSuppressReset = false
        form.dataset.authSubmitted = "true"
        window.dispatchEvent(
          new PageTransitionEvent("pageshow", { persisted: true })
        )
        const reset = form.dataset.authSubmitted !== "true"
        return { rejected, reset, initialLatch }
      })
      check(
        first.initialLatch,
        "initial pageshow must retain an in-progress submission latch"
      )
      check(
        first.rejected,
        "negative control blocks a second submit when pageshow reset is suppressed"
      )
      check(first.reset, "persisted pageshow clears the stale submission guard")
      check(
        (await page.locator('input[name="connection_name"]').inputValue()) ===
          "Preserved native choice",
        "persisted pageshow resets only the latch and retains native form choices"
      )
      await page
        .locator('input[name="connection_name"]')
        .fill("Back navigation QA")
      await page.getByRole("button", { name: "Continue", exact: true }).click()
      await page.waitForURL(`${apiOrigin}/callback?**`)
      await page.goBack()
      await page.waitForLoadState("networkidle")
      const restored = await page.evaluate(
        () =>
          (window as Window & { authSmokeRestored?: boolean })
            .authSmokeRestored === true
      )
      if (restored) bfcacheRestores++
      if (restored)
        check(
          (await page.locator('input[name="connection_name"]').inputValue()) ===
            "Back navigation QA",
          "actual BFCache restore preserves native choices"
        )
      await page
        .locator('input[name="connection_name"]')
        .fill("Back navigation QA again")
      const before = calls.filter(
        (call) => call.path === "/api/v2/oauth/authorize"
      ).length
      await page.getByRole("button", { name: "Continue", exact: true }).click()
      await page.waitForURL(`${apiOrigin}/callback?**`)
      check(
        calls.filter((call) => call.path === "/api/v2/oauth/authorize")
          .length ===
          before + 1,
        "Back followed by Continue performs a new decision"
      )
    }
  )
  await runCase(
    "old no-referrer policy rejects the same valid native form",
    async () => {
      const created = await context(false)
      let metaReplacements = 0
      let originalHeader = ""
      await created.route("**/oauth/consent?**", async (route) => {
        if (route.request().method() !== "GET") {
          await route.continue()
          return
        }
        const response = await route.fetch()
        const headers = response.headers()
        originalHeader = headers["referrer-policy"] || ""
        const html = await response.text()
        const pattern =
          /(<meta\b[^>]*name="referrer"[^>]*content=")strict-origin(")/g
        metaReplacements += [...html.matchAll(pattern)].length
        await route.fulfill({
          response,
          headers: { ...headers, "referrer-policy": "no-referrer" },
          body: html.replace(pattern, "$1no-referrer$2"),
        })
      })
      const page = await created.newPage()
      currentPage = page
      await page.goto(authOrigin + oauthPath())
      check(
        originalHeader === "strict-origin" && metaReplacements === 1,
        "counterfactual must replace exactly the actual header and one referrer meta"
      )
      const csrf = await page
        .locator('form[action="/auth/oauth/approve"] input[name="csrfToken"]')
        .inputValue()
      check(
        (await created.cookies(authOrigin)).find(
          (cookie) => cookie.name === "ditto_auth_csrf"
        )?.value === csrf,
        "counterfactual still has valid CSRF cookie/form binding"
      )
      const before = mutationCalls().length
      const [decision] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            new URL(response.url()).pathname === "/auth/oauth/approve"
        ),
        page.getByRole("button", { name: "Continue", exact: true }).click(),
      ])
      check(
        decision.request().headers().origin === "null" &&
          decision.status() === 403,
        "old policy must reproduce an opaque Origin and rejection"
      )
      check(
        mutationCalls().length === before,
        "old-policy rejection happens before backend mutation"
      )
    }
  )
  completed = true
} finally {
  await Promise.all(contexts.map((created) => created.close()))
  await browser?.close()
  const ownedPID = runtime.pid
  runtime.kill("SIGTERM")
  await Promise.race([once(runtime, "exit"), delay(3000)])
  if (runtime.exitCode === null) runtime.kill("SIGKILL")
  fixture.closeAllConnections()
  trap.closeAllConnections()
  await Promise.all([
    new Promise<void>((done) => fixture.close(() => done())),
    new Promise<void>((done) => trap.close(() => done())),
  ])
  const report = {
    status:
      completed &&
      cases.length === 21 &&
      cases.every((entry) => entry.status === "pass")
        ? "pass"
        : "fail",
    artifact,
    artifactMtime: built.mtime.toISOString(),
    newestSource,
    authOrigin,
    apiOrigin,
    cases: cases.length,
    assertions,
    darkPagesChecked: darkPages,
    negativeControls: cases.filter(
      (entry) =>
        (entry.name.startsWith("SSR assertion") ||
          entry.name.startsWith("old no-referrer")) &&
        entry.status === "pass"
    ).length,
    backendCalls: calls.length,
    proxiedAPIRequests: calls.filter((call) => call.path.startsWith("/api/"))
      .length,
    callbackBrowserAssetRequests: calls.filter(
      (call) => call.path === "/favicon.ico" && !call.origin
    ).length,
    backendMutations: mutationCalls().length,
    leakedRequests,
    bfcacheRestores,
    syntheticPersistedPageShowChecks: cases.filter(
      (entry) =>
        entry.name.startsWith("Back permits") && entry.status === "pass"
    ).length,
    teardown: {
      inspected: ownedPID ? 1 : 0,
      killed: ownedPID ? 1 : 0,
      spared: 0,
    },
    checks: cases,
  }
  await writeFile(
    `${output}/report.json`,
    JSON.stringify(report, null, 2) + "\n"
  )
  console.log(JSON.stringify(report))
}

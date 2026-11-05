/**
 * Screenshot the BUILT auth target (apps/auth) in every state a person sees,
 * at desktop and phone sizes, light and dark, against a loopback API fixture:
 *
 *   bun run build:auth
 *   bun scripts/tests/auth-visual-capture.ts [--out .tmp/auth-visual/after]
 *   bun scripts/tests/auth-visual-capture.ts --production --out .tmp/auth-visual/prod
 *
 * Boat only. The fixture never talks to Firebase or a real backend; no sign-in
 * handler is ever clicked. `--production` only loads the public sign-in pages
 * (auth.heyditto.ai and app.heyditto.ai) signed out, for comparison.
 */
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer, type IncomingMessage } from "node:http"
import type { AddressInfo } from "node:net"
import { resolve } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { type Browser, chromium } from "playwright"

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(name)
const option = (name: string, fallback: string) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const production = flag("--production")
const output = resolve(
  option("--out", production ? ".tmp/auth-visual/prod" : ".tmp/auth-visual")
)
const sizes = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
] as const
const modes = ["light", "dark"] as const

const accounts: Record<string, { email: string; displayName: string }> = {
  "person-a": { email: "a@fixture.invalid", displayName: "Fixture A" },
  "person-b": { email: "b@fixture.invalid", displayName: "Fixture B" },
}

function jar(request: IncomingMessage): Map<string, string> {
  return new Map(
    (request.headers.cookie || "").split(";").flatMap((pair) => {
      const split = pair.indexOf("=")
      return split > 0
        ? [[pair.slice(0, split).trim(), pair.slice(split + 1).trim()]]
        : []
    })
  )
}

async function body(request: IncomingMessage): Promise<Record<string, any>> {
  let text = ""
  for await (const chunk of request) text += chunk
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    return {}
  }
}

/** Minimal loopback API: only the routes the auth pages read. */
const fixture = createServer(async (request, response) => {
  const url = new URL(request.url || "/", "http://127.0.0.1")
  const send = (status: number, data: unknown) => {
    response.writeHead(status, {
      "Content-Type": "application/json",
      "Request-Id": "fixture-ref-visual",
    })
    response.end(JSON.stringify(data))
  }
  const cookies = jar(request)
  const actor = cookies.get("__session") || ""
  const roster = [...cookies]
    .filter(([name]) => name.startsWith("__session_a_"))
    .map(([, value]) => value)
    .filter((id) => id in accounts)
  const payload = request.method === "GET" ? {} : await body(request)
  if (url.pathname === "/api/v5/auth/session") {
    if (!(actor in accounts)) return send(401, { code: "unauthorized" })
    return send(200, {
      userID: actor,
      email: accounts[actor].email,
      emailVerified: true,
      canAccess: true,
      accounts: roster.map((id) => ({
        userID: id,
        ...accounts[id],
        emailVerified: true,
        canAccess: true,
        active: id === actor,
      })),
    })
  }
  if (url.pathname.startsWith("/api/v5/consent-profile/"))
    return send(200, {
      appID: "fixture-app",
      name: "Fixture Application",
      enabled: true,
      ownerName: "Fixture Organization",
      description: "A fixture requesting consent",
      rationale: {},
      endpoints: [],
    })
  if (url.pathname === "/api/v2/oauth/consent-context")
    return send(200, {
      isApp: true,
      allowed: true,
      member: false,
      external: true,
      trusted: false,
      canLinkAccounts: false,
      visibility: "public",
      ownerName: "Fixture Organization",
    })
  if (url.pathname === "/api/v5/chat-agents")
    return send(200, {
      agents: [
        { id: "main", name: "Main Agent", kind: "main", status: "active" },
        { id: "research", name: "Research", kind: "chat", status: "active" },
      ],
    })
  if (url.pathname === "/api/v5/features")
    return send(200, { features: { partner_program: true } })
  if (
    url.pathname === "/api/v2/oauth/authorize" ||
    url.pathname === "/api/v2/oauth/deny"
  ) {
    if (payload.client_id === "upstream-error")
      return send(500, { message: "fixture", ref: "fixture-ref-visual" })
    return send(200, {
      redirect_url: `http://127.0.0.1:${(fixture.address() as AddressInfo).port}/callback?code=x`,
      account_links: [],
    })
  }
  if (url.pathname === "/callback") {
    response.writeHead(200, { "Content-Type": "text/plain" })
    return response.end("callback")
  }
  send(404, { code: "fixture_route_not_implemented" })
})

async function listen(): Promise<string> {
  await new Promise<void>((done) => fixture.listen(0, "127.0.0.1", done))
  return `http://127.0.0.1:${(fixture.address() as AddressInfo).port}`
}

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done))
  const port = (probe.address() as AddressInfo).port
  await new Promise<void>((done) => probe.close(() => done()))
  return port
}

const chrome = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path))

type Shot = { file: string; url: string; size: string; mode: string }
const shots: Shot[] = []

async function capture(
  browser: Browser,
  name: string,
  url: string,
  options: {
    cookies?: { name: string; value: string }[]
    javaScriptEnabled?: boolean
    before?: (page: import("playwright").Page) => Promise<void>
  } = {}
) {
  for (const size of sizes)
    for (const mode of modes) {
      const context = await browser.newContext({
        viewport: { width: size.width, height: size.height },
        deviceScaleFactor: 2,
        colorScheme: mode,
        locale: "en-US",
        javaScriptEnabled: options.javaScriptEnabled ?? true,
      })
      if (options.cookies?.length)
        await context.addCookies(
          options.cookies.map((cookie) => ({
            ...cookie,
            url: new URL(url).origin,
            httpOnly: true,
            sameSite: "Lax" as const,
          }))
        )
      const page = await context.newPage()
      // The production PWA keeps sockets open and never goes network-idle.
      await page.goto(url, {
        waitUntil: production ? "load" : "networkidle",
        timeout: 45_000,
      })
      if (production) await delay(5_000)
      if (options.before) await options.before(page)
      await page.evaluate(() => document.fonts.ready)
      await delay(400)
      const file = `${output}/${name}-${size.name}-${mode}.png`
      await page.screenshot({ path: file })
      const facts = await page.evaluate(() => {
        const insets = (side: "left" | "right") =>
          [
            ...new Set(
              [
                ...document.querySelectorAll(
                  ".auth-tile, .auth-panel > form, .auth-intro, [data-slot=card-header], [data-slot=card-content] > *"
                ),
              ]
                .filter((el) => el.getBoundingClientRect().width > 0)
                .map((el) => {
                  const card = el.closest(".auth-card")!.getBoundingClientRect()
                  const box = el.getBoundingClientRect()
                  const padded =
                    el.matches("[data-slot=card-header]") ||
                    el.matches(".auth-intro")
                  const style = getComputedStyle(el)
                  return side === "left"
                    ? Math.round(
                        box.left +
                          (padded ? parseFloat(style.paddingLeft) : 0) -
                          card.left -
                          1
                      )
                    : Math.round(
                        card.right -
                          box.right +
                          (padded ? parseFloat(style.paddingRight) : 0) -
                          1
                      )
                })
            ),
          ].sort((a, b) => a - b)
        const body = getComputedStyle(document.body)
        const fonts = [...document.fonts]
          .filter((font) => font.status === "loaded")
          .map((font) => `${font.family} ${font.weight}`)
        return {
          mode: document.documentElement.getAttribute("data-ditto-mode"),
          background: body.backgroundColor,
          fontFamily: body.fontFamily,
          loadedFonts: [...new Set(fonts)],
          wordmarks: document.querySelectorAll("svg[data-ditto-wordmark]")
            .length,
          // Distinct left/right edges (px from the card's inner edge) of the
          // blocks that should share one inset; one value means they line up.
          insetsLeft: insets("left"),
          insetsRight: insets("right"),
        }
      })
      shots.push({ file, url, size: size.name, mode })
      console.log(JSON.stringify({ file, ...facts }))
      await context.close()
    }
}

await mkdir(output, { recursive: true })
const browser = await chromium.launch({
  headless: true,
  executablePath: chrome,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
})
let runtime: ReturnType<typeof spawn> | undefined
try {
  if (production) {
    await capture(browser, "prod-auth-login", "https://auth.heyditto.ai/login")
    await capture(browser, "prod-app-login", "https://app.heyditto.ai/login")
  } else {
    const api = await listen()
    const port = await freePort()
    const origin = `http://127.0.0.1:${port}`
    let log = ""
    runtime = spawn(
      process.execPath,
      [resolve("apps/auth/dist/server/node.js")],
      {
        env: {
          ...process.env,
          HOST: "127.0.0.1",
          PORT: String(port),
          AUTH_PUBLIC_ORIGIN: origin,
          AUTH_API_BASE_URL: api,
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    )
    runtime.stdout?.on("data", (chunk) => (log += chunk))
    runtime.stderr?.on("data", (chunk) => (log += chunk))
    for (let attempt = 0; ; attempt++) {
      try {
        if ((await fetch(origin + "/auth/health")).ok) break
      } catch {
        /* starting */
      }
      if (attempt > 150 || runtime.exitCode !== null)
        throw new Error(`auth runtime did not start: ${log}`)
      await delay(100)
    }
    const signedIn = [
      { name: "__session", value: "person-a" },
      { name: "__session_a_0000000000000001", value: "person-a" },
      { name: "__session_a_0000000000000002", value: "person-b" },
    ]
    const consent = (client: string) =>
      `${origin}/oauth/consent?` +
      new URLSearchParams({
        client_id: client,
        redirect_uri: `${api}/callback`,
        response_type: "code",
        state: "fixture-state",
        code_challenge: "fixture-pkce-S256",
        code_challenge_method: "S256",
        scope: "memory:read memory:write offline_access",
        resource: "https://api.heyditto.ai/mcp",
      })
    await capture(browser, "local-login", `${origin}/login`)
    await capture(browser, "local-login-open", `${origin}/login`, {
      before: async (page) => {
        await page.locator("details summary").first().click()
        // The opened form sits below the fold; show its submit button.
        await page.locator('button[value="signup"]').scrollIntoViewIfNeeded()
      },
    })
    await capture(browser, "local-signed-in", `${origin}/`, {
      cookies: signedIn,
    })
    await capture(browser, "local-consent", consent("fixture-client"), {
      cookies: signedIn,
    })
    await capture(browser, "local-consent-switch", consent("fixture-client"), {
      cookies: signedIn,
      before: async (page) => {
        await page
          .locator('[aria-labelledby="auth-account-heading"] summary')
          .click()
      },
    })
    await capture(browser, "local-consent-actions", consent("fixture-client"), {
      cookies: signedIn,
      before: async (page) => {
        await page
          .locator('form[action="/auth/oauth/approve"] button[type="submit"]')
          .last()
          .scrollIntoViewIfNeeded()
      },
    })
    // Upstream failure through the native form (JS off: no auto-continue).
    await capture(browser, "local-error", consent("upstream-error"), {
      cookies: signedIn,
      javaScriptEnabled: false,
      before: async (page) => {
        await Promise.all([
          page.waitForNavigation({ waitUntil: "networkidle" }),
          page
            .locator(
              'form[action="/auth/oauth/approve"] button[type="submit"]:not([formaction])'
            )
            .first()
            .click(),
        ])
      },
    })
  }
  await writeFile(`${output}/index.json`, JSON.stringify(shots, null, 2))
  console.log(`captured=${shots.length} out=${output}`)
} finally {
  await browser.close()
  runtime?.kill()
  fixture.close()
}

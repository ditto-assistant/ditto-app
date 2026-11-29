import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  AUTH_CONSENT_HEALTH_URL,
  AUTH_CONSENT_REDIRECTS,
  type AuthHealthFetch,
  productionConsentConfig,
  productionConsentEnabled,
} from "./configure-hosting-redirects"

const base = readFileSync(
  new URL("../../firebase.json", import.meta.url),
  "utf8"
)
const healthy = (async () =>
  Response.json({
    service: "ditto-auth",
    rendering: "solid-2-ssr",
  })) as AuthHealthFetch

test("preview-safe config and default-off flag do not make a health request or change bytes", async () => {
  assert.equal(productionConsentEnabled({}), false)
  assert.equal(
    productionConsentEnabled({
      AUTH_CONSENT_ENABLED: "false",
      GITHUB_REF: "refs/heads/main",
    }),
    false
  )
  const unexpected = (async () => {
    throw new Error("Unexpected network request")
  }) as AuthHealthFetch
  assert.equal(await productionConsentConfig(base, false, unexpected), base)
  assert.equal(JSON.parse(base).hosting.redirects, undefined)
  assert.throws(() =>
    productionConsentEnabled({
      AUTH_CONSENT_ENABLED: "true",
      GITHUB_REF: "refs/pull/3860/merge",
    })
  )
})

test("production adds only the exact temporary legacy routes and preserves existing Hosting behavior", async () => {
  assert.equal(
    productionConsentEnabled({
      AUTH_CONSENT_ENABLED: "true",
      GITHUB_REF: "refs/heads/main",
    }),
    true
  )
  const generated = JSON.parse(
    await productionConsentConfig(base, true, healthy)
  )
  assert.deepEqual(generated.hosting.redirects, AUTH_CONSENT_REDIRECTS)
  const unchanged = { ...generated.hosting }
  delete unchanged.redirects
  assert.deepEqual(unchanged, JSON.parse(base).hosting)
  assert.equal(
    await productionConsentConfig(
      JSON.stringify(generated, null, 2) + "\n",
      true,
      healthy
    ),
    JSON.stringify(generated, null, 2) + "\n"
  )
})

test("a positive public health identity is required and requests carry no session credentials", async () => {
  let observed: { url: string; init: RequestInit } | undefined
  await productionConsentConfig(base, true, (async (url, init) => {
    observed = { url: String(url), init: init! }
    return Response.json({ service: "ditto-auth", rendering: "solid-2-ssr" })
  }) as AuthHealthFetch)
  assert.equal(observed!.url, AUTH_CONSENT_HEALTH_URL)
  assert.equal(observed!.init.redirect, "error")
  assert.equal(observed!.init.cache, "no-store")
  assert.equal(new Headers(observed!.init.headers).get("Cookie"), null)
  assert.equal(new Headers(observed!.init.headers).get("Authorization"), null)
  for (const response of [
    new Response("unavailable", { status: 503 }),
    Response.json({ service: "pwa", rendering: "client" }),
    new Response("not JSON"),
  ]) {
    await assert.rejects(
      productionConsentConfig(
        base,
        true,
        (async () => response) as AuthHealthFetch
      )
    )
  }
})

test("existing unrelated redirects survive and conflicting consent rules fail closed", async () => {
  const original = JSON.parse(base)
  original.hosting.redirects = [
    { source: "/old-docs", destination: "/docs", type: 301 },
  ]
  const generated = JSON.parse(
    await productionConsentConfig(JSON.stringify(original), true, healthy)
  )
  assert.deepEqual(
    generated.hosting.redirects.slice(2),
    original.hosting.redirects
  )
  original.hosting.redirects.push({
    source: "/oauth/consent",
    destination: "https://outside.example",
    type: 301,
  })
  await assert.rejects(
    productionConsentConfig(JSON.stringify(original), true, healthy),
    /conflicting/
  )
})

test("production workflow gates generation immediately before live Hosting deploy; previews never invoke it", () => {
  for (const workflowPath of [
    "../../.github/workflows/firebase-hosting-merge.yml",
    "../../.depot/workflows/firebase-hosting-merge.yml",
  ]) {
    const workflow = Bun.YAML.parse(
      readFileSync(new URL(workflowPath, import.meta.url), "utf8")
    ) as {
      jobs: {
        build_and_deploy: {
          steps: Array<{
            name?: string
            if?: string
            run?: string
            uses?: string
          }>
        }
      }
    }
    const steps = workflow.jobs.build_and_deploy.steps
    const index = steps.findIndex(
      (step) => step.name === "Configure production consent redirects"
    )
    assert.ok(index >= 0, `${workflowPath}: missing consent redirect step`)
    assert.equal(
      steps[index].if,
      "vars.AUTH_CONSENT_ENABLED == 'true'",
      workflowPath
    )
    assert.match(steps[index].run!, /configure-hosting-redirects/, workflowPath)
    assert.match(
      steps[index + 1].uses!,
      /firebase-action-hosting-deploy/,
      workflowPath
    )
  }
  const preview = readFileSync(
    new URL(
      "../../.depot/workflows/firebase-hosting-pull-request.yml",
      import.meta.url
    ),
    "utf8"
  )
  assert.doesNotMatch(
    preview,
    /configure-hosting-redirects|AUTH_CONSENT_ENABLED/
  )
})

test("Workbox consent exclusions preserve its user-controlled activation policy", async () => {
  const source = readFileSync(
    new URL("../../vite.config.ts", import.meta.url),
    "utf8"
  )
  const expression = source.match(
    /navigateFallbackDenylist:\s*(\[[\s\S]*?\n\s*\]),/
  )?.[1]
  assert.ok(expression, "actual Workbox config must contain its denylist")
  const denylist = new Function("return " + expression)() as RegExp[]
  // Exercise Workbox's own navigation matcher using the actual configured rules.
  Object.assign(globalThis, {
    self: globalThis,
    location: new URL("https://app.heyditto.ai/"),
  })
  const { NavigationRoute } = await import("workbox-routing/NavigationRoute.js")
  const route = new NavigationRoute(
    () => Promise.resolve(new Response("PWA")),
    { denylist }
  )
  const matches = (path: string, candidate = route) =>
    Boolean(
      candidate.match({
        url: new URL(path, "https://app.heyditto.ai"),
        request: { mode: "navigate" } as Request,
        sameOrigin: true,
        event: {} as Parameters<typeof route.match>[0]["event"],
      })
    )
  for (const path of [
    "/oauth/consent?state=encoded%2Bstate",
    "/apps/consent",
    "/apps/consent/req_A-1?state=x",
    "/api/v5/auth/session",
    "/__/auth/handler",
    "/connect/desktop-google",
  ])
    assert.equal(matches(path), false, path)
  for (const path of [
    "/apps",
    "/apps/consent-help",
    "/chat/thread-1",
    "/login",
  ])
    assert.equal(matches(path), true, path)
  const withoutFix = new NavigationRoute(
    () => Promise.resolve(new Response("PWA")),
    { denylist: denylist.filter((rule) => !rule.test("/apps/consent/request")) }
  )
  assert.equal(
    matches("/apps/consent/request", withoutFix),
    true,
    "negative control must recover the cached-shell bug"
  )
  assert.match(source, /skipWaiting:\s*false/)
  assert.match(source, /clientsClaim:\s*false/)
  assert.match(source, /registerType:\s*["']prompt["']/)
})

import { strict as assert } from "node:assert"
import { afterEach, test } from "node:test"
import {
  assertConsentOrigin,
  assertLaneDiscovery,
  assertWrongRedirectsRefused,
  backroomLane,
  BackroomOAuthSkip,
  checkProductionDiscoveryAbsent,
  expectedConsentOrigin,
  refusalAccount,
} from "./backroomPreviewOAuth"

// The smoke gates decide between pass, skip and fail without a browser, so
// they are tested here against a stubbed fetch.

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

function stubFetch(handler: (url: URL) => Response): string[] {
  const seen: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input.toString())
    seen.push(url.href)
    return handler(url)
  }) as typeof fetch
  return seen
}

const lane = backroomLane("br", 158)

test("lane naming matches the backend contract", () => {
  assert.deepEqual(lane, {
    kind: "br",
    number: 158,
    api: "https://br-158-api.heyditto.ai",
    backroom: "https://br-158-backroom.heyditto.ai",
    clientId: "preview-backroom-br-158",
    callback: "https://br-158-backroom.heyditto.ai/auth/callback",
  })
})

test("production discovery: 404 passes, HTML catch-all skips, a client fails", async () => {
  stubFetch(() => new Response("", { status: 404 }))
  assert.equal((await checkProductionDiscoveryAbsent()).status, "pass")

  stubFetch(
    () =>
      new Response("<html></html>", {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      })
  )
  assert.equal((await checkProductionDiscoveryAbsent()).status, "skipped")

  stubFetch(() =>
    Response.json({
      issuer: "https://api.heyditto.ai",
      client_id: "preview-backroom-pr-1",
      redirect_uri: "x",
    })
  )
  await assert.rejects(checkProductionDiscoveryAbsent(), /naming client/)
})

test("lane discovery skips an older lane and fails a foreign document", async () => {
  for (const response of [
    () => new Response("not found", { status: 404 }),
    () =>
      new Response("<html></html>", {
        headers: { "Content-Type": "text/html" },
      }),
  ]) {
    stubFetch(response)
    await assert.rejects(
      assertLaneDiscovery(lane),
      (error) => error instanceof BackroomOAuthSkip
    )
  }

  const good = {
    issuer: lane.api,
    client_id: lane.clientId,
    redirect_uri: lane.callback,
  }
  stubFetch(() => Response.json(good))
  assert.match(await assertLaneDiscovery(lane), /preview-backroom-br-158/)

  for (const change of [
    { issuer: "https://br-159-api.heyditto.ai" },
    { client_id: "preview-backroom-pr-158" },
    { redirect_uri: lane.callback + "/" },
  ]) {
    stubFetch(() => Response.json({ ...good, ...change }))
    await assert.rejects(
      assertLaneDiscovery(lane),
      (error) =>
        !(error instanceof BackroomOAuthSkip) &&
        /Lane discovery/.test(String(error))
    )
  }
})

test("redirect allowlist: wrong redirects must 400 and the exact one must redirect", async () => {
  const exact = (url: URL) =>
    url.searchParams.get("redirect_uri") === lane.callback
  const seen = stubFetch((url) =>
    exact(url)
      ? new Response("", { status: 302, headers: { Location: "/consent" } })
      : new Response("", { status: 400 })
  )
  assert.match(
    await assertWrongRedirectsRefused(lane),
    /→ 400; exact callback → 302/
  )
  for (const href of seen) {
    const url = new URL(href)
    assert.equal(url.origin + url.pathname, lane.api + "/authorize")
    assert.equal(url.searchParams.get("client_id"), lane.clientId)
    assert.equal(url.searchParams.get("code_challenge_method"), "S256")
  }

  // A lane that accepts any redirect fails.
  stubFetch(() => new Response("", { status: 302 }))
  await assert.rejects(assertWrongRedirectsRefused(lane), /did not refuse/)

  // A lane that refuses everything fails the positive control.
  stubFetch(() => new Response("", { status: 400 }))
  await assert.rejects(
    assertWrongRedirectsRefused(lane),
    /exact callback answered 400/
  )
})

test("consent must come from exactly this lane's consent frontend", () => {
  const pr = backroomLane("pr", 3260)
  assert.equal(expectedConsentOrigin(pr), "https://pr-3260-app.heyditto.ai")
  assert.equal(expectedConsentOrigin(lane), "https://staging-app.heyditto.ai")
  assert.match(
    assertConsentOrigin(pr, "https://pr-3260-app.heyditto.ai"),
    /consent on/
  )
  assert.match(
    assertConsentOrigin(lane, "https://staging-app.heyditto.ai"),
    /consent on/
  )
  assert.equal(assertConsentOrigin(pr, ""), "no consent screen observed")
  for (const [target, origin] of [
    [pr, "https://app.heyditto.ai"],
    [pr, "https://pr-3261-app.heyditto.ai"],
    [pr, "https://staging-app.heyditto.ai"],
    [lane, "https://app.heyditto.ai"],
    [lane, "https://pr-158-app.heyditto.ai"],
    [lane, "https://br-158-app.heyditto.ai"],
  ] as const)
    assert.throws(() => assertConsentOrigin(target, origin), /expected/)
})

test("the refusal account never has a Backroom role", () => {
  const roster = (
    ...accounts: Array<{ handle: string; backroomRole?: string }>
  ) => accounts
  // `member` preferred when it is ordinary.
  assert.equal(
    refusalAccount(
      roster(
        { handle: "hero" },
        { handle: "member" },
        { handle: "staff-admin", backroomRole: "admin" }
      ),
      "hero"
    )?.handle,
    "member"
  )
  // A `member` given a role is skipped in favour of the ordinary primary.
  assert.equal(
    refusalAccount(
      roster({ handle: "hero" }, { handle: "member", backroomRole: "viewer" }),
      "hero"
    )?.handle,
    "hero"
  )
  // A staff primary is never chosen; any other ordinary account is.
  assert.equal(
    refusalAccount(
      roster({ handle: "hero", backroomRole: "admin" }, { handle: "friend" }),
      "hero"
    )?.handle,
    "friend"
  )
  // An all-staff roster has no refusal account: the check is skipped.
  assert.equal(
    refusalAccount(
      roster(
        { handle: "member", backroomRole: "viewer" },
        { handle: "hero", backroomRole: "admin" }
      ),
      "hero"
    ),
    undefined
  )
})

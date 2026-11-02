import { strict as assert } from "node:assert"
import { test } from "node:test"
import {
  type JarCookie,
  laneCookieGeneration,
  laneWritesHostOnlyCookies,
  sessionCookieScope,
} from "./sessionCookieScope"

// The smoke reads the jar of a real lane; these are the jars each backend
// generation leaves behind, so every branch of the row is decided here.

const apiHost = "pr-7-api.heyditto.ai"
const shareHost = "pr-7-share.heyditto.ai"
const laneHosts = new Set([apiHost, shareHost])
const secret = "eyJhbGciOiJSUzI1NiJ9.secret-cookie-value"
const cookie = (name: string, domain: string): JarCookie => ({
  name,
  value: secret,
  domain,
})
const scope = (jar: JarCookie[]) => sessionCookieScope(jar, apiHost, laneHosts)

test("passes host-only lane cookies on the API host", () => {
  const verdict = scope([
    cookie("__Host-session_pr_7", apiHost),
    cookie("__Host-session_pr_7_a_0123456789abcdef", apiHost),
    cookie("theme", ".heyditto.ai"),
  ])
  assert.equal(verdict.status, "pass")
  assert.match(verdict.detail, /2 session cookies, all host-only on pr-7-api/)
})

test("warns, without failing, on a lane backend from before DITTO-325", () => {
  // Every cookie escaped and none sits on the API host: the row must name
  // what escaped, not claim that nothing was checked.
  const verdict = scope([
    cookie("__session_pr_7", ".heyditto.ai"),
    cookie("__session_pr_7_a_0123456789abcdef", ".heyditto.ai"),
  ])
  assert.equal(verdict.status, "warn")
  assert.match(verdict.detail, /predates DITTO-325/)
  assert.match(verdict.detail, /__session_pr_7@\.heyditto\.ai/)
  assert.match(
    verdict.detail,
    /__session_pr_7_a_0123456789abcdef@\.heyditto\.ai/
  )
  assert.doesNotMatch(verdict.detail, /nothing was checked/)
  assert.ok(!verdict.detail.includes(secret))
})

test("fails a lane that writes host-only cookies and still leaks one", () => {
  const verdict = scope([
    cookie("__Host-session_pr_7", apiHost),
    cookie("__session_pr_7_a_0123456789abcdef", ".heyditto.ai"),
  ])
  assert.equal(verdict.status, "fail")
  assert.match(verdict.detail, /^1 of 2 session cookies leave the lane/)
  assert.ok(!verdict.detail.includes(secret))
})

test("fails a legacy lane name that is not on the parent domain", () => {
  // No backend writes this; only the known parent-domain shape is excused.
  const verdict = scope([cookie("__session_pr_7", "pr-7-app.heyditto.ai")])
  assert.equal(verdict.status, "fail")
  assert.match(verdict.detail, /__session_pr_7@pr-7-app\.heyditto\.ai/)
})

test("fails a parent-domain session cookie outside the legacy lane names", () => {
  // Production's own name, or any new name, written by a lane is not the
  // known pre-DITTO-325 shape.
  for (const name of ["__session", "__session_a_0123456789abcdef"]) {
    const verdict = scope([cookie(name, ".heyditto.ai")])
    assert.equal(verdict.status, "fail", name)
    assert.match(verdict.detail, /leave the lane/, name)
  }
})

test("fails a host-only session cookie on a host outside the lane", () => {
  const verdict = scope([
    cookie("__Host-session_pr_7", apiHost),
    cookie("__Host-session_pr_8", "pr-8-api.heyditto.ai"),
  ])
  assert.equal(verdict.status, "fail")
  assert.match(verdict.detail, /__Host-session_pr_8@pr-8-api\.heyditto\.ai/)
})

test("fails when nothing could be checked", () => {
  assert.deepEqual(scope([cookie("theme", ".heyditto.ai")]), {
    status: "fail",
    detail: "no session cookie in the jar, so nothing was checked",
  })
  const shareOnly = scope([
    cookie("__Host-session_pr_7", "pr-7-share.heyditto.ai"),
  ])
  assert.equal(shareOnly.status, "fail")
  assert.match(shareOnly.detail, /no session cookie on pr-7-api/)
})

test("tells the cookie generations apart for the share stage", () => {
  // A DITTO-325 lane: the share host has its own sessions, reached by bridge.
  assert.equal(
    laneWritesHostOnlyCookies([
      cookie("theme", ".heyditto.ai"),
      cookie("__Host-session_pr_7", apiHost),
    ]),
    true
  )
  // An older lane, production's own cookies, or nothing at all: the share
  // host sees the parent-domain cookies and renders its roster directly.
  for (const jar of [
    [
      cookie("__session_pr_7", ".heyditto.ai"),
      cookie("__session_pr_7_a_0123456789abcdef", ".heyditto.ai"),
    ],
    [cookie("__session", ".heyditto.ai")],
    [],
  ])
    assert.equal(laneWritesHostOnlyCookies(jar), false)
})

test("tells a pre-DITTO-325 lane behind the host-only guard apart", () => {
  // The lane routes' Caddy guard strips Domain from an older backend's
  // cookies, so its old names stay on the API host. The row passes, since
  // nothing rides on .heyditto.ai, but says which generation this is.
  const guarded = [
    cookie("__session_pr_7", apiHost),
    cookie("__session_pr_7_a_0123456789abcdef", apiHost),
    cookie("theme", ".heyditto.ai"),
  ]
  assert.equal(laneCookieGeneration(guarded), "legacy-guarded")
  assert.equal(laneWritesHostOnlyCookies(guarded), false)
  const verdict = scope(guarded)
  assert.equal(verdict.status, "pass")
  assert.match(
    verdict.detail,
    /pre-DITTO-325 backend behind the host-only cookie guard$/
  )
  assert.ok(!verdict.detail.includes(secret))

  assert.equal(
    laneCookieGeneration([cookie("__Host-session_pr_7", apiHost)]),
    "host-only"
  )
  assert.equal(
    laneCookieGeneration([
      cookie("__session_pr_7", ".heyditto.ai"),
      cookie("__session_pr_7_a_0123456789abcdef", ".heyditto.ai"),
    ]),
    "legacy"
  )
  for (const jar of [[cookie("__session", ".heyditto.ai")], []])
    assert.equal(laneCookieGeneration(jar), "unknown")
  // A current lane's pass carries no generation note.
  assert.doesNotMatch(
    scope([cookie("__Host-session_pr_7", apiHost)]).detail,
    /guard/
  )
})

test("requires the share row's own session on the share host", () => {
  // After the bridge the share host must hold a session of its own; the API
  // host's cookies alone do not show that it issued one.
  const apiOnly = [
    cookie("__Host-session_pr_7", apiHost),
    cookie("__Host-session_pr_7_a_0123456789abcdef", apiHost),
  ]
  const shareRow = sessionCookieScope(apiOnly, shareHost, laneHosts)
  assert.equal(shareRow.status, "fail")
  assert.match(shareRow.detail, /no session cookie on pr-7-share\.heyditto\.ai/)
  assert.equal(
    sessionCookieScope(
      [...apiOnly, cookie("__Host-session_pr_7", shareHost)],
      shareHost,
      laneHosts
    ).status,
    "pass"
  )
})

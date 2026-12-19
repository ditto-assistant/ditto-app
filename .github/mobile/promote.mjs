import { sign } from "node:crypto"
import assert from "node:assert/strict"

export function code(version) {
  assert(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version), "Invalid release version")
  return version.split(".").reduce((v, n) => 1000 * v + Number(n), 0)
}

function jwt(key, header, claims) {
  const enc = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url")
  const iat = Math.floor(Date.now() / 1000)
  const body =
    enc({ typ: "JWT", ...header }) +
    "." +
    enc({ iat, exp: iat + 600, ...claims })
  return (
    body +
    "." +
    sign("sha256", Buffer.from(body), {
      key,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url")
  )
}

async function request(url, options) {
  const res = await fetch(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) {
    const info = await res.json().catch(() => ({}))
    throw new Error(
      [
        options.method,
        new URL(url).pathname,
        res.status,
        info.error?.status,
        ...(info.errors ?? []).map((e) => e.code),
      ].join(" ")
    )
  }
  return res.status === 204 ? {} : res.json()
}

function api(base, token) {
  assert(token)
  return (path, method = "GET", body) =>
    request(base + path, {
      method,
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    })
}

const notes = "This update includes bug fixes and performance improvements."

export async function play(call, version, apply) {
  const target = code(version)
  const history = (await call("/tracks/production/releases")).releases
  assert(history?.length, "No production history")
  if (
    history.some(
      (r) => r.releaseLifecycleState !== "RELEASE_LIFECYCLE_STATE_PUBLISHED"
    )
  )
    return "Hold: check existing Play release or review"
  const edit = "/edits/" + (await call("/edits", "POST", {})).id
  let committed = false
  try {
    const track = async (name) => {
      const { releases } = await call(edit + "/tracks/" + name)
      assert(
        releases?.length === 1 &&
          releases[0].status === "completed" &&
          releases[0].versionCodes?.length === 1,
        "Expected one complete release per track. Check staged rollouts or drafts."
      )
      const current = Number(releases[0].versionCodes[0])
      assert(Number.isSafeInteger(current) && current > 0)
      return current
    }
    if ((await track("production")) >= target) return "Already current"
    assert.equal(
      await track("internal"),
      target,
      "Internal build changed or missing"
    )
    if (!apply) return "Eligible for Play production"
    await call(edit + "/tracks/production", "PUT", {
      track: "production",
      releases: [
        {
          name: version + " (" + target + ")",
          versionCodes: [String(target)],
          status: "completed",
          releaseNotes: [{ language: "en-US", text: notes }],
        },
      ],
    })
    await call(edit + ":validate", "POST")
    await call(
      edit + ":commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW",
      "POST"
    )
    committed = true
    return "Committed Play production " + version
  } finally {
    if (!committed) await call(edit, "DELETE")
  }
}

const app = "6762637869"
const ref = (type, id) => ({ data: { type, id } })
export async function apple(call, version, apply) {
  const target = code(version)
  const list = async (path) => {
    const result = await call(path)
    assert(!result.links?.next, "Unexpected pagination")
    return result.data
  }
  const versions = await list(
    "/apps/" +
      app +
      "/appStoreVersions?filter[platform]=IOS&filter[appVersionState]=READY_FOR_DISTRIBUTION"
  )
  assert.equal(versions.length, 1, "Missing live version")
  if (code(versions[0].attributes.versionString) >= target)
    return "Already current"
  const pending = await list(
    "/apps/" +
      app +
      "/reviewSubmissions?filter[platform]=IOS&filter[state]=READY_FOR_REVIEW,WAITING_FOR_REVIEW,IN_REVIEW,UNRESOLVED_ISSUES,CANCELING,COMPLETING"
  )
  if (pending.length) return "Hold: existing Apple submission"
  const drafts = await list(
    "/apps/" +
      app +
      "/appStoreVersions?filter[platform]=IOS&filter[appVersionState]=PREPARE_FOR_SUBMISSION,READY_FOR_REVIEW,REJECTED,METADATA_REJECTED,DEVELOPER_REJECTED,INVALID_BINARY,PENDING_DEVELOPER_RELEASE,PENDING_APPLE_RELEASE,PROCESSING_FOR_DISTRIBUTION,WAITING_FOR_EXPORT_COMPLIANCE,WAITING_FOR_REVIEW,IN_REVIEW,ACCEPTED"
  )
  if (drafts.length) return "Hold: existing Apple version"
  const builds = await list(
    "/builds?filter[app]=" +
      app +
      "&filter[preReleaseVersion.platform]=IOS&filter[preReleaseVersion.version]=" +
      version +
      "&filter[version]=" +
      target +
      "&filter[expired]=false&filter[processingState]=VALID"
  )
  assert(
    builds.length === 1 && builds[0].attributes.version === String(target),
    "Missing processed TestFlight build"
  )
  if (!apply) return "Eligible for App Review"
  const create = async (type, attributes, relationships) =>
    (
      await call("/" + type, "POST", {
        data: { type, attributes, relationships },
      })
    ).data.id
  const update = async (type, id, attributes) =>
    call("/" + type + "/" + id, "PATCH", { data: { type, id, attributes } })
  const id = await create(
    "appStoreVersions",
    { platform: "IOS", versionString: version, releaseType: "AFTER_APPROVAL" },
    { app: ref("apps", app), build: ref("builds", builds[0].id) }
  )
  const locales = await list(
    "/appStoreVersions/" + id + "/appStoreVersionLocalizations"
  )
  const us = locales.find((l) => l.attributes.locale === "en-US")
  assert(us, "Missing inherited US listing")
  await update("appStoreVersionLocalizations", us.id, { whatsNew: notes })
  const submission = await create(
    "reviewSubmissions",
    { platform: "IOS" },
    { app: ref("apps", app) }
  )
  await create("reviewSubmissionItems", undefined, {
    reviewSubmission: ref("reviewSubmissions", submission),
    appStoreVersion: ref("appStoreVersions", id),
  })
  const items = await list(
    "/reviewSubmissions/" + submission + "/items?include=appStoreVersion"
  )
  assert(
    items.length === 1 && items[0].relationships.appStoreVersion.data.id === id,
    "Review contents changed"
  )
  await update("reviewSubmissions", submission, { submitted: true })
  return "Sent Apple version " + version + " for review " + submission
}

async function main({
  PLATFORM,
  VERSION,
  APPLY,
  PLAY_KEY,
  ASC_KEY,
  KEY_ID,
  ISSUER,
}) {
  const apply = APPLY === "true"
  if (PLATFORM === "android") {
    const { client_email, private_key } = parseKey(PLAY_KEY)
    const aud = "https://oauth2.googleapis.com/token"
    const assertion = jwt(
      private_key,
      { alg: "RS256" },
      {
        iss: client_email,
        aud,
        scope: "https://www.googleapis.com/auth/androidpublisher",
      }
    )
    const { access_token } = await request(aud, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    })
    return play(
      api(
        "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/ai.omniaura.ditto",
        access_token
      ),
      VERSION,
      apply
    )
  }
  assert.equal(PLATFORM, "ios")
  const token = jwt(
    Buffer.from(ASC_KEY, "base64"),
    { alg: "ES256", kid: KEY_ID },
    { iss: ISSUER, aud: "appstoreconnect-v1" }
  )
  return apple(
    api("https://api.appstoreconnect.apple.com/v1", token),
    VERSION,
    apply
  )
}
function parseKey(text) {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error("Invalid Play credential JSON")
  }
}

if (import.meta.main) {
  const result = await main(process.env)
  console.log(result.startsWith("Hold:") ? "::warning::" + result : result)
}

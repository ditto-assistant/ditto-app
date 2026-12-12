import { readFile } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"

const [, , archive, version] = process.argv
const publisher = process.env.CHROME_WEB_STORE_PUBLISHER_ID
const item = "mfomnbkcgpacpknanlcfhbcofpcjjhoh"
const accessToken = process.env.CHROME_WEB_STORE_ACCESS_TOKEN

if (
  !archive ||
  !/^\d+\.\d+\.\d+$/.test(version ?? "") ||
  !/^[a-z0-9-]+$/i.test(publisher ?? "") ||
  !accessToken
) {
  throw new Error(
    "Provide the package, release version, publisher ID, and Chrome Web Store token."
  )
}

const resource = `publishers/${publisher}/items/${item}`
const revisionUrl = `https://chromewebstore.googleapis.com/v2/${resource}`
const uploadUrl = `https://chromewebstore.googleapis.com/upload/v2/${resource}:upload`

// Share one deadline across status, upload, polling and publication. Leave
// two minutes of the ten-minute job and token lifetime for setup and cleanup.
const deadline = AbortSignal.timeout(8 * 60_000)

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    redirect: "error",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...options.headers,
    },
    signal: AbortSignal.any([deadline, AbortSignal.timeout(90_000)]),
  })
  // Proxies can return an empty response or HTML. Keep the HTTP status
  // without printing an untrusted response body to the Actions log.
  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(
      `Chrome Web Store ${response.status}: ${payload?.error?.message ?? "request failed"}`
    )
  }
  if (payload?.itemId !== item) {
    throw new Error("Chrome Web Store returned an unexpected item ID.")
  }
  return payload
}

function isAtLeastRelease(chromeVersion) {
  if (typeof chromeVersion !== "string") return false
  const publishedParts = chromeVersion.split(".").map(Number)
  const releaseParts = version.split(".").map(Number)
  for (
    let index = 0;
    index < Math.max(publishedParts.length, releaseParts.length);
    index++
  ) {
    const difference = (publishedParts[index] ?? 0) - (releaseParts[index] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return true
}

function containsVersion(revision) {
  return revision?.distributionChannels?.some(
    (channel) => channel.crxVersion === version
  )
}

const status = await request(`${revisionUrl}:fetchStatus`)
if (status.takenDown || status.warned) {
  throw new Error(
    "Resolve the Chrome Web Store policy issue before releasing a new version."
  )
}
const submitted = status.submittedItemRevisionStatus
const publishedChannels =
  status.publishedItemRevisionStatus?.distributionChannels ?? []
if (publishedChannels.some((channel) => isAtLeastRelease(channel.crxVersion))) {
  console.log(`HeyDitto ${version} or a newer version is already published.`)
} else if (submitted?.state === "PENDING_REVIEW") {
  console.log(
    `Chrome Web Store review is in progress. The scheduled run will check again.`
  )
} else {
  // Only the dashboard can establish the first Unlisted publication.
  // Wait through that review above, but never upload to an unpublished item.
  if (!status.publishedItemRevisionStatus) {
    throw new Error(
      "Publish the first Unlisted release in the Chrome Web Store dashboard."
    )
  }

  // STAGED means an approved, intentionally deferred publication, not a ZIP
  // that was uploaded without submission. Never override a manual hold.
  if (submitted?.state === "STAGED" || containsVersion(submitted)) {
    throw new Error(
      `The existing store submission (${submitted.state}) requires publisher attention.`
    )
  }

  const uploaded = await request(uploadUrl, {
    method: "POST",
    headers: { "Content-Type": "application/zip" },
    body: await readFile(archive),
  })
  if (uploaded.crxVersion && uploaded.crxVersion !== version) {
    throw new Error(
      `Chrome Web Store uploaded ${uploaded.crxVersion}, expected ${version}.`
    )
  }
  let uploadState = uploaded.uploadState
  for (let poll = 0; poll < 24 && uploadState === "IN_PROGRESS"; poll++) {
    await delay(5000, undefined, { signal: deadline })
    const progress = await request(`${revisionUrl}:fetchStatus`)
    if (
      progress.lastAsyncUploadState &&
      progress.lastAsyncUploadState !== "NOT_FOUND"
    ) {
      uploadState = progress.lastAsyncUploadState
    }
  }
  if (uploadState !== "SUCCEEDED") {
    throw new Error(`Chrome Web Store upload did not succeed (${uploadState}).`)
  }
  const published = await request(`${revisionUrl}:publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ publishType: "DEFAULT_PUBLISH", skipReview: false }),
  })
  console.log(
    `Chrome Web Store accepted HeyDitto ${version}: ${published.state}`
  )
}

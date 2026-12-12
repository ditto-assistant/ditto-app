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

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    redirect: "error",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...options.headers,
    },
    signal: AbortSignal.timeout(90_000),
  })
  const payload = await response.json()
  if (!response.ok) {
    throw new Error(
      `Chrome Web Store ${response.status}: ${payload.error?.message ?? "request failed"}`
    )
  }
  if (payload.itemId !== item) {
    throw new Error("Chrome Web Store returned an unexpected item ID.")
  }
  return payload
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
// The store uses the existing visibility. The first Unlisted release is
// published in the dashboard before this publisher is enabled.
if (!status.publishedItemRevisionStatus) {
  throw new Error(
    "Publish the first Unlisted release in the Chrome Web Store dashboard."
  )
}

const submitted = status.submittedItemRevisionStatus
if (
  containsVersion(status.publishedItemRevisionStatus) ||
  (containsVersion(submitted) && submitted.state === "PENDING_REVIEW")
) {
  console.log(`HeyDitto ${version} is already published or in review.`)
} else {
  if (submitted && !["CANCELLED", "REJECTED"].includes(submitted.state)) {
    throw new Error(
      `The store has an existing submission (${submitted.state}).`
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
    await delay(5000)
    const progress = await request(`${revisionUrl}:fetchStatus`)
    uploadState = progress.lastAsyncUploadState ?? uploadState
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

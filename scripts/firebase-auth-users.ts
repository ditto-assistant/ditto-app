/**
 * List and batch-delete Firebase Auth users through the Identity Toolkit admin
 * REST API, with a caller-supplied OAuth access token. Used by preview-account
 * teardown and the scheduled sweep (scripts/preview-account-sweep.ts).
 */
import { execFileSync, spawnSync } from "node:child_process"
import type { SweepUser } from "./preview-account-sweep-core"

const IDENTITY_TOOLKIT = "https://identitytoolkit.googleapis.com/v1"
const PAGE_SIZE = 1000
// 100 pages is 100k users, ~30x production today. Refuse a partial listing
// rather than act on one.
const MAX_PAGES = 100
const DELETE_BATCH = 1000

export interface FirebaseAdmin {
  projectId: string
  token: string
}

type Fetch = typeof fetch

async function call<T>(
  admin: FirebaseAdmin,
  method: "GET" | "POST",
  path: string,
  body: unknown,
  fetcher: Fetch
): Promise<T> {
  const response = await fetcher(
    IDENTITY_TOOLKIT + "/projects/" + admin.projectId + path,
    {
      method,
      headers: {
        Authorization: "Bearer " + admin.token,
        "Content-Type": "application/json",
        "X-Goog-User-Project": admin.projectId,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }
  )
  const text = await response.text()
  if (!response.ok)
    throw new Error(
      "identitytoolkit " +
        path.split("?")[0] +
        " failed: " +
        response.status +
        " " +
        text.slice(0, 300)
    )
  return (text ? JSON.parse(text) : {}) as T
}

interface BatchGetResponse {
  users?: { localId: string; email?: string; createdAt?: string }[]
  nextPageToken?: string
}

/** Every user in the project. Throws instead of returning a partial list. */
export async function listFirebaseUsers(
  admin: FirebaseAdmin,
  fetcher: Fetch = fetch
): Promise<SweepUser[]> {
  const users: SweepUser[] = []
  let pageToken = ""
  for (let page = 0; page < MAX_PAGES; page++) {
    const query =
      "?maxResults=" +
      PAGE_SIZE +
      (pageToken ? "&nextPageToken=" + encodeURIComponent(pageToken) : "")
    const batch = await call<BatchGetResponse>(
      admin,
      "GET",
      "/accounts:batchGet" + query,
      undefined,
      fetcher
    )
    for (const user of batch.users ?? []) {
      const createdAt = Number(user.createdAt)
      users.push({
        uid: user.localId,
        email: user.email,
        createdAt: Number.isFinite(createdAt) ? createdAt : undefined,
      })
    }
    if (!batch.nextPageToken) return users
    pageToken = batch.nextPageToken
  }
  throw new Error("Firebase user listing exceeded " + MAX_PAGES + " pages")
}

export interface DeleteResult {
  deleted: number
  failed: { uid: string; message: string }[]
}

/** Delete users by uid in batches of 1000; per-user failures are reported. */
export async function deleteFirebaseUsers(
  admin: FirebaseAdmin,
  uids: readonly string[],
  fetcher: Fetch = fetch
): Promise<DeleteResult> {
  const result: DeleteResult = { deleted: 0, failed: [] }
  for (let start = 0; start < uids.length; start += DELETE_BATCH) {
    const chunk = uids.slice(start, start + DELETE_BATCH)
    const response = await call<{
      errors?: { index: number; localId?: string; message?: string }[]
    }>(
      admin,
      "POST",
      "/accounts:batchDelete",
      { localIds: chunk, force: true },
      fetcher
    )
    const errors = response.errors ?? []
    for (const error of errors) {
      // Already gone (e.g. deleted between listing and this call) is the
      // outcome we wanted, not a failure.
      if (/USER_NOT_FOUND/.test(error.message ?? "")) continue
      result.failed.push({
        uid: error.localId ?? chunk[error.index] ?? "?",
        message: error.message ?? "unknown error",
      })
    }
    result.deleted += chunk.length - errors.length
  }
  return result
}

/**
 * An admin token from, in order: FIREBASE_ADMIN_ACCESS_TOKEN; a service
 * account in FIREBASE_SERVICE_ACCOUNT (via scripts/firebase-auth-access-token.ts,
 * as CI does); or the local gcloud login.
 */
export function firebaseAdminFromEnv(): FirebaseAdmin {
  const projectId = process.env.FIREBASE_PROJECT_ID ?? "ditto-app-dev"
  if (process.env.FIREBASE_ADMIN_ACCESS_TOKEN)
    return { projectId, token: process.env.FIREBASE_ADMIN_ACCESS_TOKEN }
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const result = spawnSync("bun", ["scripts/firebase-auth-access-token.ts"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    })
    if (result.error || result.status !== 0 || !result.stdout.trim())
      throw new Error("Firebase token exchange failed")
    return { projectId, token: result.stdout.trim() }
  }
  const token = execFileSync("gcloud", ["auth", "print-access-token"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim()
  if (!token) throw new Error("gcloud returned no access token")
  return { projectId, token }
}

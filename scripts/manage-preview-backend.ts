/**
 * Drive the ephemeral-preview coordinator on prod-2 from CI.
 *
 *   bun scripts/manage-preview-backend.ts deploy|link|destroy
 *       Frontend PR preview (`pr-N`): PR_NUMBER, PR_TITLE ([backend:...]),
 *       PREVIEW_URL for link.
 *
 *   bun scripts/manage-preview-backend.ts deploy|status|destroy --kind backend
 *       Backend-only preview (`be-N`) for backend PR N: BACKEND_PR,
 *       BACKEND_BRANCH (deploy), optional BACKEND_SHA. `PREVIEW_KIND=backend`
 *       is equivalent to `--kind backend`. There is no frontend to link.
 *
 *   bun scripts/manage-preview-backend.ts deploy|link|status|destroy --kind backroom
 *       Backroom-only preview (`br-N`) for Backroom PR N: BACKROOM_PR,
 *       BACKEND_BRANCH (deploy; defaults to main), optional BACKEND_SHA, and
 *       PREVIEW_SERVICES_FILE (link; exactly the `backroom` artifact). The
 *       Backroom Worker version is routed at br-N-backroom.heyditto.ai; no
 *       ditto-app frontend is involved.
 *
 * All need DITTOBOX_SSH_KEY. Outputs go to GITHUB_OUTPUT when set.
 */
import { spawnSync } from "node:child_process"
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  aliasAPIURL,
  aliasLane,
  backendPreviewAPIURL,
  backendPreviewName,
  backendPreviewShareURL,
  backroomPreviewAPIURL,
  backroomPreviewLoginURL,
  backroomPreviewName,
  backroomPreviewOrigin,
  backroomPreviewShareURL,
  type DatabaseMode,
  describeDatabaseMode,
  ignoredDatabaseMarkerNote,
  isValidBackendBranch,
  laneDatabaseMode,
  parseBackendSelection,
  previewAPIURL,
  type PreviewKind,
  probeLane,
  QA_LANE,
  stagingAppLoginURL,
} from "./preview-backend"

import {
  type ServiceArtifact,
  verifyBackroomLink,
  verifyUnifiedLink,
} from "./preview-services"

const action = process.argv[2]

function resolvePreviewKind(): PreviewKind {
  const flag = process.argv.indexOf("--kind")
  const kind =
    (flag >= 0 ? process.argv[flag + 1] : process.env.PREVIEW_KIND) ??
    "frontend"
  if (kind !== "frontend" && kind !== "backend" && kind !== "backroom")
    throw new Error("Unsupported preview kind: " + kind)
  return kind
}

/**
 * The contract the workflow reads: which backend the frontend is built against,
 * where it lives, and whether that backend can mint QA logins.
 */
function emitSelection(outputs: Record<string, string>) {
  if (!process.env.GITHUB_OUTPUT) throw new Error("Missing GITHUB_OUTPUT")
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    Object.entries(outputs)
      .map(([key, value]) => key + "=" + value + "\n")
      .join("")
  )
}

function summarize(text: string) {
  process.stderr.write(text + "\n")
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n\n")
  }
}

interface Manifest {
  status?: string
  api_url?: string
  share_url?: string
  sha?: string
  branch?: string
  snapshot?: unknown
  /** Reported by coordinators that support trimmed templates. */
  database_scope?: string
  database_mode?: string
  [key: string]: unknown
}

function reportedDatabaseMode(
  manifest: Manifest,
  _requested: DatabaseMode
): string {
  const reported = manifest.database_scope ?? manifest.database_mode
  return typeof reported === "string" && reported ? reported : "unknown"
}

/**
 * ditto-preview-1's tailnet address first. Depot jobs join the omniaura tailnet
 * as tag:depot, whose only grant is port 22 on this host (infra
 * tailscale/policy.hujson). There is no public SSH fallback.
 */
const PREVIEW_HOSTS = ["100.95.18.117"] as const
let previewAddress: string | undefined

function previewHostAddress(): string {
  if (previewAddress) return previewAddress
  const probe = spawnSync(
    "bash",
    ["-c", 'exec 3<>"/dev/tcp/$0/22"', PREVIEW_HOSTS[0]],
    { stdio: "ignore", timeout: 5_000 }
  )
  if (probe.status !== 0) {
    throw new Error(
      "Preview SSH requires the omniaura Tailscale network; public SSH is closed"
    )
  }
  previewAddress = PREVIEW_HOSTS[0]
  console.error(`Preview host: ${previewAddress} (tailnet)`)
  return previewAddress
}

/**
 * One round trip to the coordinator. The request is JSON on stdin, never
 * interpolated into a remote shell command, because PR titles and branch
 * names are attacker-controlled text.
 */
const REQUIRED_DATABASE_POLICY = "named-previews-trimmed-v1"

function callPreviewHost(request: Record<string, unknown>): Manifest {
  if (request.action === "deploy" && request.pr) {
    // Check before provisioning: unknown/older controllers must never see deploy.
    const capabilities = previewHostTransport({ action: "capabilities" })
    if (capabilities.database_policy !== REQUIRED_DATABASE_POLICY)
      throw new Error(
        "Preview coordinator lacks trimmed-only enforcement; reinstall it before deploying"
      )
    const manifest = previewHostTransport({
      ...request,
      require_database_policy: REQUIRED_DATABASE_POLICY,
    })
    if (manifest.database_scope !== "trimmed") {
      // A policy-advertising controller violated its contract. Do not publish or
      // mint logins; retire the unexpected generation before reporting failure.
      let cleanupStatus = "preview destroyed"
      try {
        const cleanup = previewHostTransport({
          action: "destroy",
          pr: request.pr,
          ...(request.kind ? { kind: request.kind } : {}),
        })
        if (cleanup.status !== "destroyed")
          cleanupStatus =
            "cleanup not confirmed; the preview may still be running with full production data"
      } catch (cleanupError) {
        cleanupStatus =
          "destroy failed (" +
          (cleanupError instanceof Error
            ? cleanupError.message
            : String(cleanupError)) +
          "); the preview may still be running with full production data"
      }
      throw new Error(
        "Preview coordinator did not affirm trimmed scope; " + cleanupStatus
      )
    }
    return manifest
  }
  return previewHostTransport(request)
}

function previewHostTransport(
  request: Record<string, unknown>,
  timeoutMs = 3_600_000
): Manifest {
  if (!process.env.DITTOBOX_SSH_KEY)
    throw new Error("DITTOBOX_SSH_KEY is required")
  const temp = mkdtempSync(join(tmpdir(), "ditto-preview-"))
  try {
    const key = join(temp, "key")
    const knownHosts = join(temp, "known_hosts")
    writeFileSync(key, process.env.DITTOBOX_SSH_KEY + "\n", { mode: 0o600 })
    writeFileSync(
      knownHosts,
      readFileSync(new URL("./preview-known-hosts", import.meta.url)),
      { mode: 0o600 }
    )
    const result = spawnSync(
      "ssh",
      [
        "-i",
        key,
        "-o",
        "IdentitiesOnly=yes",
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "UserKnownHostsFile=" + knownHosts,
        `deploy@${previewHostAddress()}`,
        "sudo -n /usr/bin/python3 /opt/ditto/preview/previewctl.py",
      ],
      {
        input: JSON.stringify(request),
        encoding: "utf8",
        // Stream the coordinator's progress as it happens; buffering it hid an
        // hour of template work until the timeout dumped it all at once.
        stdio: ["pipe", "pipe", "inherit"],
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
      }
    )
    if (
      (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT"
    )
      throw new Error(
        "Preview host operation exceeded " +
          Math.round(timeoutMs / 60_000) +
          " minutes; the coordinator keeps running on the host and logs to /opt/ditto/preview/state/logs/<preview>.log"
      )
    if (result.status !== 0) throw new Error("Preview host operation failed")
    return JSON.parse(result.stdout) as Manifest
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

/** Backend-only preview: `be-<backend PR>` with no frontend build or link. */
function runBackendPreview() {
  if (action !== "deploy" && action !== "status" && action !== "destroy")
    throw new Error(
      "Unsupported backend preview action (deploy|status|destroy)"
    )
  const pr = Number(process.env.BACKEND_PR)
  const name = backendPreviewName(pr)
  const expected = backendPreviewAPIURL(pr)
  const branch = process.env.BACKEND_BRANCH ?? ""
  const sha = process.env.BACKEND_SHA ?? ""
  const databaseMode: DatabaseMode = "trimmed"
  if (action === "deploy") {
    if (!isValidBackendBranch(branch))
      throw new Error(
        "BACKEND_BRANCH is required for deploy and must be a branch name"
      )
    if (sha && !/^[0-9a-f]{7,40}$/.test(sha))
      throw new Error("BACKEND_SHA must be a hex commit id")
  }
  const manifest = callPreviewHost({
    action,
    kind: "backend",
    pr,
    ...(action === "deploy" ? { branch, ...(sha ? { sha } : {}) } : {}),
  })
  if (action === "deploy") {
    if (manifest.status !== "ready" || manifest.api_url !== expected)
      throw new Error("Preview host did not return the expected healthy API")
  }
  const outputs = {
    kind: "backend",
    preview: name,
    backend_pr: String(pr),
    backend_branch: String(manifest.branch ?? branch),
    backend_sha: String(manifest.sha ?? sha),
    api_url: expected,
    share_url: String(manifest.share_url ?? backendPreviewShareURL(pr)),
    login_url: stagingAppLoginURL(expected),
    scope: "be" + pr,
    status: String(
      manifest.status ?? (action === "destroy" ? "destroyed" : "")
    ),
    mint: action === "deploy" ? "true" : "false",
    database_mode:
      action === "deploy" ? reportedDatabaseMode(manifest, databaseMode) : "",
  }
  if (process.env.GITHUB_OUTPUT) emitSelection(outputs)
  if (action === "status") process.stdout.write(JSON.stringify(manifest) + "\n")
  if (action === "deploy") {
    summarize(
      "Backend preview " +
        name +
        ": " +
        expected +
        "\n\nBackend branch: " +
        outputs.backend_branch +
        "\n\nBackend commit: " +
        outputs.backend_sha +
        "\n\nShare: " +
        outputs.share_url +
        "\n\nOpen: " +
        outputs.login_url +
        "\n\nDatabase: " +
        describeDatabaseMode(outputs.database_mode) +
        "\n\nSnapshot: " +
        JSON.stringify(manifest.snapshot)
    )
  } else {
    summarize("Backend preview " + name + " " + action + ": " + outputs.status)
  }
}

/**
 * Backroom-only preview: `br-<Backroom PR>`. The lane itself is provisioned
 * like `be-N`; `link` then routes the PR's immutable Worker version at
 * `br-N-backroom.heyditto.ai` without touching APP_BASE_URL.
 */
function runBackroomPreview() {
  if (
    action !== "deploy" &&
    action !== "link" &&
    action !== "status" &&
    action !== "destroy"
  )
    throw new Error(
      "Unsupported backroom preview action (deploy|link|status|destroy)"
    )
  const pr = Number(process.env.BACKROOM_PR)
  const name = backroomPreviewName(pr)
  const expected = backroomPreviewAPIURL(pr)
  const branch = process.env.BACKEND_BRANCH || "main"
  const sha = process.env.BACKEND_SHA ?? ""
  const databaseMode: DatabaseMode = "trimmed"
  let artifact: ServiceArtifact | undefined
  if (action === "deploy") {
    if (!isValidBackendBranch(branch))
      throw new Error("BACKEND_BRANCH must be a branch name")
    if (sha && !/^[0-9a-f]{7,40}$/.test(sha))
      throw new Error("BACKEND_SHA must be a hex commit id")
  }
  if (action === "link") {
    if (!process.env.PREVIEW_SERVICES_FILE)
      throw new Error("PREVIEW_SERVICES_FILE is required for link")
    const services = JSON.parse(
      readFileSync(process.env.PREVIEW_SERVICES_FILE, "utf8")
    ) as Record<string, ServiceArtifact>
    if (Object.keys(services).join(",") !== "backroom")
      throw new Error(
        "Backroom previews link exactly the backroom artifact; resolve it with PREVIEW_SERVICE_SELECTION"
      )
    artifact = services.backroom
    if (
      !artifact ||
      !/^[a-f0-9]{40}$/.test(artifact.sha) ||
      !/^https:\/\/[a-f0-9]{8}-backroom\.omni-aura\.workers\.dev$/.test(
        artifact.url
      )
    )
      throw new Error("Backroom artifact must be an exact immutable version")
  }
  const manifest = callPreviewHost({
    action,
    kind: "backroom",
    pr,
    ...(action === "deploy" ? { branch, ...(sha ? { sha } : {}) } : {}),
    ...(action === "link" ? { services: { backroom: artifact } } : {}),
  })
  if (action === "deploy") {
    if (manifest.status !== "ready" || manifest.api_url !== expected)
      throw new Error("Preview host did not return the expected healthy API")
  }
  if (action === "link" && artifact) verifyBackroomLink(pr, artifact, manifest)
  const outputs = {
    kind: "backroom",
    preview: name,
    backroom_pr: String(pr),
    backend_branch: String(manifest.branch ?? branch),
    backend_sha: String(manifest.sha ?? sha),
    database_mode:
      action === "deploy" ? reportedDatabaseMode(manifest, databaseMode) : "",
    api_url: expected,
    share_url: String(manifest.share_url ?? backroomPreviewShareURL(pr)),
    backroom_url: backroomPreviewOrigin(pr),
    login_url: backroomPreviewLoginURL(pr),
    scope: "br" + pr,
    status: String(
      manifest.status ?? (action === "destroy" ? "destroyed" : "")
    ),
    mint: action === "deploy" ? "true" : "false",
  }
  if (process.env.GITHUB_OUTPUT) emitSelection(outputs)
  if (action === "status") process.stdout.write(JSON.stringify(manifest) + "\n")
  if (action === "deploy") {
    summarize(
      "Backroom preview " +
        name +
        ": " +
        expected +
        "\n\nBackend branch: " +
        outputs.backend_branch +
        "\n\nBackend commit: " +
        outputs.backend_sha +
        "\n\nShare: " +
        outputs.share_url +
        "\n\nSnapshot: " +
        JSON.stringify(manifest.snapshot)
    )
  } else if (action === "link") {
    summarize(
      "Backroom preview " +
        name +
        " linked: " +
        outputs.backroom_url +
        "\n\nBackroom commit: " +
        (artifact?.sha ?? "") +
        "\n\nSign in: " +
        outputs.login_url
    )
  } else {
    summarize("Backroom preview " + name + " " + action + ": " + outputs.status)
  }
}

const previewKind = resolvePreviewKind()
if (previewKind === "backend") {
  runBackendPreview()
  process.exit(0)
}
if (previewKind === "backroom") {
  runBackroomPreview()
  process.exit(0)
}

const pr = Number(process.env.PR_NUMBER)
previewAPIURL(pr)
const selection = parseBackendSelection(process.env.PR_TITLE ?? "")
const databaseMode: DatabaseMode = "trimmed"
const ignoredMarker = ignoredDatabaseMarkerNote(process.env.PR_TITLE ?? "")
if (ignoredMarker) summarize(ignoredMarker)

// A companion owns only its Firebase frontend, never the referenced database.
// One primary canonical frontend plus one exact linked Firebase origin is the
// existing backend auth contract. The coordinator preserves primary routing.
if (selection.kind === "preview") {
  const ownerPR = Number(selection.value.slice("preview/pr-".length))
  if (ownerPR === pr) throw new Error("A preview cannot share itself")
  if (action === "destroy") {
    summarize("Shared backend left intact; it belongs to PR #" + ownerPR)
    process.exit(0)
  }
  const manifest = callPreviewHost({ action: "status", pr: ownerPR })
  const api = previewAPIURL(ownerPR)
  if (
    manifest.status !== "ready" ||
    manifest.api_url !== api ||
    !/^[a-f0-9]{40}$/.test(String(manifest.sha)) ||
    !manifest.app_url ||
    !manifest.database ||
    !manifest.generation
  ) {
    throw new Error(
      "The referenced preview must already be ready with an exact backend commit"
    )
  }
  if (action === "deploy") {
    emitSelection({
      backend_alias: api,
      kind: "preview",
      api_url: api,
      backend_label: "shared pr-" + ownerPR,
      backend_sha: String(manifest.sha),
      mint: "false",
      database_mode: reportedDatabaseMode(manifest, databaseMode),
    })
    summarize(
      "Sharing " +
        api +
        " without deploying or resetting it. Reuse PR #" +
        ownerPR +
        "'s test accounts."
    )
  } else if (action === "link") {
    const url = process.env.PREVIEW_URL
    const sha = process.env.PREVIEW_HEAD_SHA
    if (!url || !sha || !/^[a-f0-9]{40}$/.test(sha))
      throw new Error("Exact companion frontend artifact required")
    const linked = callPreviewHost({
      action: "link",
      pr: ownerPR,
      url,
      secondary_app: { pr, url, sha },
    })
    const secondary = linked.secondary_app as
      | { pr?: number; url?: string; sha?: string }
      | undefined
    if (
      linked.api_url !== api ||
      linked.app_url !== manifest.app_url ||
      linked.sha !== manifest.sha ||
      linked.database !== manifest.database ||
      linked.generation !== manifest.generation ||
      secondary?.pr !== pr ||
      secondary?.sha !== sha ||
      secondary?.url !== url
    ) {
      throw new Error(
        "Companion linking did not preserve the shared backend and database"
      )
    }
    summarize(
      "Both frontends use " +
        api +
        ": primary https://pr-" +
        ownerPR +
        "-app.heyditto.ai and companion " +
        url
    )
    summarize(
      "Verified shared backend " +
        String(linked.sha) +
        "; isolated database " +
        String(linked.database) +
        "; generation " +
        String(linked.generation)
    )
  } else {
    throw new Error("Unsupported shared-preview action")
  }
  process.exit(0)
}

const PRODUCTION_OUTPUTS = {
  backend_alias: "prod",
  kind: "alias",
  api_url: aliasAPIURL("prod"),
  backend_label: "production",
  backend_sha: "",
  mint: "false",
}

if (action === "deploy" && selection.kind === "alias") {
  const lane = aliasLane(selection.value)
  if (lane === null) {
    emitSelection(PRODUCTION_OUTPUTS)
    process.exit(0)
  }
  const health = await probeLane(lane)
  if (!health.ready) {
    // An explicitly pinned lane must never be silently swapped for production.
    if (!selection.implicit) {
      throw new Error(
        "Backend " + selection.value + " is not serving: " + health.detail
      )
    }
    summarize(
      "QA lane staging-" +
        lane +
        " is unavailable (" +
        health.detail +
        "); building against production without test accounts. " +
        "Deploy the lane from backend main, or pin a backend with a [backend:...] title marker."
    )
    emitSelection(PRODUCTION_OUTPUTS)
    process.exit(0)
  }
  const laneName = "staging-" + lane
  // What the lane's last deploy recorded: trimmed since DITTO-2772, a full
  // production clone if it predates that. Read it (read-only `status`, bounded
  // so a lane deploy holding the lock cannot stall this build) rather than
  // assume either; any failure reports "unknown".
  const laneMode = laneDatabaseMode(lane, (request) =>
    previewHostTransport(request, 60_000)
  )
  if (laneMode !== "trimmed")
    throw new Error(
      "QA lane " +
        laneName +
        " does not have a certified trimmed database (reported " +
        laneMode +
        "). Rebuild the lane from backend main before using it in a preview."
    )

  const label =
    (selection.value === laneName
      ? laneName
      : selection.value + " (" + laneName + ")") +
    (health.commit ? " @ " + health.commit.slice(0, 7) : "")
  emitSelection({
    backend_alias: selection.value,
    kind: "alias",
    api_url: aliasAPIURL(selection.value),
    backend_label: label,
    backend_sha: health.commit ?? "",
    mint: "true",
    database_mode: laneMode,
  })
  summarize(
    "Backend: " +
      label +
      " at " +
      aliasAPIURL(selection.value) +
      " (database: " +
      describeDatabaseMode(laneMode) +
      ")"
  )
  process.exit(0)
}
if (action !== "deploy" && action !== "link" && action !== "destroy") {
  throw new Error("Unsupported preview action")
}
// Production has nothing to link, and the shared QA lane must not be relinked
// per PR: link rewrites APP_BASE_URL and restarts the lane every frontend
// preview would fight over it. Match on the lane, not the alias, so an explicit
// `[backend:staging-1]` pin cannot relink the lane behind `qa` either.
if (
  action === "link" &&
  selection.kind === "alias" &&
  (aliasLane(selection.value) === null ||
    aliasLane(selection.value) === QA_LANE)
)
  process.exit(0)
const serviceArtifacts =
  action === "link" && process.env.PREVIEW_SERVICES_FILE
    ? JSON.parse(readFileSync(process.env.PREVIEW_SERVICES_FILE, "utf8"))
    : undefined
if (
  serviceArtifacts &&
  !/^[a-f0-9]{40}$/.test(process.env.PREVIEW_HEAD_SHA ?? "")
)
  throw new Error("Exact app head SHA required for unified service linking")
const request = {
  action,
  ...(action === "link" && selection.kind === "alias"
    ? { lane: aliasLane(selection.value) }
    : { pr }),
  ...(action === "deploy" ? { branch: selection.value } : {}),
  ...(action === "link" ? { url: process.env.PREVIEW_URL } : {}),
  ...(serviceArtifacts
    ? {
        services: {
          ...serviceArtifacts,
          app: {
            url: process.env.PREVIEW_URL,
            sha: process.env.PREVIEW_HEAD_SHA,
          },
        },
      }
    : {}),
}
const manifest = callPreviewHost(request)
if (action === "link" && request.services) {
  const linkedAppURL = verifyUnifiedLink(pr, request.services, manifest)
  if (process.env.GITHUB_OUTPUT) emitSelection({ linked_app_url: linkedAppURL })
}
if (action === "deploy") {
  const expected = previewAPIURL(pr)
  if (manifest.status !== "ready" || manifest.api_url !== expected) {
    throw new Error("Preview host did not return the expected healthy API")
  }
  const reportedMode = reportedDatabaseMode(manifest, databaseMode)
  emitSelection({
    backend_alias: expected,
    kind: "branch",
    backend_branch: selection.value,
    backend_sha: String(manifest.sha ?? ""),
    api_url: expected,
    backend_label: selection.value,
    mint: "true",
    database_mode: reportedMode,
  })
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      "Backend preview: " +
        expected +
        "\n\nBackend commit: " +
        manifest.sha +
        "\n\nDatabase: " +
        describeDatabaseMode(reportedMode) +
        "\n\nSnapshot: " +
        JSON.stringify(manifest.snapshot) +
        "\n"
    )
  }
}

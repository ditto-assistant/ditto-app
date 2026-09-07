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
  parseBackendSelection,
  previewAPIURL,
  probeLane,
} from "./preview-backend"

const action = process.argv[2]
const pr = Number(process.env.PR_NUMBER)
previewAPIURL(pr)
const selection = parseBackendSelection(process.env.PR_TITLE ?? "")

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
  })
  summarize("Backend: " + label + " at " + aliasAPIURL(selection.value))
  process.exit(0)
}
if (action !== "deploy" && action !== "link" && action !== "destroy") {
  throw new Error("Unsupported preview action")
}
// Production has nothing to link, and the shared QA lane must not be relinked
// per PR: link rewrites APP_BASE_URL and restarts the lane every frontend
// preview would fight over it.
if (
  action === "link" &&
  selection.kind === "alias" &&
  (aliasLane(selection.value) === null || selection.value === "qa")
)
  process.exit(0)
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
  const request = {
    action,
    ...(action === "link" && selection.kind === "alias"
      ? { lane: aliasLane(selection.value) }
      : { pr }),
    ...(action === "deploy" ? { branch: selection.value } : {}),
    ...(action === "link" ? { url: process.env.PREVIEW_URL } : {}),
  }
  // PR text is JSON on stdin, never interpolated into a remote shell command.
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
      "deploy@88.99.56.60",
      "sudo -n /usr/bin/python3 /opt/ditto/preview/previewctl.py",
    ],
    {
      input: JSON.stringify(request),
      encoding: "utf8",
      timeout: 3_600_000,
      maxBuffer: 16 * 1024 * 1024,
    }
  )
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.status !== 0) throw new Error("Preview host operation failed")
  const manifest = JSON.parse(result.stdout)
  if (action === "deploy") {
    const expected = previewAPIURL(pr)
    if (manifest.status !== "ready" || manifest.api_url !== expected) {
      throw new Error("Preview host did not return the expected healthy API")
    }
    emitSelection({
      backend_alias: expected,
      kind: "branch",
      backend_branch: selection.value,
      backend_sha: String(manifest.sha ?? ""),
      api_url: expected,
      backend_label: selection.value,
      mint: "true",
    })
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        "Backend preview: " +
          expected +
          "\n\nBackend commit: " +
          manifest.sha +
          "\n\nSnapshot: " +
          JSON.stringify(manifest.snapshot) +
          "\n"
      )
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}

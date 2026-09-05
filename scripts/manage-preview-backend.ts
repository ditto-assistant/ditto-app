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
import { parseBackendSelection, previewAPIURL } from "./preview-backend"

const action = process.argv[2]
const pr = Number(process.env.PR_NUMBER)
previewAPIURL(pr)
const selection = parseBackendSelection(process.env.PR_TITLE ?? "")
if (action === "deploy" && selection.kind === "alias") {
  if (!process.env.GITHUB_OUTPUT) throw new Error("Missing GITHUB_OUTPUT")
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    "backend_alias=" + selection.value + "\nkind=alias\n"
  )
  process.exit(0)
}
if (action !== "deploy" && action !== "link" && action !== "destroy") {
  throw new Error("Unsupported preview action")
}
if (
  action === "link" &&
  selection.kind === "alias" &&
  (selection.value === "prod" || selection.value === "production")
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
      ? {
          lane:
            selection.value === "staging"
              ? 4
              : Number(selection.value.replace("staging-", "")),
        }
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
    if (!process.env.GITHUB_OUTPUT) throw new Error("Missing GITHUB_OUTPUT")
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      "backend_alias=" +
        expected +
        "\nkind=branch\nbackend_branch=" +
        selection.value +
        "\nbackend_sha=" +
        String(manifest.sha ?? "") +
        "\n"
    )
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

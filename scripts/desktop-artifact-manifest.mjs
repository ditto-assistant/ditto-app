#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { platform } from "node:os"
import { dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import {
  buildDesktopURLConfig,
  DEFAULT_DESKTOP_RELEASE_CHANNEL,
} from "./desktop-url-config.mjs"

const DEFAULT_ARTIFACT_ROOT = "release/desktop"
const DESKTOP_ARTIFACT_MANIFEST_SCHEMA_VERSION = 2

function normalizePath(path) {
  return path.split(sep).join("/")
}

function parseArgs(argv) {
  const options = {}

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = argv[index + 1]

    if (arg === "--root" && next) {
      options.artifactRoot = next
      index += 1
    } else if (arg === "--json" && next) {
      options.jsonPath = next
      index += 1
    } else if (arg === "--text" && next) {
      options.textPath = next
      index += 1
    } else if (arg === "--help") {
      options.help = true
    } else {
      throw new Error(`Unknown desktop artifact manifest argument: ${arg}`)
    }
  }

  return options
}

function usage() {
  return `Usage: node scripts/desktop-artifact-manifest.mjs [--root release/desktop] [--json path] [--text path]

Environment metadata:
  GITHUB_SHA
  RUNNER_OS
  DESKTOP_MATRIX_LABEL
  DITTO_DESKTOP_RELEASE_CHANNEL
  DITTO_DESKTOP_WRAPPED_URL
`
}

function walkFiles(root) {
  const files = []

  function visit(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        visit(path)
      } else if (entry.isFile()) {
        files.push(path)
      }
    }
  }

  visit(root)
  return files
}

function isManifestedDesktopArtifact(relativePath) {
  return !relativePath.includes("/")
}

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex")
}

function readPackageManifest() {
  try {
    return JSON.parse(readFileSync("package.json", "utf8"))
  } catch {
    return null
  }
}

function readCommandOutput(command, args) {
  try {
    return (
      execFileSync(command, args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || null
    )
  } catch {
    return null
  }
}

function readGit(args) {
  return readCommandOutput("git", args)
}

function resolvePackageDependencyVersion(packageManifest, name) {
  return (
    packageManifest?.dependencies?.[name] ??
    packageManifest?.devDependencies?.[name] ??
    null
  )
}

function resolveBuildToolVersions() {
  const packageManifest = readPackageManifest()

  return {
    bunVersion: readCommandOutput("bun", ["--version"]),
    electronBuilderVersion: resolvePackageDependencyVersion(
      packageManifest,
      "electron-builder"
    ),
    electronVersion: resolvePackageDependencyVersion(
      packageManifest,
      "electron"
    ),
    electronViteVersion: resolvePackageDependencyVersion(
      packageManifest,
      "electron-vite"
    ),
    nodeVersion: process.version,
    packageVersion: packageManifest?.version ?? null,
  }
}

function resolveGitSha(env) {
  return env.GITHUB_SHA || readGit(["rev-parse", "HEAD"])
}

function resolveGitDirty(env) {
  if (env.DITTO_DESKTOP_GIT_DIRTY === "true") return true
  if (env.DITTO_DESKTOP_GIT_DIRTY === "false") return false

  const status = readGit(["status", "--short"])
  return status == null ? null : status.length > 0
}

function resolveRunnerOs(env) {
  return env.RUNNER_OS || platform()
}

function resolveMatrixLabel(env, runnerOs) {
  return env.DESKTOP_MATRIX_LABEL || `local-${runnerOs}`
}

function resolveReleaseChannel(env) {
  return (
    env.DITTO_DESKTOP_RELEASE_CHANNEL ||
    env.DITTO_DESKTOP_CHANNEL ||
    DEFAULT_DESKTOP_RELEASE_CHANNEL
  )
}

export function buildDesktopArtifactManifest({
  artifactRoot = DEFAULT_ARTIFACT_ROOT,
  env = process.env,
  generatedAt = new Date().toISOString(),
  jsonPath,
  textPath,
} = {}) {
  const root = resolve(artifactRoot)
  const outputJSONPath = resolve(
    jsonPath ?? join(root, "artifact-manifest.json")
  )
  const outputTextPath = resolve(
    textPath ?? join(root, "artifact-manifest.txt")
  )
  const outputPaths = new Set([outputJSONPath, outputTextPath])

  if (!existsSync(root)) {
    throw new Error(`Desktop artifact root does not exist: ${root}`)
  }

  const files = walkFiles(root)
    .map((path) => ({
      path,
      relativePath: normalizePath(relative(root, path)),
    }))
    .filter(({ path }) => !outputPaths.has(resolve(path)))
    .filter(({ relativePath }) => isManifestedDesktopArtifact(relativePath))
    .map(({ path, relativePath }) => {
      const stats = statSync(path)

      return {
        bytes: stats.size,
        path: relativePath,
        sha256: sha256File(path),
      }
    })
    .sort((a, b) => a.path.localeCompare(b.path))

  if (files.length === 0) {
    throw new Error(`Desktop artifact root has no files to manifest: ${root}`)
  }

  const desktopURLConfig = buildDesktopURLConfig({
    releaseChannel: resolveReleaseChannel(env),
    wrappedURL: env.DITTO_DESKTOP_WRAPPED_URL || "",
  })

  return {
    artifactRoot: normalizePath(relative(process.cwd(), root)) || ".",
    buildTools: resolveBuildToolVersions(),
    files,
    generatedAt,
    gitDirty: resolveGitDirty(env),
    gitSha: resolveGitSha(env),
    matrixLabel: resolveMatrixLabel(env, resolveRunnerOs(env)),
    releaseChannel: desktopURLConfig.releaseChannel,
    runnerOs: resolveRunnerOs(env),
    schemaVersion: DESKTOP_ARTIFACT_MANIFEST_SCHEMA_VERSION,
    wrappedUrl: desktopURLConfig.wrappedURL,
  }
}

export function writeDesktopArtifactManifest({
  artifactRoot = DEFAULT_ARTIFACT_ROOT,
  env = process.env,
  generatedAt,
  jsonPath,
  textPath,
} = {}) {
  const root = resolve(artifactRoot)
  const outputJSONPath = resolve(
    jsonPath ?? join(root, "artifact-manifest.json")
  )
  const outputTextPath = resolve(
    textPath ?? join(root, "artifact-manifest.txt")
  )
  const manifest = buildDesktopArtifactManifest({
    artifactRoot: root,
    env,
    generatedAt,
    jsonPath: outputJSONPath,
    textPath: outputTextPath,
  })

  mkdirSync(dirname(outputJSONPath), { recursive: true })
  mkdirSync(dirname(outputTextPath), { recursive: true })

  writeFileSync(outputJSONPath, `${JSON.stringify(manifest, null, 2)}\n`)
  writeFileSync(
    outputTextPath,
    [
      `schema_version=${manifest.schemaVersion}`,
      `generated_at=${manifest.generatedAt}`,
      `git_sha=${manifest.gitSha ?? ""}`,
      `git_dirty=${manifest.gitDirty ?? ""}`,
      `runner_os=${manifest.runnerOs ?? ""}`,
      `matrix_label=${manifest.matrixLabel ?? ""}`,
      `release_channel=${manifest.releaseChannel ?? ""}`,
      `wrapped_url=${manifest.wrappedUrl ?? ""}`,
      `package_version=${manifest.buildTools.packageVersion ?? ""}`,
      `node_version=${manifest.buildTools.nodeVersion ?? ""}`,
      `bun_version=${manifest.buildTools.bunVersion ?? ""}`,
      `electron_version=${manifest.buildTools.electronVersion ?? ""}`,
      `electron_builder_version=${manifest.buildTools.electronBuilderVersion ?? ""}`,
      `electron_vite_version=${manifest.buildTools.electronViteVersion ?? ""}`,
      "",
      "sha256 bytes path",
      ...manifest.files.map(
        (file) => `${file.sha256} ${file.bytes} ${file.path}`
      ),
      "",
    ].join("\n")
  )

  return {
    manifest,
    outputJSONPath,
    outputTextPath,
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const options = parseArgs(process.argv.slice(2))
    if (options.help) {
      console.log(usage())
      process.exit(0)
    }

    const { manifest, outputJSONPath, outputTextPath } =
      writeDesktopArtifactManifest({
        artifactRoot:
          options.artifactRoot ??
          process.env.DITTO_DESKTOP_ARTIFACT_ROOT ??
          DEFAULT_ARTIFACT_ROOT,
        jsonPath:
          options.jsonPath ?? process.env.DITTO_DESKTOP_ARTIFACT_MANIFEST_JSON,
        textPath:
          options.textPath ?? process.env.DITTO_DESKTOP_ARTIFACT_MANIFEST_TXT,
      })

    console.log(
      `Desktop artifact manifest wrote ${manifest.files.length} files to ${outputJSONPath} and ${outputTextPath}`
    )
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

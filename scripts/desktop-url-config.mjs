#!/usr/bin/env node
import { appendFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

export const DEFAULT_DESKTOP_RELEASE_CHANNEL = "production"
export const DEFAULT_DESKTOP_WRAPPED_URL = "ditto-desktop://app"

export const DESKTOP_RELEASE_CHANNEL_URLS = {
  dev: DEFAULT_DESKTOP_WRAPPED_URL,
  production: DEFAULT_DESKTOP_WRAPPED_URL,
  staging: DEFAULT_DESKTOP_WRAPPED_URL,
}

export const TRUSTED_DESKTOP_APP_HOSTS = new Set([
  "assistant.heyditto.ai",
  "app.heyditto.ai",
  "staging-app.heyditto.ai",
  "ditto-app-dev.firebaseapp.com",
  "ditto-app-dev.web.app",
])

function parseArgs(argv) {
  const options = {}

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = argv[index + 1]

    if (arg === "--github-output" && next) {
      options.githubOutputPath = next
      index += 1
    } else if (arg === "--release-channel" && next) {
      options.releaseChannel = next
      index += 1
    } else if (arg === "--wrapped-url" && next !== undefined) {
      options.wrappedURL = next
      index += 1
    } else if (arg === "--help") {
      options.help = true
    } else {
      throw new Error(`Unknown desktop URL config argument: ${arg}`)
    }
  }

  return options
}

function usage() {
  return `Usage: node scripts/desktop-url-config.mjs [--release-channel production|staging|dev] [--wrapped-url URL] [--github-output path]

Prints resolved desktop URL metadata as JSON. When --github-output is present,
also writes explicit_wrapped_url, release_channel, and wrapped_url outputs.
`
}

export function normalizeDesktopReleaseChannel(value) {
  const releaseChannel =
    String(value || "")
      .trim()
      .toLowerCase() || DEFAULT_DESKTOP_RELEASE_CHANNEL

  if (DESKTOP_RELEASE_CHANNEL_URLS[releaseChannel]) return releaseChannel

  throw new Error(`Unsupported desktop release channel: ${releaseChannel}`)
}

export function assertAllowedDesktopWrappedURL(value) {
  try {
    const url = new URL(value)
    if (
      url.protocol === "ditto-desktop:" &&
      url.hostname === "app" &&
      !url.port &&
      !url.username &&
      !url.password &&
      (url.pathname === "" || url.pathname === "/") &&
      !url.search &&
      !url.hash
    ) {
      return DEFAULT_DESKTOP_WRAPPED_URL
    }
  } catch {
    // Report the original value below.
  }

  throw new Error(`Unsupported desktop wrapped URL override: ${value}`)
}

export function resolveDesktopWrappedURL({
  explicitWrappedURL,
  releaseChannel,
}) {
  if (explicitWrappedURL) {
    return assertAllowedDesktopWrappedURL(explicitWrappedURL)
  }

  return DESKTOP_RELEASE_CHANNEL_URLS[releaseChannel]
}

export function buildDesktopURLConfig({
  releaseChannel = DEFAULT_DESKTOP_RELEASE_CHANNEL,
  wrappedURL = "",
} = {}) {
  const normalizedReleaseChannel =
    normalizeDesktopReleaseChannel(releaseChannel)
  const explicitWrappedURL = wrappedURL || ""

  return {
    explicitWrappedURL,
    releaseChannel: normalizedReleaseChannel,
    wrappedURL: resolveDesktopWrappedURL({
      explicitWrappedURL,
      releaseChannel: normalizedReleaseChannel,
    }),
  }
}

export function writeGitHubOutputs(outputPath, config) {
  appendFileSync(
    outputPath,
    [
      `explicit_wrapped_url=${config.explicitWrappedURL}`,
      `release_channel=${config.releaseChannel}`,
      `wrapped_url=${config.wrappedURL}`,
      "",
    ].join("\n")
  )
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

    const config = buildDesktopURLConfig({
      releaseChannel: options.releaseChannel,
      wrappedURL: options.wrappedURL,
    })

    if (options.githubOutputPath) {
      writeGitHubOutputs(options.githubOutputPath, config)
    }

    console.log(JSON.stringify(config, null, 2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

#!/usr/bin/env node
// Deterministic, bit-for-bit reproducible Chrome Web Store packager for
// extensions/ditto-companion/ (P4d, DITTO-3260).
//
// Usage:
//   node scripts/build-ditto-companion-extension.mjs [--out-dir dist] [--verify]
//
// Does NOT publish to the Chrome Web Store. Publication requires Omni Aura's
// CWS developer account and owner approval (see docs/ditto-companion-chrome-web-store.md).

import { createHash } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { deflateRawSync } from "node:zlib"

const EXTENSION_DIR = resolve("extensions/ditto-companion")
const EXPECTED_PERMISSIONS = ["nativeMessaging", "sidePanel", "tabGroups"]
const EXPECTED_HOST_PERMISSION = "https://app.heyditto.ai/*"
const FORBIDDEN_PERMISSIONS = new Set([
  "debugger",
  "cookies",
  "tabs",
  "activeTab",
  "scripting",
  "webRequest",
  "webNavigation",
  "history",
  "bookmarks",
  "downloads",
  "clipboardRead",
  "management",
  "<all_urls>",
])

// Standard IEEE 802.3 CRC-32 lookup table for pure-Node reproducible ZIP output.
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Builds a deterministic ZIP archive with sorted entries, fixed DOS timestamp
 * (1980-01-01 00:00:00 UTC), fixed permissions (0644), and zero OS-specific
 * extra fields so macOS and Linux CI produce byte-identical archives.
 */
export function buildDeterministicZip(entries) {
  const sorted = [...entries].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0
  )
  const localParts = []
  const centralParts = []
  let offset = 0

  // DOS time/date for 1980-01-01 00:00:00 (standard reproducible-builds epoch).
  const dosTime = 0x0000
  const dosDate = 0x0021

  for (const entry of sorted) {
    const nameBuf = Buffer.from(entry.name, "utf8")
    const data = entry.data
    const crc = crc32(data)
    const compressed = deflateRawSync(data, { level: 9 })
    const useDeflate = compressed.length < data.length
    const method = useDeflate ? 8 : 0
    const body = useDeflate ? compressed : data

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0) // Local file header signature
    localHeader.writeUInt16LE(20, 4) // Version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(body.length, 18)
    localHeader.writeUInt32LE(data.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28) // Extra field length

    localParts.push(localHeader, nameBuf, body)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0) // Central directory signature
    centralHeader.writeUInt16LE(0x0314, 4) // Version made by: Unix (3), zip 2.0 (20)
    centralHeader.writeUInt16LE(20, 6) // Version needed
    centralHeader.writeUInt16LE(0x0800, 8) // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(body.length, 20)
    centralHeader.writeUInt32LE(data.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30) // Extra length
    centralHeader.writeUInt16LE(0, 32) // Comment length
    centralHeader.writeUInt16LE(0, 34) // Disk number start
    centralHeader.writeUInt16LE(0, 36) // Internal file attributes
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38) // Regular file 0644
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + body.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0) // End of central directory signature
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(sorted.length, 8)
  eocd.writeUInt16LE(sorted.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

export function validateCompanionManifest(
  manifest,
  extensionDir = EXTENSION_DIR
) {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("manifest.json must be a JSON object.")
  }
  if (manifest.manifest_version !== 3) {
    throw new Error(
      "Ditto Companion must be Manifest V3 (manifest_version: 3)."
    )
  }
  if (
    typeof manifest.version !== "string" ||
    !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(
      manifest.version
    ) ||
    manifest.version === "0.0.0" ||
    manifest.version.split(".").some((part) => Number(part) > 65535)
  ) {
    throw new Error(`Invalid extension version "${manifest.version}".`)
  }
  if ("key" in manifest) {
    throw new Error(
      "manifest.json must not commit a static key (CWS assigns the production key)."
    )
  }
  if ("externally_connectable" in manifest) {
    throw new Error(
      "Ditto Companion must not declare externally_connectable web origins (Hacktron Atlas invariant)."
    )
  }
  const perms = Array.isArray(manifest.permissions)
    ? [...manifest.permissions].sort()
    : []
  for (const p of perms) {
    if (FORBIDDEN_PERMISSIONS.has(p)) {
      throw new Error(
        `Forbidden extension permission "${p}" found in manifest.json.`
      )
    }
  }
  if (JSON.stringify(perms) !== JSON.stringify(EXPECTED_PERMISSIONS)) {
    throw new Error(
      `manifest.json permissions must be exactly ${JSON.stringify(EXPECTED_PERMISSIONS)}, got ${JSON.stringify(perms)}.`
    )
  }
  // Chrome shares the embedded app's first-party session with the side panel
  // when the extension has host access to the app. Keep that access site-specific.
  const hosts = manifest.host_permissions
  if (
    !Array.isArray(hosts) ||
    hosts.length !== 1 ||
    hosts[0] !== EXPECTED_HOST_PERMISSION ||
    "optional_host_permissions" in manifest
  ) {
    throw new Error(
      `manifest.json host permissions must be exactly ["${EXPECTED_HOST_PERMISSION}"].`
    )
  }
  const csp = manifest.content_security_policy?.extension_pages || ""
  const expectedCspDirectives = new Map([
    ["script-src", "'self'"],
    ["object-src", "'self'"],
    ["frame-src", "https://app.heyditto.ai"],
    ["connect-src", "'none'"],
  ])
  const parsedCspDirectives = new Map()
  let duplicateCspDirective = false
  for (const directive of csp
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)) {
    const [name, ...sources] = directive.split(/\s+/)
    if (!name || parsedCspDirectives.has(name)) {
      duplicateCspDirective = true
    } else {
      parsedCspDirectives.set(name, sources)
    }
  }
  if (
    duplicateCspDirective ||
    parsedCspDirectives.size !== expectedCspDirectives.size ||
    [...expectedCspDirectives].some(([name, source]) => {
      const sources = parsedCspDirectives.get(name)
      return !sources || sources.length !== 1 || sources[0] !== source
    })
  ) {
    throw new Error(`manifest.json extension_pages CSP is too weak: "${csp}"`)
  }
  const sidePanelPath = manifest.side_panel?.default_path
  if (!sidePanelPath || !existsSync(join(extensionDir, sidePanelPath))) {
    throw new Error(`Missing side_panel.default_path asset: ${sidePanelPath}`)
  }
  const swPath = manifest.background?.service_worker
  if (!swPath || !existsSync(join(extensionDir, swPath))) {
    throw new Error(`Missing background.service_worker asset: ${swPath}`)
  }
  for (const iconPath of Object.values(manifest.icons || {})) {
    if (!existsSync(join(extensionDir, String(iconPath)))) {
      throw new Error(`Missing extension icon asset: ${iconPath}`)
    }
  }
}

export function collectExtensionFiles(extensionDir = EXTENSION_DIR) {
  const entries = []
  const walk = (dir) => {
    const names = readdirSync(dir).sort()
    for (const name of names) {
      if (
        name.startsWith(".") ||
        name.endsWith(".pem") ||
        name.endsWith(".key")
      ) {
        if (name.endsWith(".pem") || name.endsWith(".key")) {
          throw new Error(
            `Refusing private key file inside extension directory: ${name}`
          )
        }
        continue
      }
      const full = join(dir, name)
      const st = statSync(full)
      if (st.isDirectory()) {
        walk(full)
      } else if (st.isFile()) {
        const rel = relative(extensionDir, full).split("\\").join("/")
        entries.push({ name: rel, data: readFileSync(full) })
      }
    }
  }
  walk(extensionDir)
  return entries
}

const FORBIDDEN_NETWORK_PATTERNS = [
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\bWebSocket\b/,
  /\bEventSource\b/,
  /\bsendBeacon\s*\(/,
]

const REMOTE_CODE_SCANNED_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".html",
  ".htm",
  ".css",
  ".json",
])

/**
 * Manifest V3 / Chrome Web Store ("Blue Argon") remotely hosted code checks.
 * Any match in any packaged extension file — including lazy chunks and dead
 * code — fails packaging and release before upload.
 */
export const FORBIDDEN_REMOTE_CODE_RULES = [
  {
    name: "Google API script loader (apis.google.com/js)",
    pattern: /https?:\/\/apis\.google\.com\/js\b|\bapis\.google\.com\/js\//i,
  },
  {
    name: "reCAPTCHA script loader",
    pattern:
      /https?:\/\/(?:www\.)?(?:google\.com|recaptcha\.net)\/recaptcha\/|\brecaptcha\/(?:api|enterprise)\.js\b/i,
  },
  {
    name: "gstatic remote script loader",
    pattern:
      /https?:\/\/(?:www\.)?gstatic\.com\/(?:(?:firebasejs|recaptcha)\/|[^\s"'`<>()]*\.(?:mjs|cjs|js)\b)/i,
  },
  {
    name: "remote analytics or tag manager script",
    pattern:
      /https?:\/\/(?:www\.)?(?:googletagmanager\.com\/|google-analytics\.com\/(?:analytics|ga|gtag)\.js|connect\.facebook\.net\/|cdn\.segment\.com\/|plausible\.io\/js\/)/i,
  },
  {
    name: "public JS CDN URL",
    pattern:
      /https?:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|esm\.sh|cdn\.skypack\.dev|skypack\.dev|ajax\.googleapis\.com|code\.jquery\.com)\//i,
  },
  {
    name: "remote <script src> tag",
    pattern: /<script\b[^>]*\bsrc\s*=\s*["'`]?(?:https?:|\/\/)/i,
  },
  {
    name: "remote importScripts() call",
    pattern: /\bimportScripts\s*\(\s*["'`]https?:/i,
  },
  {
    name: "remote dynamic import() call",
    pattern: /\bimport\s*\(\s*["'`]https?:/i,
  },
  {
    name: "remote JavaScript file URL",
    pattern:
      /https?:\/\/[^\s"'`<>()\\,;]+\.(?:mjs|cjs|js)(?=[?#"'`\s<>)\]}]|$)/i,
  },
]

function isRemoteCodeScannedFile(name) {
  const lower = name.toLowerCase()
  for (const ext of REMOTE_CODE_SCANNED_EXTENSIONS) {
    if (lower.endsWith(ext)) return true
  }
  return false
}

export function findRemoteHostedCodeViolations(entries) {
  const violations = []
  for (const entry of entries) {
    if (!isRemoteCodeScannedFile(entry.name)) continue
    const text = entry.data.toString("utf8")
    for (const rule of FORBIDDEN_REMOTE_CODE_RULES) {
      const match = rule.pattern.exec(text)
      if (match) {
        const start = Math.max(0, match.index - 24)
        const end = Math.min(text.length, match.index + match[0].length + 40)
        violations.push({
          file: entry.name,
          rule: rule.name,
          match: match[0],
          snippet: text.slice(start, end).replace(/\s+/g, " "),
        })
      }
    }
  }
  return violations
}

export function validateNoRemoteHostedCode(entries) {
  const violations = findRemoteHostedCodeViolations(entries)
  if (violations.length > 0) {
    const details = violations
      .slice(0, 20)
      .map((v) => `  - ${v.file}: ${v.rule} (matched "${v.match}")`)
      .join("\n")
    throw new Error(
      `Chrome Web Store Manifest V3 remotely hosted code check failed (${violations.length} violation(s)):\n${details}`
    )
  }
}

export function validateExtensionSourceInvariants(entries) {
  for (const entry of entries) {
    if (!entry.name.endsWith(".js") && !entry.name.endsWith(".mjs")) continue
    const text = entry.data.toString("utf8")
    for (const pattern of FORBIDDEN_NETWORK_PATTERNS) {
      if (pattern.test(text)) {
        throw new Error(
          `Extension source "${entry.name}" violates the zero-network invariant (matched ${pattern}).`
        )
      }
    }
    if (
      entry.name === "sidepanel.js" &&
      /addEventListener\s*\(\s*["']message["']/.test(text)
    ) {
      throw new Error(
        `Extension source "${entry.name}" must not attach a window "message" listener (Hacktron Atlas invariant).`
      )
    }
  }
}

const RENDERER_PAGE = "extensions/ditto-companion/renderer.html"
const RENDERER_PUBLIC_METADATA = new Set([
  "chrome-app-version.txt",
  "_headers",
  "_redirects",
  "robots.txt",
  "push-sw.js",
  "update-sw.js",
  "sw.js",
  "manifest.webmanifest",
  "manifest-dark.webmanifest",
  "assets/brand-kit/wavegrids/manifest.json",
])
const RENDERER_CONNECT_ORIGINS = [
  "https://api.heyditto.ai",
  "wss://api.heyditto.ai",
  "https://identitytoolkit.googleapis.com",
  "https://securetoken.googleapis.com",
  "https://firebaseinstallations.googleapis.com",
]

function collectRendererFiles(rendererDir) {
  const files = collectExtensionFiles(rendererDir).filter(
    ({ name }) => !RENDERER_PUBLIC_METADATA.has(name)
  )
  if (!files.some(({ name }) => name === RENDERER_PAGE)) {
    throw new Error(
      "Build the Chrome extension renderer with Vite before packaging."
    )
  }
  if (!files.some(({ name }) => /^assets\/main-.+\.js$/.test(name))) {
    throw new Error(
      "The bundled HeyDitto renderer is missing its JavaScript entry."
    )
  }
  return files
}

function packageFiles(extensionDir, manifest, rendererDir) {
  const extensionFiles = collectExtensionFiles(extensionDir).filter(
    ({ name }) =>
      name !== "renderer.html" &&
      (rendererDir || name !== "chrome-email-return.js")
  )
  validateExtensionSourceInvariants(extensionFiles)
  if (!rendererDir) {
    return extensionFiles.map((entry) =>
      entry.name === "manifest.json"
        ? {
            ...entry,
            data: Buffer.from(JSON.stringify(manifest, null, 2) + "\n"),
          }
        : entry
    )
  }

  // These host permissions apply only to the packaged app's known backend and
  // Firebase endpoints. Chrome still blocks all remote scripts in the ZIP.
  const packagedManifest = {
    ...manifest,
    host_permissions: RENDERER_CONNECT_ORIGINS.filter((origin) =>
      origin.startsWith("https://")
    ).map((origin) => `${origin}/*`),
    content_scripts: [
      {
        matches: ["https://auth.heyditto.ai/chrome-email-sign-in.html*"],
        js: ["chrome-email-return.js"],
        run_at: "document_end",
      },
    ],
    content_security_policy: {
      extension_pages: `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; frame-src 'self'; connect-src 'self' ${RENDERER_CONNECT_ORIGINS.join(" ")}`,
    },
  }
  const files = new Map(
    collectRendererFiles(rendererDir).map((entry) => [entry.name, entry])
  )
  for (const entry of extensionFiles) {
    if (files.has(entry.name)) {
      throw new Error(
        `Bundled app conflicts with extension asset: ${entry.name}`
      )
    }
    let data = entry.data
    if (entry.name === "manifest.json") {
      data = Buffer.from(JSON.stringify(packagedManifest, null, 2) + "\n")
    } else if (entry.name === "sidepanel.html") {
      const html = data.toString("utf8")
      const remoteApp =
        'src="https://app.heyditto.ai/?surface=chrome-sidepanel"'
      if (html.split(remoteApp).length !== 2) {
        throw new Error(
          "Expected the side panel to have a single Ditto app frame."
        )
      }
      data = Buffer.from(html.replace(remoteApp, `src="/${RENDERER_PAGE}"`))
    }
    files.set(entry.name, { name: entry.name, data })
  }
  return [...files.values()]
}

export function packageCompanionExtension({
  extensionDir = EXTENSION_DIR,
  outDir = resolve("dist"),
  verify = false,
  rendererDir,
  version,
} = {}) {
  const manifestPath = join(extensionDir, "manifest.json")
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  if (rendererDir) {
    const builtVersion = readFileSync(
      join(rendererDir, "chrome-app-version.txt"),
      "utf8"
    ).trim()
    if (version !== undefined && version !== builtVersion) {
      throw new Error(
        `Renderer version ${builtVersion} does not match requested release ${version}.`
      )
    }
    manifest.version = builtVersion
  } else if (version !== undefined) {
    manifest.version = version
  }
  validateCompanionManifest(manifest, extensionDir)
  const entries = packageFiles(extensionDir, manifest, rendererDir)
  validateNoRemoteHostedCode(entries)
  const nestedManifest = entries.find(({ name }) =>
    name.toLowerCase().endsWith("/manifest.json")
  )
  if (nestedManifest) {
    throw new Error(
      `Chrome Web Store packages allow only the root manifest.json. Found ${nestedManifest.name}.`
    )
  }
  const zip1 = buildDeterministicZip(entries)
  const sha1 = createHash("sha256").update(zip1).digest("hex")

  if (verify) {
    const zip2 = buildDeterministicZip(
      packageFiles(extensionDir, manifest, rendererDir)
    )
    const sha2 = createHash("sha256").update(zip2).digest("hex")
    if (sha1 !== sha2 || !zip1.equals(zip2)) {
      throw new Error(`Reproducibility check failed: ${sha1} !== ${sha2}`)
    }
  }

  mkdirSync(outDir, { recursive: true })
  const zipName = `ditto-companion-${manifest.version}.zip`
  const zipPath = join(outDir, zipName)
  const shaPath = `${zipPath}.sha256`
  writeFileSync(zipPath, zip1)
  writeFileSync(shaPath, `${sha1}  ${zipName}\n`)

  return {
    version: manifest.version,
    zipName,
    zipPath,
    shaPath,
    sha256: sha1,
    bytes: zip1.length,
    fileCount: entries.length,
  }
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isEntrypoint) {
  const { values } = parseArgs({
    options: {
      verify: { type: "boolean" },
      "out-dir": { type: "string" },
      "renderer-dir": { type: "string" },
      version: { type: "string" },
    },
  })
  const result = packageCompanionExtension({
    outDir: values["out-dir"] ? resolve(values["out-dir"]) : undefined,
    rendererDir: resolve(values["renderer-dir"] ?? "build/chrome-renderer"),
    verify: values.verify,
    version: values.version,
  })
  console.log(
    JSON.stringify(
      {
        ok: true,
        ...result,
        reproducible: Boolean(values.verify),
        bundledRenderer: true,
      },
      null,
      2
    )
  )
}

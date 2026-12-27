/**
 * Optional macOS Apple Silicon 3D hero-card plate generator ("Narrow Hybrid").
 *
 * Compiles and invokes Bloodshot's MetalRT + OIDN renderer with the bundled
 * `bloodshot/hero_card_3d.blood` template to produce a silent 1080p MP4 clip
 * (or a preview PNG still with `--still <seconds>`) that embeds directly into
 * a launch film's `film.html` via `<video data-plate>`.
 *
 * Never required on Linux CI or non-macOS hosts: fails cleanly with an
 * actionable install message when Bloodshot or Apple Silicon macOS is absent.
 */
import { spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { constants as osConstants } from "node:os"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export type Hero3dBgMode = "dark" | "light" | "wavegrid"

export const HERO3D_BG_MODES = ["dark", "light", "wavegrid"] as const

export const HERO3D_DEFAULTS = {
  duration: 4.0,
  fps: 30,
  yaw: -14,
  pitch: 4,
  cardX: 0,
  accent: "#22c55e",
  cardBg: "#f1f2f4",
  bgMode: "dark" as Hero3dBgMode,
  spp: 16,
  size: "1920x1080",
} as const

export const HERO3D_EXAMPLE_NAME = "hero_card_3d"
export const HERO3D_TEMPLATE_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../bloodshot/hero_card_3d.blood"
)

export class Hero3dError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exitCode = 1
  ) {
    super(message)
  }
}

export interface Hero3dOptions {
  image: string
  out: string
  duration?: number
  fps?: number
  yaw?: number
  pitch?: number
  cardX?: number
  accent?: string
  cardBg?: string
  bgMode?: string
  backdrop?: string
  spp?: number
  size?: string
  bloodshotDir?: string
  still?: number
  dryRun?: boolean
  json?: boolean
}

export interface NormalizedHero3dOptions {
  image: string
  out: string
  duration: number
  fps: number
  yaw: number
  pitch: number
  cardX: number
  accent: string
  cardBg: string
  bgMode: Hero3dBgMode
  backdrop?: string
  spp: number
  size: string
  bloodshotDir?: string
  still?: number
  dryRun: boolean
  json: boolean
}

export interface ImageDimensions {
  width: number
  height: number
}

export interface BloodshotInstall {
  dir: string | null
  launcher: string | null
  installed: boolean
}

export interface Hero3dPlan {
  template: string
  stagedPath: string | null
  binaryPath: string | null
  mode: "video" | "still"
  params: Record<string, string>
  buildCmd: string[] | null
  renderCmd: string[] | null
}

export interface Hero3dResult {
  dryRun: boolean
  mode: "video" | "still"
  out: string
  image: string
  durationSec: number
  fps: number
  size: string
  stillSec: number | null
  platform: string
  arch: string
  supportedPlatform: boolean
  bloodshotDir: string | null
  bloodshotInstalled: boolean
  cardDimensions: ImageDimensions | null
  params: Record<string, string>
  buildCmd?: string[] | null
  renderCmd?: string[] | null
}

export interface Hero3dRuntime {
  platform?: string
  arch?: string
  env?: Record<string, string | undefined>
  runProcess?: (
    cmd: string[],
    opts: { json: boolean; cwd?: string }
  ) => Promise<number>
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Pure-JS PNG / JPEG header dimension reader (no external binary required). */
export function readImageDimensions(bytes: Uint8Array): ImageDimensions | null {
  // PNG: 8-byte signature + IHDR chunk (width @ 16..20, height @ 20..24 BE).
  if (
    bytes.length >= 24 &&
    PNG_SIG.every((b, i) => bytes[i] === b) &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const width = view.getUint32(16, false)
    const height = view.getUint32(20, false)
    if (width > 0 && height > 0) return { width, height }
    return null
  }
  // JPEG: SOI (FF D8) followed by SOFn frame header.
  if (bytes.length >= 11 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = 2
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break
      while (offset < bytes.length && bytes[offset] === 0xff) offset++
      if (offset >= bytes.length) break
      const marker = bytes[offset++]
      if (marker === 0xd9 || marker === 0xda) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
      if (offset + 2 > bytes.length) break
      const segLen = view.getUint16(offset, false)
      if (segLen < 2 || offset + segLen > bytes.length) break
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      if (isSof && segLen >= 7) {
        const height = view.getUint16(offset + 3, false)
        const width = view.getUint16(offset + 5, false)
        if (width > 0 && height > 0) return { width, height }
        return null
      }
      offset += segLen
    }
  }
  return null
}

/** Clamped width/height aspect ratio for the Bloodshot card geometry. */
export function computeCardAspect(dims: ImageDimensions | null): number {
  if (!dims || !(dims.width > 0) || !(dims.height > 0)) return 1.6
  const clamped = Math.min(6.0, Math.max(0.3, dims.width / dims.height))
  return Math.round(clamped * 10_000) / 10_000
}

/** Validates #RGB or #RRGGBB sRGB hex color and normalizes to #rrggbb. */
export function normalizeHexColor(raw: string, flag: string): string {
  const s = raw.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase()
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    const [, r, g, b] = s
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase()
  }
  throw new Hero3dError(
    "usage",
    `${flag} must be a hex color like #22c55e (got "${raw}")`,
    2
  )
}

function checkFiniteRange(
  value: number,
  min: number,
  max: number,
  flag: string,
  integer = false
): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Hero3dError(
      "usage",
      `${flag} must be a ${integer ? "whole " : ""}number between ${min} and ${max}`,
      2
    )
  }
  if (integer && !Number.isInteger(value)) {
    throw new Hero3dError(
      "usage",
      `${flag} must be an integer between ${min} and ${max}`,
      2
    )
  }
  return value
}

export function validateHero3dOptions(
  opts: Hero3dOptions
): NormalizedHero3dOptions {
  if (!opts.image?.trim())
    throw new Hero3dError("usage", "hero3d needs --image <lifted.png>", 2)
  if (!opts.out?.trim())
    throw new Hero3dError("usage", "hero3d needs --out <clip.mp4>", 2)

  const duration = checkFiniteRange(
    opts.duration ?? HERO3D_DEFAULTS.duration,
    0.5,
    30.0,
    "--duration"
  )
  const fps = checkFiniteRange(
    opts.fps ?? HERO3D_DEFAULTS.fps,
    1,
    120,
    "--fps",
    true
  )
  const yaw = checkFiniteRange(
    opts.yaw ?? HERO3D_DEFAULTS.yaw,
    -45,
    45,
    "--yaw"
  )
  const pitch = checkFiniteRange(
    opts.pitch ?? HERO3D_DEFAULTS.pitch,
    -25,
    25,
    "--pitch"
  )
  const cardX = checkFiniteRange(
    opts.cardX ?? HERO3D_DEFAULTS.cardX,
    -1.5,
    1.5,
    "--card-x"
  )
  const spp = checkFiniteRange(
    opts.spp ?? HERO3D_DEFAULTS.spp,
    4,
    64,
    "--spp",
    true
  )
  const accent = normalizeHexColor(
    opts.accent ?? HERO3D_DEFAULTS.accent,
    "--accent"
  )
  const cardBg = normalizeHexColor(
    opts.cardBg ?? HERO3D_DEFAULTS.cardBg,
    "--card-bg"
  )

  const rawBg =
    opts.bgMode ?? (opts.backdrop ? "wavegrid" : HERO3D_DEFAULTS.bgMode)
  if (!(HERO3D_BG_MODES as readonly string[]).includes(rawBg)) {
    throw new Hero3dError(
      "usage",
      `--bg must be one of ${HERO3D_BG_MODES.join(", ")} (got "${rawBg}")`,
      2
    )
  }
  const bgMode = rawBg as Hero3dBgMode

  const size = (opts.size ?? HERO3D_DEFAULTS.size).trim()
  const sizeMatch = /^(\d+)x(\d+)$/i.exec(size)
  if (!sizeMatch) {
    throw new Hero3dError(
      "usage",
      `--size must be WxH like 1920x1080 (got "${size}")`,
      2
    )
  }
  const w = Number(sizeMatch[1])
  const h = Number(sizeMatch[2])
  if (w < 16 || w > 7680 || h < 16 || h > 7680 || w % 2 !== 0 || h % 2 !== 0) {
    throw new Hero3dError(
      "usage",
      "--size width and height must be even integers in 16..7680",
      2
    )
  }

  let still: number | undefined
  if (opts.still !== undefined) {
    still = checkFiniteRange(opts.still, 0, duration, "--still")
  }

  return {
    image: resolve(opts.image),
    out: resolve(opts.out),
    duration,
    fps,
    yaw,
    pitch,
    cardX,
    accent,
    cardBg,
    bgMode,
    backdrop: opts.backdrop ? resolve(opts.backdrop) : undefined,
    spp,
    size: `${w}x${h}`,
    bloodshotDir: opts.bloodshotDir ? resolve(opts.bloodshotDir) : undefined,
    still,
    dryRun: Boolean(opts.dryRun),
    json: Boolean(opts.json),
  }
}

/** True on Apple Silicon macOS where Bloodshot MetalRT + OIDN is supported. */
export function isSupportedHero3dPlatform(
  platform: string = process.platform,
  arch: string = process.arch
): boolean {
  return platform === "darwin" && arch === "arm64"
}

export function resolveBloodshotInstall(
  bloodshotDirOpt?: string,
  env: Record<string, string | undefined> = process.env
): BloodshotInstall {
  const raw = bloodshotDirOpt?.trim() || env.BLOODSHOT_DIR?.trim()
  if (!raw) return { dir: null, launcher: null, installed: false }
  const dir = resolve(raw)
  const launcher = resolve(dir, "scripts/bloodshot")
  return { dir, launcher, installed: existsSync(launcher) }
}

export function buildBloodshotPlan(
  opts: NormalizedHero3dOptions,
  install: BloodshotInstall,
  dims: ImageDimensions | null
): Hero3dPlan {
  const mode = opts.still !== undefined ? "still" : "video"
  const aspect = computeCardAspect(dims)
  const params: Record<string, string> = {
    card_png: opts.image,
    card_aspect: String(aspect),
    card_yaw: String(opts.yaw),
    card_pitch: String(opts.pitch),
    card_x: String(opts.cardX),
    accent_hex: opts.accent,
    card_bg: opts.cardBg,
    duration: String(opts.duration),
    fps: String(opts.fps),
    bg_mode: opts.bgMode,
    spp: String(opts.spp),
  }
  if (opts.backdrop) params.backdrop_png = opts.backdrop

  const stagedPath = install.dir
    ? resolve(install.dir, `src/examples/studies/${HERO3D_EXAMPLE_NAME}.blood`)
    : null
  const binaryPath = install.dir
    ? resolve(install.dir, `target/${HERO3D_EXAMPLE_NAME}`)
    : null
  const buildCmd = install.launcher
    ? [install.launcher, "build", HERO3D_EXAMPLE_NAME]
    : null

  const setArgs = Object.entries(params).flatMap(([k, v]) => [
    "--set",
    `${k}=${v}`,
  ])
  const renderCmd = binaryPath
    ? [
        binaryPath,
        ...(mode === "still"
          ? ["--still", opts.out, "--at", `${opts.still}s`, "--match-render"]
          : ["--render", opts.out, "--no-audio"]),
        "--fps",
        String(opts.fps),
        "--size",
        opts.size,
        ...setArgs,
      ]
    : null

  return {
    template: HERO3D_TEMPLATE_PATH,
    stagedPath,
    binaryPath,
    mode,
    params,
    buildCmd,
    renderCmd,
  }
}

/** Stages the template only when content differs to keep Bloodshot builds warm. */
export function stageHeroTemplate(templatePath: string, targetPath: string) {
  const next = readFileSync(templatePath)
  if (existsSync(targetPath)) {
    const prev = readFileSync(targetPath)
    if (prev.equals(next)) return false
  }
  mkdirSync(dirname(targetPath), { recursive: true })
  writeFileSync(targetPath, next)
  return true
}

function defaultRunProcess(
  cmd: string[],
  { json, cwd }: { json: boolean; cwd?: string }
): Promise<number> {
  return new Promise((done, fail) => {
    const child = spawn(cmd[0]!, cmd.slice(1), {
      cwd,
      stdio: json ? ["ignore", 2, 2] : "inherit",
      env: process.env,
    })
    child.on("error", fail)
    child.on("close", (code, signal) =>
      done(code ?? (signal ? 128 + (osConstants.signals[signal] ?? 0) : 1))
    )
  })
}

export async function runHero3d(
  rawOpts: Hero3dOptions,
  runtime: Hero3dRuntime = {}
): Promise<Hero3dResult> {
  const opts = validateHero3dOptions(rawOpts)
  if (!existsSync(opts.image)) {
    throw new Hero3dError("usage", `image not found at ${opts.image}`, 2)
  }
  if (opts.backdrop && !existsSync(opts.backdrop)) {
    throw new Hero3dError(
      "usage",
      `backdrop image not found at ${opts.backdrop}`,
      2
    )
  }
  if (!existsSync(HERO3D_TEMPLATE_PATH)) {
    throw new Hero3dError(
      "internal",
      `hero3d template missing at ${HERO3D_TEMPLATE_PATH}`,
      1
    )
  }

  const dims = readImageDimensions(readFileSync(opts.image))
  const platform = runtime.platform ?? process.platform
  const arch = runtime.arch ?? process.arch
  const supportedPlatform = isSupportedHero3dPlatform(platform, arch)
  const install = resolveBloodshotInstall(opts.bloodshotDir, runtime.env)
  const plan = buildBloodshotPlan(opts, install, dims)

  const base: Hero3dResult = {
    dryRun: opts.dryRun,
    mode: plan.mode,
    out: opts.out,
    image: opts.image,
    durationSec: opts.duration,
    fps: opts.fps,
    size: opts.size,
    stillSec: opts.still ?? null,
    platform,
    arch,
    supportedPlatform,
    bloodshotDir: install.dir,
    bloodshotInstalled: install.installed,
    cardDimensions: dims,
    params: plan.params,
  }

  if (opts.dryRun) {
    return {
      ...base,
      buildCmd: plan.buildCmd,
      renderCmd: plan.renderCmd,
    }
  }

  if (!supportedPlatform) {
    throw new Hero3dError(
      "hero3d_unsupported_platform",
      `hero3d requires macOS on Apple Silicon (MetalRT + OIDN); current platform is ${platform}/${arch}. Standard 2D launch-film rendering via \`video-engine film\` works on all platforms.`,
      2
    )
  }

  if (
    !install.installed ||
    !install.dir ||
    !plan.stagedPath ||
    !plan.buildCmd ||
    !plan.renderCmd
  ) {
    const detail = install.dir
      ? `no Bloodshot launcher at ${install.launcher}`
      : "BLOODSHOT_DIR is not set and --bloodshot-dir was not passed"
    throw new Hero3dError(
      "video_dependency_missing",
      `Bloodshot is not available (${detail}). On Apple Silicon macOS, clone https://github.com/anomalyco/bloodshot, run \`./scripts/bloodshot setup\`, then pass --bloodshot-dir <path> or set BLOODSHOT_DIR=<path>.`,
      127
    )
  }

  const stagedChanged = stageHeroTemplate(plan.template, plan.stagedPath)
  mkdirSync(dirname(opts.out), { recursive: true })

  const runProcess = runtime.runProcess ?? defaultRunProcess
  const binaryFresh =
    !stagedChanged &&
    plan.binaryPath !== null &&
    existsSync(plan.binaryPath) &&
    statSync(plan.binaryPath).mtimeMs >= statSync(plan.stagedPath).mtimeMs

  if (!binaryFresh) {
    const buildCode = await runProcess(plan.buildCmd, {
      json: opts.json,
      cwd: install.dir,
    })
    if (buildCode !== 0) {
      throw new Hero3dError(
        "step_failed",
        `bloodshot build exited with code ${buildCode}`,
        buildCode
      )
    }
  }

  const renderCode = await runProcess(plan.renderCmd, {
    json: opts.json,
    cwd: install.dir,
  })
  if (renderCode !== 0) {
    throw new Hero3dError(
      "step_failed",
      `hero3d render exited with code ${renderCode}`,
      renderCode
    )
  }

  if (!existsSync(opts.out)) {
    throw new Hero3dError(
      "result_missing",
      `hero3d completed without writing ${opts.out}`,
      1
    )
  }

  return base
}

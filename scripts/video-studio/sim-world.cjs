// A deterministic stand-in for Video Studio on a Mac, for the local video
// agent's tests and eval (DITTO-3645). It answers the same video_* tool calls
// as desktop/runtime/src/video-service.cjs, with the same result shapes, and
// writes the same work-dir files the runner reads timing from
// (rec/<scene>/frames.json, audio/vo/durations.json, video.json), but runs no
// simulator, browser, TTS or ffmpeg. Element names come from the storyboard's
// `world.routes`; durations come from the steps (hold ms, typing speed) and
// from narration word counts.
//
// It measures whether a model can drive the tool loop: find locators, write
// scenes, tune holds so action covers narration, build and pass QA. It does
// not measure the real recorder or engine; run eval-local-agent with
// --world real for that.

const fs = require("node:fs")
const path = require("node:path")
const crypto = require("node:crypto")

const WORDS_PER_SEC = 2.6
const SCENE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const TARGET_LUFS = -16

function errorResult(code, message) {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { code, message },
  }
}

function ok(structured) {
  return {
    content: [{ type: "text", text: JSON.stringify(structured) }],
    structuredContent: structured,
  }
}

const norm = (s) =>
  String(s ?? "")
    .trim()
    .toLowerCase()

// RFC 6902 subset the agent needs: add, replace, remove on object paths and
// array indexes ("-" appends).
function applyPatch(doc, ops) {
  const out = structuredClone(doc)
  for (const op of ops) {
    if (!op || typeof op.path !== "string" || !op.path.startsWith("/"))
      throw new Error(`invalid patch op ${JSON.stringify(op)}`)
    const keys = op.path
      .slice(1)
      .split("/")
      .map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~"))
    let parent = out
    for (const key of keys.slice(0, -1)) {
      if (parent[key] === undefined || parent[key] === null) {
        if (op.op === "remove") throw new Error(`${op.path} does not exist`)
        parent[key] = {}
      }
      parent = parent[key]
      if (typeof parent !== "object")
        throw new Error(`${op.path} is not inside an object`)
    }
    const last = keys[keys.length - 1]
    if (op.op === "add" || op.op === "replace") {
      if (op.value === undefined) throw new Error(`${op.path}: value missing`)
      if (Array.isArray(parent)) {
        if (last === "-" && op.op === "add") parent.push(op.value)
        else {
          const index = arrayIndex(op, last, parent, op.op === "add")
          if (op.op === "add") parent.splice(index, 0, op.value)
          else parent[index] = op.value
        }
      } else parent[last] = op.value
    } else if (op.op === "remove") {
      if (Array.isArray(parent))
        parent.splice(arrayIndex(op, last, parent, false), 1)
      else delete parent[last]
    } else throw new Error(`unsupported op ${op.op}`)
  }
  return out
}

// An RFC 6902 array index: add may target the end, replace and remove an
// existing element.
function arrayIndex(op, token, array, allowEnd) {
  const index = Number(token)
  if (
    !/^(0|[1-9]\d*)$/.test(token) ||
    index > array.length ||
    (!allowEnd && index >= array.length)
  )
    throw new Error(`${op.path} does not exist`)
  return index
}

function validateManifest(m) {
  const errors = []
  if (typeof m.output !== "string" || !/^[^/\\]+\.mp4$/.test(m.output))
    errors.push("/output must be a file name ending in .mp4")
  if (!m.vo || typeof m.vo !== "object" || Array.isArray(m.vo))
    errors.push("/vo must be an object of lines")
  if (m.scenes !== undefined) {
    if (!Array.isArray(m.scenes)) errors.push("/scenes must be an array")
    else
      m.scenes.forEach((s, i) => {
        if (!s || typeof s.name !== "string")
          errors.push(`/scenes/${i}/name is required`)
        if (s?.vo !== undefined && !(m.vo && s.vo in m.vo))
          errors.push(`/scenes/${i}/vo names no line in /vo`)
      })
  }
  return errors
}

const ACTIONS = ["url", "click", "type", "select", "scroll", "hold", "ev"]

function checkSteps(steps) {
  if (!Array.isArray(steps) || steps.length === 0)
    return "steps must be a non-empty array"
  for (const [i, step] of steps.entries()) {
    if (!step || typeof step !== "object" || Array.isArray(step))
      return `step ${i} must be an object`
    const keys = ACTIONS.filter((k) => k in step)
    if (keys.length !== 1)
      return `step ${i} needs exactly one of ${ACTIONS.join(", ")}`
    const k = keys[0]
    if (k === "hold" && !(Number.isFinite(step.hold) && step.hold >= 0))
      return `step ${i}: hold is milliseconds`
    if (k === "type" && (typeof step.type !== "string" || !step.into))
      return `step ${i}: type needs text and "into"`
    if (k === "select" && typeof step.option !== "string")
      return `step ${i}: select needs "option"`
    if (
      k === "url" &&
      (typeof step.url !== "string" || !step.url.startsWith("/"))
    )
      return `step ${i}: url is an app path`
    for (const key of ["click", "scroll", "select", "into"])
      if (key in step && (!step[key] || typeof step[key] !== "object"))
        return `step ${i}: ${key} needs a locator object`
  }
  return null
}

class SimVideoWorld {
  constructor({ storyboard, root, jobs = false }) {
    this.storyboard = storyboard
    this.routes = storyboard.world?.routes ?? {}
    this.elements = Object.values(this.routes).flat()
    this.root = root
    this.jobs = jobs
    this.projectDir = path.join(
      root,
      "repo",
      ".ditto",
      "videos",
      storyboard.slug
    )
    this.workDir = path.join(root, "work", storyboard.slug)
    fs.mkdirSync(this.projectDir, { recursive: true })
    fs.mkdirSync(this.workDir, { recursive: true })
    this.version = 0 // bumps on every input change
    this.recorded = new Map() // scene -> version recorded at
    this.written = new Map() // scene -> version written at
    this.manifestVersion = 0
    this.voiceVersion = -1
    this.musicDone = false
    this.builtVersion = -1
    this.sims = new Set()
    this.pendingJobs = new Map()
    this.stopped = false
    this.calls = []
    this.localPolicy = { status: () => ({ localStopped: this.stopped }) }
  }

  stop() {
    this.stopped = true
  }

  async project({ repo, slug }) {
    if (repo !== this.storyboard.repo || slug !== this.storyboard.slug)
      throw Object.assign(new Error("unknown project"), {
        code: "video_repo_not_registered",
      })
    return { repo, slug, projectDir: this.projectDir, workDir: this.workDir }
  }

  async freshCredentials() {
    throw Object.assign(new Error("Sign in to Ditto Desktop again."), {
      code: "video_auth_required",
    })
  }

  createSession() {
    let closed = false
    return {
      call: async (name, args) => {
        if (closed)
          return errorResult("video_session_closed", "This turn has ended.")
        return this.call(name, args)
      },
      close: () => {
        closed = true
      },
    }
  }

  manifest() {
    try {
      return JSON.parse(
        fs.readFileSync(path.join(this.projectDir, "video.json"), "utf8")
      )
    } catch {
      return {}
    }
  }

  async call(name, args = {}) {
    this.calls.push({ name, args })
    if (this.stopped)
      return errorResult(
        "local_stopped",
        "Local computer control is stopped on this Mac."
      )
    try {
      const result = this.dispatch(name, args)
      if (this.jobs && result.job) {
        const jobId = `job_${crypto.randomBytes(16).toString("hex")}`
        this.pendingJobs.set(jobId, result.value)
        return ok({ jobId, state: "running" })
      }
      return result.job ? ok(result.value) : result
    } catch (error) {
      return errorResult(
        error.code || "video_tool_failed",
        error.message || "failed"
      )
    }
  }

  dispatch(name, args) {
    const fail = (code, message) => {
      throw Object.assign(new Error(message), { code })
    }
    const needSlug = () => {
      if (args.slug !== this.storyboard.slug)
        fail("video_invalid_slug", "unknown slug")
    }
    const needSim = () => {
      if (!this.sims.has(args.simId))
        fail(
          "video_sim_not_found",
          "No such simulator. Start one with sim_start."
        )
    }
    switch (name) {
      case "video_job_status": {
        const value = this.pendingJobs.get(args.jobId)
        if (!value) fail("video_job_not_found", "No such job.")
        // Finished jobs stay pollable, as in VideoService.
        return ok({ jobId: args.jobId, state: "succeeded", result: value })
      }
      case "video_sim_start": {
        if (args.repo !== this.storyboard.repo)
          fail("video_repo_not_registered", "repo is not registered")
        const simId = `sim_${crypto.randomBytes(16).toString("hex")}`
        this.sims.add(simId)
        return {
          job: true,
          value: { simId, url: "http://127.0.0.1:3011", controlApiVersion: 1 },
        }
      }
      case "video_sim_stop":
        this.sims.delete(args.simId)
        return ok({ ok: true })
      case "video_sim_snapshot": {
        needSim()
        const route = args.route ?? Object.keys(this.routes)[0] ?? "/"
        const els = this.routes[route]
        const a11yTree = els
          ? els.map((e) => `- ${e.role} "${e.name}"`).join("\n")
          : `- heading "Not found"\n- text "No page at ${route}"`
        return {
          content: [
            { type: "text", text: JSON.stringify({ a11yTree, inflight: [] }) },
            { type: "image", mimeType: "image/jpeg", data: "" },
          ],
          structuredContent: { a11yTree, inflight: [] },
        }
      }
      case "video_sim_control":
        needSim()
        return ok({ ok: true })
      case "video_manifest_update": {
        needSlug()
        if (!Array.isArray(args.jsonPatch))
          fail("video_invalid_arguments", "jsonPatch must be an array")
        let next
        try {
          next = applyPatch(this.manifest(), args.jsonPatch)
        } catch (error) {
          return ok({ ok: false, errors: [error.message] })
        }
        const errors = validateManifest(next)
        if (errors.length) return ok({ ok: false, errors })
        fs.writeFileSync(
          path.join(this.projectDir, "video.json"),
          JSON.stringify(next, null, 1)
        )
        this.version += 1
        this.manifestVersion = this.version
        return ok({ ok: true, errors: [] })
      }
      case "video_scene_write": {
        needSlug()
        if (typeof args.scene !== "string" || !SCENE_NAME.test(args.scene))
          fail("video_invalid_arguments", "scene must be a scene name")
        const problem = checkSteps(args.steps)
        if (problem) fail("video_invalid_arguments", problem)
        fs.mkdirSync(path.join(this.projectDir, "scenes"), { recursive: true })
        fs.writeFileSync(
          path.join(this.projectDir, "scenes", `${args.scene}.json`),
          JSON.stringify(args.steps)
        )
        this.version += 1
        this.written.set(args.scene, this.version)
        return ok({ file: "record.ts" })
      }
      case "video_scene_record": {
        needSlug()
        needSim()
        const m = this.manifest()
        const names = Array.isArray(args.scenes)
          ? args.scenes
          : (m.scenes ?? []).map((s) => s.name)
        if (names.some((s) => typeof s !== "string" || !SCENE_NAME.test(s)))
          fail("video_invalid_arguments", "scenes must be scene names.")
        if (!names.length)
          fail("video_input_missing", "video.json has no scenes yet.")
        const locatorFailures = []
        let events = 0
        let total = 0
        for (const scene of names) {
          const file = path.join(this.projectDir, "scenes", `${scene}.json`)
          if (!fs.existsSync(file))
            fail(
              "video_input_missing",
              `Scene ${scene} has no steps; write it with scene_write.`
            )
          const steps = JSON.parse(fs.readFileSync(file, "utf8"))
          let ms = 0
          for (const [i, step] of steps.entries()) {
            const loc = step.click ?? step.scroll ?? step.select ?? step.into
            if (loc && !this.matches(loc)) {
              locatorFailures.push({
                scene,
                step: i,
                locator: loc,
                error: "no element matches",
              })
              break
            }
            ms += stepMs(step)
            events += 1
          }
          const dir = path.join(this.workDir, "rec", scene)
          fs.mkdirSync(dir, { recursive: true })
          fs.writeFileSync(
            path.join(dir, "frames.json"),
            JSON.stringify({ t0: 0, end: ms / 1000, frames: [] })
          )
          this.recorded.set(scene, this.version)
          total += ms / 1000
        }
        return {
          job: true,
          value: { events, durationSec: round2(total), locatorFailures },
        }
      }
      case "video_voice_list":
        return ok({
          providers: [
            {
              id: "kokoro",
              where: "local",
              available: true,
              voices: [{ id: "af_heart" }],
            },
          ],
        })
      case "video_voice_render": {
        needSlug()
        const vo = this.manifest().vo
        if (!vo || !Object.keys(vo).length)
          fail("video_input_missing", "video.json has no vo lines.")
        const durations = Object.fromEntries(
          Object.entries(vo).map(([k, text]) => [
            k,
            round2(
              String(text).split(/\s+/).filter(Boolean).length / WORDS_PER_SEC +
                0.15
            ),
          ])
        )
        fs.mkdirSync(path.join(this.workDir, "audio", "vo"), {
          recursive: true,
        })
        fs.writeFileSync(
          path.join(this.workDir, "audio", "vo", "durations.json"),
          JSON.stringify(durations)
        )
        this.voiceVersion = this.version
        this.voText = JSON.stringify(vo)
        return {
          job: true,
          value: {
            lines: Object.entries(durations).map(([key, durSec]) => ({
              key,
              durSec,
              aligned: true,
            })),
          },
        }
      }
      case "video_music_render": {
        needSlug()
        this.musicDone = true
        this.version += 1
        return {
          job: true,
          value: {
            file: "audio/music.wav",
            lufs: -20,
            durationSec: 60,
            targetSec: 60,
          },
        }
      }
      case "video_cut_build": {
        needSlug()
        const m = this.manifest()
        const scenes = m.scenes ?? []
        if (!scenes.length)
          fail("video_input_missing", "video.json has no scenes.")
        for (const s of scenes) {
          if (!this.recorded.has(s.name))
            fail(
              "video_input_missing",
              `Scene ${s.name} has not been recorded.`
            )
          if (this.recorded.get(s.name) < (this.written.get(s.name) ?? 0))
            fail(
              "video_input_stale",
              `Scene ${s.name} changed since it was recorded; record it again.`
            )
        }
        if (this.voiceVersion < 0)
          fail(
            "video_input_missing",
            "Render the narration first (voice_render)."
          )
        if (
          this.voiceVersion < this.manifestVersion &&
          this.voText !== JSON.stringify(m.vo)
        )
          fail(
            "video_input_stale",
            "The narration changed; run voice_render again."
          )
        if (m.music && !this.musicDone)
          fail("video_input_missing", "Render the music first (music_render).")
        const timeline = []
        let t = 0
        const durations = JSON.parse(
          fs.readFileSync(
            path.join(this.workDir, "audio", "vo", "durations.json"),
            "utf8"
          )
        )
        for (const s of scenes) {
          const rec = JSON.parse(
            fs.readFileSync(
              path.join(this.workDir, "rec", s.name, "frames.json"),
              "utf8"
            )
          )
          const vo = (durations[s.vo] ?? 0) + (s.voOffset ?? 0.5)
          const dur = Math.max(rec.end - rec.t0, vo)
          timeline.push({
            scene: s.name,
            start: round2(t),
            dur: round2(dur),
            vo: s.vo,
          })
          t += dur
        }
        const gain = Number.isFinite(m.music?.gainDb) ? m.music.gainDb : -20
        const lufs = round1(TARGET_LUFS - 0.1 + Math.max(0, gain + 20) * 0.25)
        fs.mkdirSync(path.join(this.workDir, "build"), { recursive: true })
        fs.writeFileSync(
          path.join(this.workDir, "build", "timeline.json"),
          JSON.stringify(timeline)
        )
        this.built = { lufs, durationSec: round2(t), timeline }
        this.builtVersion = this.version
        return {
          job: true,
          value: {
            mp4: `out/${m.output}`,
            srt: `out/${m.output.replace(/\.mp4$/, ".srt")}`,
            durationSec: round2(t),
            lufs,
          },
        }
      }
      case "video_cut_inspect":
        needSlug()
        if (!this.built) fail("video_input_missing", "Build the cut first.")
        return ok({
          frames: this.built.timeline.map((s) => ({
            scene: s.scene,
            t: round2(s.start + s.dur / 2),
          })),
        })
      case "video_cut_qa": {
        needSlug()
        if (!this.built)
          fail("video_input_missing", "This video has no finished cut yet.")
        if (this.builtVersion !== this.version)
          fail(
            "video_cut_stale",
            "The inputs changed since the last build; run cut_build again."
          )
        const lufs = this.built.lufs
        const pass = Math.abs(lufs - TARGET_LUFS) <= 0.5
        return ok({
          lufs,
          overlaps: [],
          captionIssues: [],
          flagAudit: null,
          durationSec: this.built.durationSec,
          pass,
        })
      }
      default:
        return errorResult("video_unknown_tool", "Unsupported video tool.")
    }
  }

  matches(loc) {
    if (typeof loc !== "object" || !loc) return false
    if (loc.label !== undefined)
      return this.elements.some(
        (e) =>
          ["textbox", "combobox", "spinbutton", "checkbox"].includes(e.role) &&
          norm(e.name) === norm(loc.label)
      )
    if (loc.text !== undefined)
      return this.elements.some((e) => norm(e.name).includes(norm(loc.text)))
    if (loc.role === undefined || loc.name === undefined) return false
    return this.elements.some(
      (e) =>
        e.role === loc.role &&
        (loc.exact
          ? e.name === loc.name
          : norm(e.name).includes(norm(loc.name)))
    )
  }
}

function stepMs(step) {
  if ("hold" in step) return step.hold
  if ("url" in step) return 1200
  if ("click" in step) return (Number.isFinite(step.ms) ? step.ms : 600) + 250
  if ("type" in step) {
    const lo = Number.isFinite(step.min) ? step.min : 40
    const hi = Number.isFinite(step.max) ? step.max : 90
    return step.type.length * ((lo + hi) / 2) + 300
  }
  if ("select" in step) return 900
  if ("scroll" in step) return 700
  return 0
}

const round2 = (n) => Math.round(n * 100) / 100
const round1 = (n) => Math.round(n * 10) / 10

module.exports = { SimVideoWorld, applyPatch, stepMs }

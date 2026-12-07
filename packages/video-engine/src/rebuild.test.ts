/**
 * `video-engine rebuild`: the simulator config, committed-video discovery,
 * per-stage credentials and the stage sequence, with a fake simulator and
 * fake stages. The real pipeline is exercised end to end by the runner proof
 * (runner/README.md); these tests pin the contract the drift job relies on.
 */
import { describe, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { headlessShellDir } from "./chromium"
import { actionTimeout } from "./record-lib"
import {
  committedVideos,
  failedLocators,
  parseSimulatorConfig,
  readLocatorFailures,
  rebuild,
  RebuildError,
  stageEnv,
  type StageResult,
  ttsEnv,
} from "./rebuild"

const CONFIG = `
[simulator]
version = 1
build = "pnpm sim:build"
serve = "pnpm sim:start --port {port}"
ready = "/__ditto_sim/health"

[simulator.gates]
build = "pnpm sim:build"
`

function repoWith(videos: string[], config = CONFIG): string {
  const repo = mkdtempSync(join(tmpdir(), "rebuild-repo-"))
  mkdirSync(join(repo, ".ditto"), { recursive: true })
  writeFileSync(join(repo, ".ditto/config.toml"), config)
  for (const slug of videos) {
    const dir = join(repo, ".ditto/videos", slug)
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, "video.json"),
      JSON.stringify({ output: `${slug}.mp4` })
    )
    writeFileSync(join(dir, "record.ts"), "// generated")
  }
  return repo
}

const fakeSim = (calls: string[]) => async () => {
  calls.push("sim:start")
  return {
    url: "http://127.0.0.1:4555",
    stop: async () => {
      calls.push("sim:stop")
    },
  }
}

describe("parseSimulatorConfig", () => {
  test("reads build, serve and ready", () => {
    expect(parseSimulatorConfig(CONFIG)).toEqual({
      build: "pnpm sim:build",
      serve: "pnpm sim:start --port {port}",
      ready: "/__ditto_sim/health",
    })
  })

  test("refuses a config without a usable simulator", () => {
    expect(() => parseSimulatorConfig("[review]\nx = 1\n")).toThrow(
      "no [simulator] table"
    )
    expect(() =>
      parseSimulatorConfig('[simulator]\nbuild = "b"\nserve = "s"\n')
    ).toThrow("serve must take {port}")
    expect(() =>
      parseSimulatorConfig(
        '[simulator]\nbuild = "b"\nserve = "s {port}"\nready = "http://x/"\n'
      )
    ).toThrow("ready must be a path")
    expect(() => parseSimulatorConfig("[simulator")).toThrow(RebuildError)
  })
})

describe("committedVideos", () => {
  test("lists video dirs with a manifest and record.ts, by slug", () => {
    const repo = repoWith(["zeta", "alpha"])
    mkdirSync(join(repo, ".ditto/videos/no-record"))
    writeFileSync(join(repo, ".ditto/videos/no-record/video.json"), "{}")
    mkdirSync(join(repo, ".ditto/videos/Bad_Slug"))
    expect(committedVideos(repo).map((v) => v.slug)).toEqual(["alpha", "zeta"])
    expect(committedVideos(repo, ["zeta"]).map((v) => v.slug)).toEqual(["zeta"])
    expect(() => committedVideos(repo, ["nope"])).toThrow(
      "no committed video nope"
    )
  })
})

describe("credentials", () => {
  const runner = {
    PATH: "/usr/bin",
    AGENT_MCP_TOKEN: "ditto_agent_abc",
    AGENT_MCP_ENDPOINT: "https://api.heyditto.ai/mcp",
    ELEVENLABS_API_KEY: "sk-should-never-be-used",
    GITHUB_TOKEN: "ghs_x",
    AGENT_LLM_API_KEY: "llm",
  }

  test("no stage but tts sees a Ditto credential", () => {
    const env = stageEnv(runner)
    for (const k of [
      "AGENT_MCP_TOKEN",
      "DITTO_TOKEN",
      "ELEVENLABS_API_KEY",
      "GITHUB_TOKEN",
      "AGENT_LLM_API_KEY",
    ])
      expect(env[k]).toBeUndefined()
    expect(env.PATH).toBe("/usr/bin")
  })

  test("in a runner, tts uses the job token and never a provider key", () => {
    const env = ttsEnv(runner)
    expect(env.DITTO_TOKEN).toBe("ditto_agent_abc")
    expect(env.DITTO_API_BASE).toBe("https://api.heyditto.ai")
    expect(env.ELEVENLABS_API_KEY).toBeUndefined()
    expect(env.AGENT_MCP_TOKEN).toBeUndefined()
    expect(env.GITHUB_TOKEN).toBeUndefined()
  })

  test("the API base is https only", () => {
    const env = ttsEnv({
      ...runner,
      AGENT_MCP_ENDPOINT: "http://evil.example/mcp",
    })
    expect(env.DITTO_API_BASE).toBeUndefined()
  })

  test("outside a runner, tts keeps the caller's environment", () => {
    const local = { ELEVENLABS_API_KEY: "mine", PATH: "/bin" }
    expect(ttsEnv(local)).toEqual({ ...local, OPENBLAS_NUM_THREADS: "1" })
  })

  test("stages run numpy single-threaded unless the caller chose", () => {
    expect(stageEnv({}).OPENBLAS_NUM_THREADS).toBe("1")
    expect(ttsEnv(runner).OPENBLAS_NUM_THREADS).toBe("1")
    expect(stageEnv({ OPENBLAS_NUM_THREADS: "4" }).OPENBLAS_NUM_THREADS).toBe(
      "4"
    )
  })
})

describe("rebuild", () => {
  const ok = (result: Record<string, unknown> = {}): StageResult => ({
    ok: true,
    result,
  })

  test("runs record, tts, chrome, build, qa per video against the repo's simulator", async () => {
    const repo = repoWith(["one", "two"])
    const calls: string[] = []
    const envs: Record<string, Record<string, string | undefined>> = {}
    const res = await rebuild({
      repo,
      work: join(repo, "work"),
      env: { AGENT_MCP_TOKEN: "ditto_agent_t", PATH: "/bin" },
      startSimulator: fakeSim(calls),
      runStage: async (command, args, env) => {
        calls.push(`${command}:${args[0].split("/").pop()}`)
        envs[command] = env
        if (command === "record") {
          expect(args).toContain("--sim-url")
          expect(args).toContain("http://127.0.0.1:4555")
        }
        if (command === "qa") return ok({ pass: true })
        return ok()
      },
      log: () => {},
    })
    expect(res.ok).toBe(true)
    expect(calls).toEqual([
      "sim:start",
      "record:one",
      "tts:one",
      "chrome:one",
      "build:one",
      "qa:one",
      "record:two",
      "tts:two",
      "chrome:two",
      "build:two",
      "qa:two",
      "sim:stop",
    ])
    expect(envs.tts.DITTO_TOKEN).toBe("ditto_agent_t")
    expect(envs.record.DITTO_TOKEN).toBeUndefined()
    expect(envs.record.AGENT_MCP_TOKEN).toBeUndefined()
    expect(envs.build.AGENT_MCP_TOKEN).toBeUndefined()
  })

  test("a dry run records only, with a short action timeout, and reports rotted locators", async () => {
    const repo = repoWith(["moved", "fine"])
    const calls: string[] = []
    const failure = {
      scene: "send_draft",
      action: "moveTo",
      locator:
        "getByRole('button', { name: 'Send invoice', exact: true }).first()",
      message: "scrollIntoViewIfNeeded: Timeout 8000ms exceeded.",
    }
    const res = await rebuild({
      repo,
      dryRun: true,
      work: join(repo, "work"),
      startSimulator: fakeSim(calls),
      runStage: async (command, args, env) => {
        const slug = args[0].split("/").pop()
        calls.push(`${command}:${slug}`)
        expect(env.VIDEO_ENGINE_ACTION_TIMEOUT_MS).toBe("8000")
        if (slug === "moved")
          return {
            ok: false,
            error: {
              code: "locator_failed",
              message: "a scene's target no longer acts",
              exitCode: 1,
              details: { locatorFailures: [failure] },
            },
          }
        return ok({ locatorFailures: [] })
      },
      log: () => {},
    })
    expect(calls).toEqual([
      "sim:start",
      "record:fine",
      "record:moved",
      "sim:stop",
    ])
    expect(res.ok).toBe(false)
    const moved = res.videos.find((v) => v.slug === "moved")!
    expect(moved.failedStage).toBe("record")
    expect(moved.locatorFailures).toEqual([failure])
    expect(res.videos.find((v) => v.slug === "fine")!.ok).toBe(true)
  })

  test("--update-committed copies the cut and captions next to video.json", async () => {
    const repo = repoWith(["clip"])
    const out = mkdtempSync(join(tmpdir(), "rebuild-out-"))
    writeFileSync(join(out, "clip.mp4"), "new-mp4")
    writeFileSync(join(out, "clip.srt"), "1\n")
    const res = await rebuild({
      repo,
      updateCommitted: true,
      simUrl: "http://127.0.0.1:9",
      work: join(repo, "work"),
      runStage: async (command) =>
        command === "build"
          ? ok({ mp4: join(out, "clip.mp4"), srt: join(out, "clip.srt") })
          : command === "qa"
            ? ok({ pass: true })
            : ok(),
      log: () => {},
    })
    expect(res.ok).toBe(true)
    const dir = join(repo, ".ditto/videos/clip")
    expect(readFileSync(join(dir, "clip.mp4"), "utf8")).toBe("new-mp4")
    expect(existsSync(join(dir, "clip.srt"))).toBe(true)
    expect(res.videos[0].updated).toHaveLength(2)
  })

  test("--update-committed diffs the committed cut against the new one first", async () => {
    const repo = repoWith(["clip"])
    const dir = join(repo, ".ditto/videos/clip")
    writeFileSync(join(dir, "clip.mp4"), "old-mp4")
    const out = mkdtempSync(join(tmpdir(), "rebuild-out-"))
    writeFileSync(join(out, "clip.mp4"), "new-mp4")
    const seen: string[] = []
    const res = await rebuild({
      repo,
      updateCommitted: true,
      simUrl: "http://127.0.0.1:9",
      work: join(repo, "work"),
      diff: ({ oldMp4, newMp4, title }) => {
        // The committed file is read before it is replaced.
        seen.push(
          readFileSync(oldMp4, "utf8"),
          readFileSync(newMp4, "utf8"),
          title
        )
        return {
          oldDurationSec: 4,
          newDurationSec: 5,
          scenes: [],
          changed: ["send_draft"],
          markdown: "**clip**: table",
        }
      },
      runStage: async (command) =>
        command === "build"
          ? ok({ mp4: join(out, "clip.mp4") })
          : command === "qa"
            ? ok({ pass: true })
            : ok(),
      log: () => {},
    })
    expect(seen).toEqual(["old-mp4", "new-mp4", "clip"])
    expect(res.videos[0].perceptualDiff?.changed).toEqual(["send_draft"])
    expect(res.markdown).toBe("**clip**: table")
    expect(readFileSync(join(dir, "clip.mp4"), "utf8")).toBe("new-mp4")
  })

  test("a failed diff still gets a line in the PR markdown", async () => {
    const repo = repoWith(["clip"])
    const dir = join(repo, ".ditto/videos/clip")
    writeFileSync(join(dir, "clip.mp4"), "old")
    const out = mkdtempSync(join(tmpdir(), "rebuild-out-"))
    writeFileSync(join(out, "clip.mp4"), "new")
    const res = await rebuild({
      repo,
      updateCommitted: true,
      simUrl: "http://127.0.0.1:9",
      work: join(repo, "work"),
      diff: () => {
        throw new Error("ffprobe could not\nread it")
      },
      runStage: async (command) =>
        command === "build"
          ? ok({ mp4: join(out, "clip.mp4") })
          : command === "qa"
            ? ok({ pass: true })
            : ok(),
      log: () => {},
    })
    expect(res.ok).toBe(true)
    expect(res.markdown).toBe(
      "**clip**: re-cut; no perceptual diff (ffprobe could not read it)"
    )
  })

  test("a cut that fails QA is not committed", async () => {
    const repo = repoWith(["clip"])
    const res = await rebuild({
      repo,
      updateCommitted: true,
      simUrl: "http://127.0.0.1:9",
      work: join(repo, "work"),
      runStage: async (command) =>
        command === "qa" ? ok({ pass: false }) : ok(),
      log: () => {},
    })
    expect(res.ok).toBe(false)
    expect(res.videos[0].failedStage).toBe("qa")
    expect(res.videos[0].updated).toEqual([])
  })

  test("the simulator stops even when a stage throws", async () => {
    const repo = repoWith(["clip"])
    const calls: string[] = []
    await expect(
      rebuild({
        repo,
        startSimulator: fakeSim(calls),
        work: join(repo, "work"),
        runStage: async () => {
          throw new Error("boom")
        },
        log: () => {},
      })
    ).rejects.toThrow("boom")
    expect(calls).toEqual(["sim:start", "sim:stop"])
  })
})

describe("runner/rebuild-videos.sh", () => {
  test("dependency installs run without the job's credentials", () => {
    const sh = readFileSync(
      join(import.meta.dir, "../runner/rebuild-videos.sh"),
      "utf8"
    )
    const install = sh.slice(sh.indexOf('if [ "$install" -eq 1 ]'))
    const unset = install.indexOf("unset ")
    expect(unset).toBeGreaterThan(-1)
    expect(unset).toBeLessThan(install.indexOf("pnpm install"))
    for (const k of [
      "AGENT_MCP_TOKEN",
      "DITTO_TOKEN",
      "GITHUB_TOKEN",
      "GH_TOKEN",
      "ELEVENLABS_API_KEY",
    ])
      expect(install.slice(unset, install.indexOf('cd "$repo"'))).toContain(k)
  })
})

describe("recorder hooks", () => {
  test("actionTimeout reads a bounded VIDEO_ENGINE_ACTION_TIMEOUT_MS", () => {
    expect(actionTimeout({ VIDEO_ENGINE_ACTION_TIMEOUT_MS: "8000" })).toBe(8000)
    expect(actionTimeout({})).toBeUndefined()
    expect(
      actionTimeout({ VIDEO_ENGINE_ACTION_TIMEOUT_MS: "-1" })
    ).toBeUndefined()
    expect(
      actionTimeout({ VIDEO_ENGINE_ACTION_TIMEOUT_MS: "abc" })
    ).toBeUndefined()
  })

  test("readLocatorFailures reads only the recorded scenes' files", () => {
    const work = mkdtempSync(join(tmpdir(), "rebuild-work-"))
    for (const s of ["a", "b"])
      mkdirSync(join(work, "rec", s), { recursive: true })
    writeFileSync(
      join(work, "rec/a/locator-failure.json"),
      JSON.stringify({
        scene: "a",
        action: "click",
        locator: "getByText('x')",
        message: "m",
      })
    )
    writeFileSync(join(work, "rec/b/locator-failure.json"), "not json")
    expect(
      readLocatorFailures(work, ["a", "b"], "locator-failure.json")
    ).toEqual([
      { scene: "a", action: "click", locator: "getByText('x')", message: "m" },
    ])
    expect(readLocatorFailures(work, ["b"], "locator-failure.json")).toEqual([])
  })
})

describe("review fixes", () => {
  test("a scene that recovered and finished does not label the failure", () => {
    const work = mkdtempSync(join(tmpdir(), "rebuild-work-"))
    for (const s of ["a", "b"])
      mkdirSync(join(work, "rec", s), { recursive: true })
    const f = (scene: string) =>
      JSON.stringify({
        scene,
        action: "click",
        locator: `getByText('${scene}')`,
        message: "m",
      })
    writeFileSync(join(work, "rec/a/locator-failure.json"), f("a"))
    writeFileSync(join(work, "rec/a/frames.json"), "{}") // a finished
    writeFileSync(join(work, "rec/b/locator-failure.json"), f("b"))
    expect(
      failedLocators(work, ["a", "b"], "locator-failure.json").map(
        (x) => x.scene
      )
    ).toEqual(["b"])
  })

  test("--action-timeout is capped at the recorder's 600000 ms", () => {
    const r = Bun.spawnSync(
      [
        process.execPath,
        join(import.meta.dir, "cli.ts"),
        "rebuild",
        tmpdir(),
        "--action-timeout",
        "700000",
        "--json",
      ],
      { stdout: "pipe", stderr: "pipe" }
    )
    expect(r.exitCode).toBe(2)
    expect(JSON.parse(r.stdout.toString()).error.message).toContain("600000")
  })

  test("without --work each rebuild gets its own work root; copies leave no temp file", async () => {
    const roots: string[] = []
    for (let i = 0; i < 2; i++) {
      const repo = repoWith(["clip"])
      const out = mkdtempSync(join(tmpdir(), "rebuild-out-"))
      writeFileSync(join(out, "clip.mp4"), "x")
      const res = await rebuild({
        repo,
        updateCommitted: true,
        simUrl: "http://127.0.0.1:9",
        runStage: async (command) =>
          command === "build"
            ? { ok: true, result: { mp4: join(out, "clip.mp4") } }
            : { ok: true, result: { pass: true } },
        log: () => {},
      })
      roots.push(res.videos[0].work)
      const dir = join(repo, ".ditto/videos/clip")
      expect(readdirSync(dir).filter((n) => n.endsWith(".tmp"))).toEqual([])
    }
    expect(roots[0]).not.toBe(roots[1])
  })
})

describe("chromium", () => {
  test("a headless-shell-only install counts", () => {
    const root = mkdtempSync(join(tmpdir(), "pw-browsers-"))
    mkdirSync(join(root, "chromium_headless_shell-1243/chrome-linux"), {
      recursive: true,
    })
    const full = join(root, "chromium-1243/chrome-linux/chrome")
    // An interrupted download (no INSTALLATION_COMPLETE) does not count.
    expect(headlessShellDir(full)).toBeNull()
    writeFileSync(
      join(root, "chromium_headless_shell-1243/INSTALLATION_COMPLETE"),
      ""
    )
    expect(headlessShellDir(full)).toBe(
      join(root, "chromium_headless_shell-1243")
    )
    expect(
      headlessShellDir(join(root, "chromium-999/chrome-linux/chrome"))
    ).toBeNull()
    expect(headlessShellDir("/usr/bin/chromium")).toBeNull()
  })
})

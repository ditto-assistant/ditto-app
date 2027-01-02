/**
 * The chrome stage draws values a remote agent may have written. These tests
 * run the real stage and watch what its page loads and which files it writes.
 */
import { afterAll, describe, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

import { chromiumInstalled } from "./chromium"

const root = realpathSync(mkdtempSync(join(tmpdir(), "video-engine-chrome-")))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const requests: string[] = []
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (r) => {
    requests.push(new URL(r.url).pathname)
    return new Response("")
  },
})
afterAll(() => server.stop(true))
const outside = (name: string) => `http://127.0.0.1:${server.port}/${name}`

let runs = 0
async function render(
  manifest: Record<string, unknown>,
  prepare: (work: string) => void = () => {}
) {
  const dir = join(root, String(runs++))
  const work = join(dir, "work")
  mkdirSync(work, { recursive: true })
  prepare(work)
  const file = join(dir, "video.json")
  writeFileSync(
    file,
    JSON.stringify({ output: "x.mp4", scenes: [], ...manifest })
  )
  requests.length = 0
  const child = Bun.spawn(
    [
      process.execPath,
      resolve(import.meta.dir, "render-chrome.ts"),
      file,
      work,
    ],
    { stdout: "pipe", stderr: "pipe" }
  )
  const stderr = await new Response(child.stderr).text()
  const code = await child.exited
  const out = join(work, "chrome")
  return {
    code,
    stderr,
    dir,
    out,
    files: existsSync(out) ? readdirSync(out).sort() : [],
  }
}

const browserTest = test.skipIf(!(await chromiumInstalled()))

describe("render-chrome", () => {
  browserTest("draws every kind of frame", async () => {
    const r = await render({
      chrome: {
        web: {
          tabs: [
            { icon: "ditto", title: "Ditto" },
            { icon: "discord", title: "Discord" },
            {
              icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E",
              title: "Other",
            },
          ],
          active: 1,
          url: "app.example.com/path",
          profile: { name: "Maya", color: "#e8710a" },
        },
        editor: { app: "ops" },
      },
      scenes: [{ name: "s1", lowerThird: { text: "Coming soon" } }],
    })
    expect(r.stderr).toBe("")
    expect(r.code).toBe(0)
    expect(r.files).toEqual([
      "bg.png",
      "chrome-editor.png",
      "chrome-web.png",
      "lower-third-s1.png",
      "mask_full.png",
    ])
    for (const f of r.files)
      expect(readFileSync(join(r.out, f)).subarray(1, 4).toString()).toBe("PNG")
  })

  browserTest(
    "text is drawn in the font that ships with the package",
    async () => {
      const { chromium } = await import("playwright")
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage()
        await page.goto(
          pathToFileURL(resolve(import.meta.dir, "frame.html")).href
        )
        const fonts = await page.evaluate(async () => {
          // @ts-expect-error defined by frame.js
          await renderFrame("chrome", { app: "ops" })
          return [...document.fonts].map(({ family, status }) => [
            family,
            status,
          ])
        })
        expect(fonts).toEqual([
          ["Inter", "loaded"],
          ["Inter", "loaded"],
        ])
      } finally {
        await browser.close()
      }
    }
  )

  browserTest("markup in manifest text loads nothing", async () => {
    const image = (name: string) => `"><img src="${outside(name)}">`
    const r = await render({
      title: image("title"),
      chrome: {
        web: {
          tabs: [
            { icon: `data:image/png,${image("icon")}`, title: image("tab") },
          ],
          active: 0,
          url: `${image("host")}/${image("path")}`,
          profile: { name: image("profile") },
        },
        editor: { app: image("app") },
      },
      scenes: [{ name: "s1", lowerThird: { text: image("lt") } }],
    })
    expect(requests).toEqual([])
    expect(r.code).toBe(0)
  })

  browserTest(
    "the page shows text as text and keeps its own policy",
    async () => {
      const { chromium } = await import("playwright")
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage()
        await page.goto(
          pathToFileURL(resolve(import.meta.dir, "frame.html")).href
        )
        const title = '<iframe src="about:blank"></iframe>"><b id="x">&amp;'
        const shown = await page.evaluate(async (title) => {
          // @ts-expect-error defined by frame.js
          await renderFrame("chrome", {
            tabs: [{ icon: "ditto", title }],
            url: title,
            profile: { name: title },
          })
          return {
            tab: document.querySelector(".tab span")?.textContent,
            address: document.querySelector("#url > span")?.textContent,
            profile: document.getElementById("profile")?.textContent,
            added: document.querySelectorAll("iframe, #x").length,
          }
        }, title)
        expect(shown).toEqual({
          tab: title,
          address: title,
          profile: `<${title}`,
          added: 0,
        })

        requests.length = 0
        const blocked = await page.evaluate(async (url) => {
          const image = new Image()
          image.src = url
          const script = document.createElement("script")
          script.textContent = "globalThis.ranInline = true"
          document.body.append(image, script)
          const fetched = await fetch(url).then(
            () => true,
            () => false
          )
          return { fetched, inline: "ranInline" in globalThis }
        }, outside("policy"))
        expect(blocked).toEqual({ fetched: false, inline: false })
        expect(requests).toEqual([])
      } finally {
        await browser.close()
      }
    }
  )

  test("the page's files name no other host", () => {
    const html = readFileSync(resolve(import.meta.dir, "frame.html"), "utf8")
    expect(html).not.toMatch(/https?:\/\//)
  })

  browserTest("pictures stay inside the work dir", async () => {
    const frame = { app: "ops" }
    const named = await render({ chrome: { "x/../../../escaped": frame } })
    expect(named.code).not.toBe(0)
    expect(readdirSync(named.dir).sort()).toEqual(["video.json", "work"])

    const scene = await render({
      scenes: [{ name: "x/../../../escaped", lowerThird: { text: "Beta" } }],
    })
    expect(scene.code).not.toBe(0)
    expect(readdirSync(scene.dir).sort()).toEqual(["video.json", "work"])

    const elsewhere = join(root, "elsewhere")
    mkdirSync(elsewhere)
    const folder = await render({ chrome: { a: frame } }, (work) =>
      symlinkSync(elsewhere, join(work, "chrome"), "junction")
    )
    expect(folder.code).not.toBe(0)
    expect(readdirSync(elsewhere)).toEqual([])
  })

  browserTest.skipIf(process.platform === "win32")(
    "a link in place of a picture is not followed",
    async () => {
      const target = join(root, "keep.png")
      writeFileSync(target, "keep")
      const r = await render({ chrome: { a: { app: "ops" } } }, (work) => {
        mkdirSync(join(work, "chrome"))
        symlinkSync(target, join(work, "chrome", "chrome-a.png"))
      })
      expect(r.code).not.toBe(0)
      expect(readFileSync(target, "utf8")).toBe("keep")
    }
  )
})

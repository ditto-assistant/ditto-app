import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import {
  isTranslationFile,
  translationProblem,
} from "./generated-translations.mjs"

const config = { sourceLocale: "en", targetLocales: ["es"] }
const files = [{ filename: "src/locales/es.json", status: "modified" }]
function fixture() {
  return {
    "src/locales/en.json": { Hello: "Hello" },
    "src/locales/es.json": { Hello: "Hola" },
    "src/locales/.solid-translate.lock": {
      version: 1,
      sourceLocale: "en",
      keys: {
        Hello: {
          source: "Hello",
          hash: createHash("sha256").update("Hello").digest("hex").slice(0, 16),
        },
      },
    },
  }
}
test("scope admits exactly configured catalog data and the lock", () => {
  assert.equal(translationProblem(files, fixture(), config), null)
  for (const file of [
    "src/locales/evil.ts",
    "src/locales/x.json",
    "src/locales/en.json/evil",
    "src/locales/../en.json",
  ])
    assert.equal(isTranslationFile(file, config), false)
})
test("partial, blank, removed, forged-lock and executable-shaped data cannot auto-merge", () => {
  for (const change of [
    (s) => {
      s["src/locales/es.json"] = {}
    },
    (s) => {
      s["src/locales/es.json"].Hello = ""
    },
    (s) => {
      s["src/locales/es.json"].Hello = {}
    },
    (s) => {
      s["src/locales/es.json"].extra = "unexpected"
    },
    (s) => {
      s["src/locales/.solid-translate.lock"].keys.Hello.hash = "forged"
    },
    (s) => {
      s["src/locales/.solid-translate.lock"].keys.Hello.script = "unexpected"
    },
  ]) {
    const contents = fixture()
    change(contents)
    assert.equal(typeof translationProblem(files, contents, config), "string")
  }
  assert.match(
    translationProblem([{ ...files[0], status: "removed" }], fixture(), config),
    /status/
  )
})

test("locale-directory migrations fail closed until publisher and merge scopes are updated", () => {
  const moved = { ...config, localesDir: "translations" }
  assert.throws(
    () => isTranslationFile("translations/es.json", moved),
    /update the publisher and merge scope/
  )
  assert.throws(
    () =>
      translationProblem(
        [{ filename: "translations/es.json", status: "modified" }],
        {},
        moved
      ),
    /update the publisher and merge scope/
  )
})

test("changed entries reject script contamination and placeholder mismatches while ignoring unchanged legacy entries", () => {
  const zhConfig = { sourceLocale: "en", targetLocales: ["zh-CN"] }
  const zhFiles = [{ filename: "src/locales/zh-CN.json", status: "modified" }]
  const make = (zhValue) => ({
    "src/locales/en.json": { Note: "Routing request for {model}" },
    "src/locales/zh-CN.json": { Note: zhValue },
    "src/locales/.solid-translate.lock": {
      version: 1,
      sourceLocale: "en",
      keys: {
        Note: {
          source: "Routing request for {model}",
          hash: createHash("sha256")
            .update("Routing request for {model}")
            .digest("hex")
            .slice(0, 16),
        },
      },
    },
  })
  const base = { "src/locales/zh-CN.json": {} }
  assert.match(
    translationProblem(
      zhFiles,
      make("路由 {model} 时учиты功能"),
      zhConfig,
      base
    ) ?? "",
    /Cyrillic/
  )
  assert.match(
    translationProblem(zhFiles, make("路由请求时考虑功能"), zhConfig, base) ??
      "",
    /missing placeholder \{model\}/
  )
  assert.equal(
    translationProblem(
      zhFiles,
      make("路由 {model} 时考虑到功能"),
      zhConfig,
      base
    ),
    null
  )
  // Unchanged legacy entry is not blamed on an unrelated PR
  assert.equal(
    translationProblem(zhFiles, make("路由 {model} 时учиты功能"), zhConfig, {
      "src/locales/zh-CN.json": { Note: "路由 {model} 时учиты功能" },
    }),
    null
  )
})

test("recovery scope tolerates catalog drift but never malformed or forged data", () => {
  const relaxed = { requireComplete: false }
  const drifted = [
    // A branch update merged main's new source string: the lock and the
    // target catalogs have not caught up yet.
    (s) => {
      s["src/locales/en.json"].Bye = "Bye"
    },
    // Main retired a string the generated branch still translates.
    (s) => {
      delete s["src/locales/en.json"].Hello
      s["src/locales/en.json"].Bye = "Bye"
    },
    // Main reworded a source string; the lock entry is stale but intact.
    (s) => {
      s["src/locales/en.json"].Hello = "Hello there"
    },
    (s) => {
      s["src/locales/es.json"] = {}
    },
    // A target locale main added that the generated branch predates.
    (s) => {
      s["src/locales/fr.json"] = null
    },
    // Every lock entry retired: an empty map is still well formed.
    (s) => {
      s["src/locales/.solid-translate.lock"].keys = {}
    },
  ]
  const withFr = { ...config, targetLocales: ["es", "fr"] }
  for (const change of drifted) {
    const contents = fixture()
    contents["src/locales/fr.json"] = { Hello: "Bonjour" }
    change(contents)
    assert.equal(
      translationProblem(files, contents, withFr, null, relaxed),
      null
    )
    // Merging still needs complete, current catalogs.
    assert.equal(typeof translationProblem(files, contents, withFr), "string")
  }
  for (const change of [
    (s) => {
      s["src/locales/.solid-translate.lock"].keys.Hello.hash = "forged"
    },
    (s) => {
      s["src/locales/.solid-translate.lock"].keys.Hello.script = "unexpected"
    },
    (s) => {
      s["src/locales/.solid-translate.lock"].keys.Hello.context = 1
    },
    (s) => {
      s["src/locales/.solid-translate.lock"].keys.Bye = "Bye"
    },
    (s) => {
      s["src/locales/.solid-translate.lock"].version = 2
    },
    // `Object.entries` of a primitive is empty, so these would pass the
    // per-entry checks without ever being a lock map.
    ...[true, 1, "keys"].map((keys) => (s) => {
      s["src/locales/.solid-translate.lock"].keys = keys
    }),
    (s) => {
      s["src/locales/es.json"].Hello = ""
    },
    (s) => {
      s["src/locales/es.json"] = ["Hola"]
    },
    (s) => {
      s["src/locales/en.json"] = {}
    },
  ]) {
    const contents = fixture()
    change(contents)
    assert.equal(
      typeof translationProblem(files, contents, config, null, relaxed),
      "string"
    )
  }
})

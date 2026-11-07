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

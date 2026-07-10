// @ts-expect-error -- oxlint does not export RuleTester through package exports.
import { RuleTester } from "../../node_modules/oxlint/dist/plugins-dev.js"
import { describe, it } from "vitest"
// @ts-expect-error -- local oxlint JS plugin has no TypeScript declarations.
import plugin from "./ditto-app-plugin.mjs"

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({
  languageOptions: {
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
})

tester.run("no-direct-window-open", plugin.rules["no-direct-window-open"], {
  valid: [
    'openSafeExternalURL(url, "_blank", "noopener,noreferrer")',
    'otherWindow.open(url, "_blank")',
  ],
  invalid: [
    {
      code: 'window.open(url, "_blank", "noopener,noreferrer")',
      filename: "/repo/src/example.tsx",
      errors: [{ messageId: "useHelper" }],
    },
  ],
})

tester.run(
  "no-unsafe-iframe-sandbox",
  plugin.rules["no-unsafe-iframe-sandbox"],
  {
    valid: [
      '<iframe sandbox="allow-scripts allow-forms" />',
      '<iframe sandbox="allow-same-origin allow-forms" />',
      '<div sandbox="allow-scripts allow-same-origin" />',
      "<iframe sandbox={sandboxTokens()} />",
    ],
    invalid: [
      {
        code: '<iframe sandbox="allow-scripts allow-same-origin allow-forms" />',
        errors: [{ messageId: "unsafeSandbox" }],
      },
      {
        code: '<iframe sandbox={"allow-forms allow-same-origin allow-scripts"} />',
        errors: [{ messageId: "unsafeSandbox" }],
      },
    ],
  }
)

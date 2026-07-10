function sourcePath(context) {
  return (
    context.filename ??
    context.sourceCode?.filename ??
    context.sourceCode?.path ??
    ""
  ).replaceAll("\\", "/")
}

function shouldLintDirectWindowOpen(context) {
  const path = sourcePath(context)
  if (!path) return true
  if (path.endsWith("src/lib/safeOpenURL.ts")) return false
  return path.startsWith("src/") || path.includes("/src/")
}

function isWindowOpenCall(context, node) {
  if (node?.type !== "CallExpression") return false
  return context.sourceCode.getText(node.callee) === "window.open"
}

function isIFrameOpeningElement(context, node) {
  const text = context.sourceCode.getText(node)
  return /^<iframe\b/.test(text)
}

function staticSandboxValue(context, node) {
  const text = context.sourceCode.getText(node)
  const match = text.match(
    /\bsandbox\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)\s*\})/s
  )
  return match?.slice(1).find((value) => value !== undefined) ?? ""
}

function hasSandboxToken(value, token) {
  return value.split(/\s+/).includes(token)
}

export const rules = {
  "no-direct-window-open": {
    meta: {
      type: "problem",
      docs: {
        description:
          "Require URL scheme validation before opening a new window.",
      },
      messages: {
        useHelper:
          'Use openSafeExternalURL from "@/lib/safeOpenURL" instead of calling window.open directly.',
      },
    },
    create(context) {
      if (!shouldLintDirectWindowOpen(context)) return {}
      return {
        CallExpression(node) {
          if (!isWindowOpenCall(context, node)) return
          context.report({ node, messageId: "useHelper" })
        },
      }
    },
  },

  "no-unsafe-iframe-sandbox": {
    meta: {
      type: "problem",
      docs: {
        description:
          "Disallow iframe sandboxes that combine allow-scripts with allow-same-origin.",
      },
      messages: {
        unsafeSandbox:
          "Do not combine allow-scripts and allow-same-origin in an iframe sandbox; together they defeat the sandbox for same-origin content.",
      },
    },
    create(context) {
      return {
        JSXOpeningElement(node) {
          if (!isIFrameOpeningElement(context, node)) return
          const sandbox = staticSandboxValue(context, node)
          if (!sandbox) return
          if (
            !hasSandboxToken(sandbox, "allow-scripts") ||
            !hasSandboxToken(sandbox, "allow-same-origin")
          ) {
            return
          }
          context.report({ node, messageId: "unsafeSandbox" })
        },
      }
    },
  },
}

export default {
  meta: { name: "ditto-app" },
  rules,
}

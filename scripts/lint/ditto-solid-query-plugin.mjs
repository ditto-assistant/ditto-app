const QUERY_HOOK_NAMES = new Set([
  "createInfiniteQuery",
  "createQuery",
  "useDittoQuery",
  "useInfiniteQuery",
  "useQuery",
])

const SOLID_DERIVED_CALLS = new Set(["createMemo", "createSelector"])
const IGNORED_ACCESSOR_PREFIX =
  /^(act|add|close|delete|focus|handle|on|open|parse|persist|reconcile|remove|save|start|stop|submit|toggle)/
const QUERY_DATA_READ =
  /\b(?:[A-Za-z_$][\w$]*(?:Query|Queries|Status|Detail)|artifacts|apps|companies|detail|graphs|invites|keys|query|queries|repos|status|threads|tools)\.data\b/

function nodeName(node) {
  if (!node) return ""
  if (
    node.type === "BindingIdentifier" ||
    node.type === "Identifier" ||
    node.type === "IdentifierReference"
  ) {
    return node.name
  }
  if (node.type === "StaticMemberExpression") return node.property?.name ?? ""
  return ""
}

function calleeName(node) {
  if (!node) return ""
  if (node.type === "Identifier" || node.type === "IdentifierReference") {
    return node.name
  }
  if (node.type === "StaticMemberExpression") return node.property?.name ?? ""
  return ""
}

function isQueryHookCall(node) {
  if (!node || node.type !== "CallExpression") return false
  const name = calleeName(node.callee)
  return QUERY_HOOK_NAMES.has(name)
}

function isObjectPattern(node) {
  return (
    node?.type === "ObjectPattern" || node?.type === "ObjectAssignmentTarget"
  )
}

function functionParent(context, node) {
  const ancestors = context.sourceCode.getAncestors(node)
  return ancestors[ancestors.length - 1]
}

function isSolidDerivedFunction(context, node) {
  const parent = functionParent(context, node)
  if (!parent) return false

  if (
    parent.type === "CallExpression" &&
    parent.arguments?.[0] === node &&
    SOLID_DERIVED_CALLS.has(calleeName(parent.callee))
  ) {
    return true
  }

  if (parent.type !== "VariableDeclarator" || parent.init !== node) {
    return false
  }

  const name = nodeName(parent.id)
  if (!name) return false
  if (node.async) return false
  if (/^[A-Z]/.test(name)) return false
  if (IGNORED_ACCESSOR_PREFIX.test(name)) return false
  const lineCount = context.sourceCode.getText(node).split(/\r?\n/).length
  if (lineCount > 12) return false
  return true
}

function hasQueryDataRead(text) {
  return QUERY_DATA_READ.test(text)
}

function hasPendingGuard(text) {
  return /\b[A-Za-z_$][\w$]*\.isPending\b/.test(text)
}

function hasSuccessGuard(text) {
  return (
    /\b[A-Za-z_$][\w$]*\.isSuccess\b/.test(text) ||
    /\b[A-Za-z_$][\w$]*\.status\s*={2,3}\s*["']success["']/.test(text) ||
    /["']success["']\s*={2,3}\s*\b[A-Za-z_$][\w$]*\.status\b/.test(text)
  )
}

const requireGuardedQueryDataRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require pending or success guards before query.data reads in Solid render-tracked derived accessors.",
    },
    messages: {
      missingGuard:
        'Guard query.data in derived Solid accessors with isPending or isSuccess/status === "success". isLoading alone is not enough; local Suspense ownership belongs in component JSX, not hidden accessors.',
    },
  },
  create(context) {
    function checkFunction(node) {
      if (!isSolidDerivedFunction(context, node)) return
      const text = context.sourceCode.getText(node)
      if (!hasQueryDataRead(text)) return
      if (hasPendingGuard(text) || hasSuccessGuard(text)) return
      context.report({ node, messageId: "missingGuard" })
    }

    return {
      ArrowFunctionExpression: checkFunction,
      FunctionExpression: checkFunction,
    }
  },
}

export const rules = {
  "no-query-result-destructure": {
    meta: {
      type: "problem",
      docs: {
        description:
          "Disallow destructuring Solid Query results; query proxies must be read directly.",
      },
      messages: {
        noDestructure:
          "Do not destructure Solid Query results. Keep the query proxy intact and read properties directly.",
      },
    },
    create(context) {
      return {
        VariableDeclarator(node) {
          if (!isObjectPattern(node.id) || !isQueryHookCall(node.init)) return
          context.report({ node: node.id, messageId: "noDestructure" })
        },
      }
    },
  },

  "require-guarded-query-data": requireGuardedQueryDataRule,

  // Backwards-compatible alias for older local configs while the stack rolls out.
  "require-pending-guarded-query-data": requireGuardedQueryDataRule,
}

export default {
  meta: { name: "ditto-solid-query" },
  rules,
}

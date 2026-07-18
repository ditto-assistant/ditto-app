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

const FUNCTION_TYPES = new Set([
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
])

const HOOK_RESULT_CALLEE = /^(?:use|create)[A-Z]/

function escapeIdentifierForRegex(name) {
  return name.replace(/\$/g, "\\$")
}

function jsxElementName(node) {
  const name = node?.openingElement?.name
  if (!name) return ""
  if (name.type === "JSXIdentifier") return name.name
  if (name.type === "JSXMemberExpression") return name.property?.name ?? ""
  return ""
}

// Accessor invocations are zero-arg calls (appId(), user()?.uid, or nested as
// encodeURIComponent(companyId())). Calls that only pass static values, like
// encodeURIComponent(staticParam), are not a reactivity hazard.
function containsAccessorCall(node) {
  const stack = [node]
  const seen = new Set()
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current || typeof current !== "object" || seen.has(current)) continue
    seen.add(current)
    if (Array.isArray(current)) {
      for (const child of current) stack.push(child)
      continue
    }
    if (typeof current.type !== "string") continue
    if (
      current.type === "CallExpression" &&
      (current.arguments?.length ?? 0) === 0
    ) {
      return true
    }
    // A call inside a nested function is not baked at hook creation time.
    if (FUNCTION_TYPES.has(current.type)) continue
    for (const key of Object.keys(current)) {
      if (key === "parent") continue
      const value = current[key]
      if (value && typeof value === "object") stack.push(value)
    }
  }
  return false
}

function hasPendingGuardFor(text, name) {
  const id = escapeIdentifierForRegex(name)
  return new RegExp(`\\b${id}\\.isPending\\b`).test(text)
}

function hasSuccessGuardFor(text, name) {
  const id = escapeIdentifierForRegex(name)
  return (
    new RegExp(`\\b${id}\\.isSuccess\\b`).test(text) ||
    new RegExp(`\\b${id}\\.status\\s*={2,3}\\s*["']success["']`).test(text) ||
    new RegExp(`["']success["']\\s*={2,3}\\s*${id}\\.status\\b`).test(text)
  )
}

function hasIsLoadingReadFor(text, name) {
  const id = escapeIdentifierForRegex(name)
  return new RegExp(`\\b${id}\\.isLoading\\b`).test(text)
}

const requireGuardedJsxQueryDataRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require isPending/isSuccess guards in the same component for query.data reads inside JSX expressions.",
    },
    messages: {
      missingJsxGuard:
        'JSX reads "{{name}}.data" with no {{name}}.isPending / {{name}}.isSuccess / {{name}}.status === "success" guard in this component. A cold query suspends the nearest <Suspense> (usually the app-wide AppSkeleton) and remounts the shell. Guard the read or isolate it under an inner <Suspense>.',
      isLoadingIsNotAGuard:
        '{{name}}.isLoading is not a data-availability guard for "{{name}}.data": persist-rehydrated queries are pending+idle, so isLoading stays false while .data is still undefined and the read suspends (root cause of the #1845 app-wide remount cascade). Guard with {{name}}.isPending or {{name}}.isSuccess instead.',
    },
  },
  create(context) {
    // Query-result variables declared in this file: `const x = useSomething(...)`.
    // `safe: true` means the query has placeholderData/initialData, so .data is
    // defined from the first render and never suspends.
    const queryVars = new Map()
    const reportedByScope = new Map()

    return {
      VariableDeclarator(node) {
        const name = nodeName(node.id)
        if (!name) return
        const init = node.init
        if (!init || init.type !== "CallExpression") return
        if (!HOOK_RESULT_CALLEE.test(calleeName(init.callee))) return
        const initText = context.sourceCode.getText(init)
        queryVars.set(name, {
          safe: /\b(?:placeholderData|initialData)\b/.test(initText),
        })
      },

      MemberExpression(node) {
        if (nodeName(node.property) !== "data") return
        const object = node.object
        if (
          object?.type !== "Identifier" &&
          object?.type !== "IdentifierReference"
        ) {
          return
        }
        const name = object.name
        const known = queryVars.get(name)
        if (!known || known.safe) return

        const ancestors = context.sourceCode.getAncestors(node)

        // Only reads inside JSX expression context (attribute expressions,
        // children, spread attributes) are in render tracking here.
        let containerIdx = -1
        for (let i = ancestors.length - 1; i >= 0; i--) {
          const type = ancestors[i].type
          if (
            type === "JSXExpressionContainer" ||
            type === "JSXSpreadAttribute"
          ) {
            containerIdx = i
            break
          }
        }
        if (containerIdx === -1) return

        // An intentional inner <Suspense> isolates the region; the read cannot
        // reach the app-wide boundary.
        for (let i = 0; i <= containerIdx; i++) {
          if (
            ancestors[i].type === "JSXElement" &&
            jsxElementName(ancestors[i]) === "Suspense"
          ) {
            return
          }
        }

        // Event handlers and ref callbacks never run during render tracking.
        const containerParent = ancestors[containerIdx - 1]
        if (containerParent?.type === "JSXAttribute") {
          const attrName = containerParent.name?.name ?? ""
          if (/^on[A-Z]/.test(attrName) || attrName === "ref") {
            for (let i = containerIdx + 1; i < ancestors.length; i++) {
              if (FUNCTION_TYPES.has(ancestors[i].type)) return
            }
          }
        }

        // Guard must appear somewhere in the same enclosing component function.
        let scope = null
        for (let i = 0; i < ancestors.length; i++) {
          if (FUNCTION_TYPES.has(ancestors[i].type)) {
            scope = ancestors[i]
            break
          }
        }
        if (!scope) return

        const scopeText = context.sourceCode.getText(scope)
        if (
          hasPendingGuardFor(scopeText, name) ||
          hasSuccessGuardFor(scopeText, name)
        ) {
          return
        }

        let reportedNames = reportedByScope.get(scope)
        if (!reportedNames) {
          reportedNames = new Set()
          reportedByScope.set(scope, reportedNames)
        }
        if (reportedNames.has(name)) return
        reportedNames.add(name)

        context.report({
          node,
          messageId: hasIsLoadingReadFor(scopeText, name)
            ? "isLoadingIsNotAGuard"
            : "missingJsxGuard",
          data: { name },
        })
      },
    }
  },
}

const noStaticAccessorQueryKeyRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow accessor calls baked into static queryKey arrays or url strings at hook creation time.",
    },
    messages: {
      staticQueryKey:
        "queryKey evaluates accessor calls once at hook creation, so the key never tracks the accessor. Use the function form (queryKey: () => [...]) so the key tracks the accessor.",
      staticUrl:
        "url evaluates accessor calls once at hook creation, so the URL never tracks the accessor. Use the function form (url: () => ...) so the URL tracks the accessor.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!QUERY_HOOK_NAMES.has(calleeName(node.callee))) return
        const options = node.arguments?.[0]
        // Function-form options (useQuery(() => ({...}))) re-run reactively;
        // only a direct object literal bakes values at creation time.
        if (options?.type !== "ObjectExpression") return

        // Module-top-level hook calls (rare constants) are exempt.
        const ancestors = context.sourceCode.getAncestors(node)
        if (!ancestors.some((ancestor) => FUNCTION_TYPES.has(ancestor.type))) {
          return
        }

        for (const property of options.properties ?? []) {
          if (property.type !== "Property") continue
          const key = property.key?.name ?? property.key?.value
          const value = property.value
          if (!value) continue

          if (
            key === "queryKey" &&
            value.type === "ArrayExpression" &&
            containsAccessorCall(value)
          ) {
            context.report({ node: value, messageId: "staticQueryKey" })
          }

          if (
            key === "url" &&
            !FUNCTION_TYPES.has(value.type) &&
            containsAccessorCall(value)
          ) {
            context.report({ node: value, messageId: "staticUrl" })
          }
        }
      },
    }
  },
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

  "require-guarded-jsx-query-data": requireGuardedJsxQueryDataRule,

  "no-static-accessor-query-key": noStaticAccessorQueryKeyRule,

  // Backwards-compatible alias for older local configs while the stack rolls out.
  "require-pending-guarded-query-data": requireGuardedQueryDataRule,
}

export default {
  meta: { name: "ditto-solid-query" },
  rules,
}

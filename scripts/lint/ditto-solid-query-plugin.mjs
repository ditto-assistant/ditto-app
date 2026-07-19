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

function hasIsLoadingReadFor(text, name) {
  const id = escapeIdentifierForRegex(name)
  return new RegExp(`\\b${id}\\.isLoading\\b`).test(text)
}

// --- Guard-domination analysis -------------------------------------------
// A `.data` read is only considered guarded when a guard on the SAME query
// identifier dominates the read: the read sits in the branch of a
// conditional/logical/<Show>/<Match> that can only execute once the guard
// has established that .data is defined. A guard that merely appears
// elsewhere in the component (e.g. `const label = q.isPending ? "…" : "…"`)
// does not protect the read and must not silence the rule.

function unwrapExpression(node) {
  while (
    node &&
    (node.type === "ChainExpression" ||
      node.type === "ParenthesizedExpression" ||
      node.type === "TSNonNullExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression")
  ) {
    node = node.expression
  }
  return node
}

function isQueryProp(node, name, prop) {
  node = unwrapExpression(node)
  if (!node || node.type !== "MemberExpression" || node.computed) return false
  const object = unwrapExpression(node.object)
  return nodeName(object) === name && nodeName(node.property) === prop
}

const SETTLED_STATUS_VALUES = new Set(["success", "error"])

function isSettledStatusCheck(node, name) {
  node = unwrapExpression(node)
  if (!node || node.type !== "BinaryExpression") return false
  if (node.operator !== "===" && node.operator !== "==") return false
  const isSettledLiteral = (candidate) => {
    const value = unwrapExpression(candidate)
    return value?.type === "Literal" && SETTLED_STATUS_VALUES.has(value.value)
  }
  return (
    (isQueryProp(node.left, name, "status") && isSettledLiteral(node.right)) ||
    (isQueryProp(node.right, name, "status") && isSettledLiteral(node.left))
  )
}

// True when `test` being truthy guarantees the `${name}.data` read cannot
// suspend. isSuccess / status === "success" mean data is defined; isError /
// status === "error" mean the query is SETTLED (not pending), so reading
// .data cannot suspend either — that is the repo's blessed error-state shape
// `<Match when={q.isError && !q.data}>` (gate the error branch on
// nothing-to-show).
function guardsTruthyBranch(test, name) {
  test = unwrapExpression(test)
  if (!test) return false
  if (isQueryProp(test, name, "isSuccess")) return true
  if (isQueryProp(test, name, "isError")) return true
  if (isSettledStatusCheck(test, name)) return true
  if (test.type === "UnaryExpression" && test.operator === "!") {
    return guardsFalsyBranch(test.argument, name)
  }
  if (test.type === "LogicalExpression") {
    if (test.operator === "&&") {
      return (
        guardsTruthyBranch(test.left, name) ||
        guardsTruthyBranch(test.right, name)
      )
    }
    if (test.operator === "||") {
      return (
        guardsTruthyBranch(test.left, name) &&
        guardsTruthyBranch(test.right, name)
      )
    }
  }
  return false
}

// True when `test` being falsy guarantees `${name}.data` is safe to read
// (the repo's canonical `q.isPending ? fallback : q.data` shape).
// `isLoading` is deliberately NOT a guard: persist-rehydrated queries are
// pending+idle, so isLoading stays false while .data is still undefined.
function guardsFalsyBranch(test, name) {
  test = unwrapExpression(test)
  if (!test) return false
  if (isQueryProp(test, name, "isPending")) return true
  if (test.type === "UnaryExpression" && test.operator === "!") {
    return guardsTruthyBranch(test.argument, name)
  }
  if (test.type === "LogicalExpression") {
    if (test.operator === "||") {
      return (
        guardsFalsyBranch(test.left, name) ||
        guardsFalsyBranch(test.right, name)
      )
    }
    if (test.operator === "&&") {
      return (
        guardsFalsyBranch(test.left, name) &&
        guardsFalsyBranch(test.right, name)
      )
    }
  }
  return false
}

function jsxAttributeExpression(element, attrName) {
  for (const attribute of element?.openingElement?.attributes ?? []) {
    if (attribute.type !== "JSXAttribute") continue
    if (attribute.name?.name !== attrName) continue
    if (attribute.value?.type === "JSXExpressionContainer") {
      return attribute.value.expression
    }
    return null
  }
  return null
}

function statementAlwaysExits(statement) {
  if (!statement) return false
  if (
    statement.type === "ReturnStatement" ||
    statement.type === "ThrowStatement"
  ) {
    return true
  }
  if (statement.type === "BlockStatement") {
    const body = statement.body ?? []
    return body.length > 0 && statementAlwaysExits(body[body.length - 1])
  }
  return false
}

/**
 * Walk from the read outward and return true only if a guard on `name`
 * dominates the read:
 *  - ternary / if: read in the consequent of a truthy-guarding test, or the
 *    alternate of a falsy-guarding test (`q.isPending ? fallback : q.data`);
 *  - `guard && <read>` / `guard || <read>` logical branches;
 *  - <Show>/<Match> children whose `when` guards truthy (fallback attribute
 *    is symmetric: guarded when `when` guards falsy);
 *  - a <Match> preceded by a sibling `<Match when={q.isPending}>` in the
 *    same <Switch> (earlier match captures the pending state);
 *  - for component-body statement reads only: a preceding
 *    `if (q.isPending) return …` early exit at the same or an enclosing
 *    block level. Early returns are NOT credited for JSX-contained reads:
 *    Solid component bodies run once, but JSX expressions re-run reactively,
 *    so a mount-time early return cannot protect a later re-pending read.
 *
 * `stopAtIdx` (optional) bounds the walk at the enclosing component function
 * for component-body reads. `allowEarlyReturn` enables the block-level scan.
 */
function isDominatedByGuard(node, ancestors, name, options = {}) {
  const { allowEarlyReturn = false, stopAtIdx = -1 } = options
  let child = node
  for (let i = ancestors.length - 1; i >= 0; i--) {
    if (stopAtIdx !== -1 && i < stopAtIdx) break
    const ancestor = ancestors[i]
    const type = ancestor.type

    if (type === "ConditionalExpression" || type === "IfStatement") {
      if (
        child === ancestor.consequent &&
        guardsTruthyBranch(ancestor.test, name)
      ) {
        return true
      }
      if (
        child === ancestor.alternate &&
        guardsFalsyBranch(ancestor.test, name)
      ) {
        return true
      }
    } else if (type === "LogicalExpression") {
      if (child === ancestor.right) {
        if (
          ancestor.operator === "&&" &&
          guardsTruthyBranch(ancestor.left, name)
        ) {
          return true
        }
        if (
          ancestor.operator === "||" &&
          guardsFalsyBranch(ancestor.left, name)
        ) {
          return true
        }
      }
    } else if (type === "JSXElement") {
      const elementName = jsxElementName(ancestor)
      if (elementName === "Show" || elementName === "Match") {
        const when = jsxAttributeExpression(ancestor, "when")
        const inAttributes = child === ancestor.openingElement
        if (when) {
          if (inAttributes) {
            // Read lives in one of this element's own attributes; only the
            // fallback attribute is the falsy branch. `when` itself and any
            // other attribute evaluate regardless of the guard.
            const attribute = ancestors[i + 2]
            const attributeName =
              attribute?.type === "JSXAttribute"
                ? (attribute.name?.name ?? "")
                : ""
            if (attributeName === "fallback" && guardsFalsyBranch(when, name)) {
              return true
            }
          } else if (guardsTruthyBranch(when, name)) {
            return true
          }
        }
        if (elementName === "Match" && !inAttributes) {
          // <Switch> evaluates <Match> in order: an earlier
          // <Match when={q.isPending}> captures the pending state, so later
          // match bodies only render once the guard has passed.
          const parent = ancestors[i - 1]
          if (parent?.type === "JSXElement") {
            const parentName = jsxElementName(parent)
            if (parentName === "Switch") {
              for (const sibling of parent.children ?? []) {
                if (sibling === ancestor) break
                if (
                  sibling.type === "JSXElement" &&
                  jsxElementName(sibling) === "Match"
                ) {
                  const siblingWhen = jsxAttributeExpression(sibling, "when")
                  if (siblingWhen && guardsFalsyBranch(siblingWhen, name)) {
                    return true
                  }
                }
              }
            }
          }
        }
      }
    } else if (
      allowEarlyReturn &&
      (type === "BlockStatement" || type === "Program")
    ) {
      const statements = ancestor.body ?? []
      const index = statements.indexOf(child)
      for (let s = 0; s < index; s++) {
        const statement = statements[s]
        if (statement.type !== "IfStatement" || statement.alternate) continue
        if (!statementAlwaysExits(statement.consequent)) continue
        if (guardsFalsyBranch(statement.test, name)) return true
      }
    }

    child = ancestor
  }
  return false
}

// --- Component detection ---------------------------------------------------

function containsJsxReturn(node) {
  const body = node.body
  if (!body) return false
  if (body.type !== "BlockStatement") {
    const expression = unwrapExpression(body)
    return (
      expression?.type === "JSXElement" || expression?.type === "JSXFragment"
    )
  }
  const stack = [body]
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
    if (current !== body && FUNCTION_TYPES.has(current.type)) continue
    if (current.type === "ReturnStatement") {
      const argument = unwrapExpression(current.argument)
      if (argument?.type === "JSXElement" || argument?.type === "JSXFragment") {
        return true
      }
    }
    for (const key of Object.keys(current)) {
      if (key === "parent") continue
      const value = current[key]
      if (value && typeof value === "object") stack.push(value)
    }
  }
  return false
}

// A component = a function whose name starts uppercase OR that returns JSX.
// `parent` is the function's direct AST parent (for arrow/function
// expressions assigned to a variable).
function isComponentFunction(node, parent) {
  if (node.async) return false
  let name = ""
  if (node.type === "FunctionDeclaration") {
    name = nodeName(node.id)
  } else if (parent?.type === "VariableDeclarator" && parent.init === node) {
    name = nodeName(parent.id)
  }
  if (/^[A-Z]/.test(name)) return true
  return containsJsxReturn(node)
}

const requireGuardedJsxQueryDataRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require a dominating isPending/isSuccess guard for query.data reads in JSX expressions and component-body render scope.",
    },
    messages: {
      missingJsxGuard:
        'JSX reads "{{name}}.data" without a dominating {{name}}.isPending / {{name}}.isSuccess / {{name}}.status === "success" guard (the read must sit in the guarded branch of a ternary/logical/<Show when>/<Match when>, not merely near a guard). A cold query suspends the nearest <Suspense> (usually the app-wide AppSkeleton) and remounts the shell. Guard the read or isolate it under an inner <Suspense>.',
      missingBodyGuard:
        'Component body reads "{{name}}.data" without a dominating {{name}}.isPending / {{name}}.isSuccess guard. Component bodies are render-tracked, so a cold query suspends the nearest <Suspense> (usually the app-wide AppSkeleton) and remounts the shell. Guard the read ({{name}}.isPending ? fallback : {{name}}.data) or return early on {{name}}.isPending.',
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

        // Innermost enclosing function; module-scope reads are out of scope.
        let innerFnIdx = -1
        for (let i = ancestors.length - 1; i >= 0; i--) {
          if (FUNCTION_TYPES.has(ancestors[i].type)) {
            innerFnIdx = i
            break
          }
        }
        if (innerFnIdx === -1) return

        // Reads inside JSX expression context (attribute expressions,
        // children, spread attributes) are render-tracked.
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

        let isBodyRead = false
        if (containerIdx !== -1) {
          // An intentional inner <Suspense> isolates the region; the read
          // cannot reach the app-wide boundary.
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
        } else {
          // Component-body read: the component body is render-tracked, so a
          // plain initializer like `const rows = query.data?.rows ?? []`
          // suspends just like a JSX read. Only fires when the innermost
          // enclosing function is itself a component — which exempts reads in
          // event handlers, createEffect/onMount/onCleanup callbacks, derived
          // accessors (covered by require-guarded-query-data), and any other
          // nested non-render function. Async functions never suspend render.
          isBodyRead = true
          const innerFn = ancestors[innerFnIdx]
          if (!isComponentFunction(innerFn, ancestors[innerFnIdx - 1])) return
          // try/catch-wrapped reads are handled (non-render) code.
          for (let i = innerFnIdx + 1; i < ancestors.length; i++) {
            if (ancestors[i].type === "TryStatement") return
          }
        }

        if (
          isDominatedByGuard(node, ancestors, name, {
            allowEarlyReturn: isBodyRead,
            stopAtIdx: isBodyRead ? innerFnIdx : -1,
          })
        ) {
          return
        }

        // Scope for dedupe + isLoading-specific messaging.
        let scope = null
        for (let i = 0; i < ancestors.length; i++) {
          if (FUNCTION_TYPES.has(ancestors[i].type)) {
            scope = ancestors[i]
            break
          }
        }
        if (!scope) return

        let reportedNames = reportedByScope.get(scope)
        if (!reportedNames) {
          reportedNames = new Set()
          reportedByScope.set(scope, reportedNames)
        }
        if (reportedNames.has(name)) return
        reportedNames.add(name)

        const scopeText = context.sourceCode.getText(scope)
        context.report({
          node,
          messageId: hasIsLoadingReadFor(scopeText, name)
            ? "isLoadingIsNotAGuard"
            : isBodyRead
              ? "missingBodyGuard"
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

          // Any non-function expression form is evaluated once at hook
          // creation: arrays, conditionals (`id() ? ["a"] : ["b"]`), template
          // strings, nested calls. Only the function form re-runs reactively.
          if (
            key === "queryKey" &&
            !FUNCTION_TYPES.has(value.type) &&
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

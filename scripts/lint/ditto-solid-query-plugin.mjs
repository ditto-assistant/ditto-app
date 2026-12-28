import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const QUERY_HOOK_NAMES = new Set([
  "createInfiniteQuery",
  "createQuery",
  "useDittoQuery",
  "useInfiniteQuery",
  "useQuery",
])

const SOLID_DERIVED_CALLS = new Set([
  "createMemo",
  "createSelector",
  "createEffect",
  "createRenderEffect",
])
const IGNORED_ACCESSOR_PREFIX =
  /^(act|add|close|delete|focus|handle|loadMore$|on|open|parse|persist|reconcile|remove|save|start|stop|submit|toggle)/
const QUERY_RESULT_NAME =
  /^(?:[A-Za-z_$][\w$]*(?:Query|Queries|Status|Detail)|artifacts|apps|companies|detail|graphs|invites|keys|query|queries|repos|status|threads|tools)$/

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
  return true
}

const FUNCTION_TYPES = new Set([
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
])

const HOOK_RESULT_CALLEE = /^(?:use|create)[A-Z]/

function escapeIdentifierForRegex(name) {
  return name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")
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
function guardsTruthyBranch(test, name, aliases = new Set()) {
  test = unwrapExpression(test)
  if (!test) return false
  if (isQueryProp(test, name, "isSuccess")) return true
  if (isQueryProp(test, name, "isError")) return true
  if (isSettledStatusCheck(test, name)) return true
  if (test.type === "UnaryExpression" && test.operator === "!") {
    return guardsFalsyBranch(test.argument, name, aliases)
  }
  if (test.type === "LogicalExpression") {
    if (test.operator === "&&") {
      return (
        guardsTruthyBranch(test.left, name, aliases) ||
        guardsTruthyBranch(test.right, name, aliases)
      )
    }
    if (test.operator === "||") {
      return (
        guardsTruthyBranch(test.left, name, aliases) &&
        guardsTruthyBranch(test.right, name, aliases)
      )
    }
  }
  return false
}

// True when `test` being falsy guarantees `${name}.data` is safe to read
// (the repo's canonical `q.isPending ? fallback : q.data` shape).
// `isLoading` is deliberately NOT a guard: persist-rehydrated queries are
// pending+idle, so isLoading stays false while .data is still undefined.
function guardsFalsyBranch(test, name, aliases = new Set()) {
  test = unwrapExpression(test)
  if (!test) return false
  if (
    (test.type === "Identifier" || test.type === "IdentifierReference") &&
    aliases.has(test.name)
  ) {
    return true
  }
  if (isQueryProp(test, name, "isPending")) return true
  if (test.type === "UnaryExpression" && test.operator === "!") {
    return guardsTruthyBranch(test.argument, name, aliases)
  }
  if (test.type === "LogicalExpression") {
    if (test.operator === "||") {
      return (
        guardsFalsyBranch(test.left, name, aliases) ||
        guardsFalsyBranch(test.right, name, aliases)
      )
    }
    if (test.operator === "&&") {
      return (
        guardsFalsyBranch(test.left, name, aliases) &&
        guardsFalsyBranch(test.right, name, aliases)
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
  const {
    allowEarlyReturn = false,
    stopAtIdx = -1,
    truthyGuardAliases = new Set(),
  } = options
  let child = node
  for (let i = ancestors.length - 1; i >= 0; i--) {
    if (stopAtIdx !== -1 && i < stopAtIdx) break
    const ancestor = ancestors[i]
    const type = ancestor.type

    if (type === "ConditionalExpression" || type === "IfStatement") {
      if (
        child === ancestor.consequent &&
        guardsTruthyBranch(ancestor.test, name, truthyGuardAliases)
      ) {
        return true
      }
      if (
        child === ancestor.alternate &&
        guardsFalsyBranch(ancestor.test, name, truthyGuardAliases)
      ) {
        return true
      }
    } else if (type === "LogicalExpression") {
      if (child === ancestor.right) {
        if (
          ancestor.operator === "&&" &&
          guardsTruthyBranch(ancestor.left, name, truthyGuardAliases)
        ) {
          return true
        }
        if (
          ancestor.operator === "||" &&
          guardsFalsyBranch(ancestor.left, name, truthyGuardAliases)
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
          } else if (guardsTruthyBranch(when, name, truthyGuardAliases)) {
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
        if (guardsFalsyBranch(statement.test, name, truthyGuardAliases))
          return true
      }
    }

    child = ancestor
  }
  return false
}

function precedingPendingAliases(node, ancestors, names) {
  const aliases = new Set()
  let child = node
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const ancestor = ancestors[i]
    if (ancestor.type === "BlockStatement" || ancestor.type === "Program") {
      const index = (ancestor.body ?? []).indexOf(child)
      for (let s = 0; s < index; s++) {
        const statement = ancestor.body[s]
        if (
          statement.type !== "VariableDeclaration" ||
          statement.kind !== "const"
        ) {
          continue
        }
        for (const declaration of statement.declarations ?? []) {
          if (names.some((name) => guardsFalsyBranch(declaration.init, name))) {
            const alias = nodeName(declaration.id)
            if (alias) aliases.add(alias)
          }
        }
      }
    }
    child = ancestor
  }
  return aliases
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
        'JSX reads "{{name}}.data" without a dominating {{name}}.isPending / {{name}}.isSuccess / {{name}}.status === "success" guard (the read must sit in the guarded branch of a ternary/logical/<Show when>/<Match when>, not merely near a guard). A cold query suspends the nearest <Loading> (usually the app-wide AppSkeleton) and remounts the shell. Guard the read or isolate it under an inner <Loading>.',
      missingBodyGuard:
        'Component body reads "{{name}}.data" without a dominating {{name}}.isPending / {{name}}.isSuccess guard. Component bodies are render-tracked, so a cold query suspends the nearest <Loading> (usually the app-wide AppSkeleton) and remounts the shell. Guard the read ({{name}}.isPending ? fallback : {{name}}.data) or return early on {{name}}.isPending.',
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
          // An intentional inner <Loading> isolates the region; the read
          // cannot reach the app-wide boundary.
          for (let i = 0; i <= containerIdx; i++) {
            if (
              ancestors[i].type === "JSXElement" &&
              jsxElementName(ancestors[i]) === "Loading"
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
          // event handlers, createEffect/onSettled/onCleanup callbacks, derived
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
        'Guard query.data in derived Solid accessors with isPending or isSuccess/status === "success". isLoading alone is not enough; local Loading ownership belongs in component JSX, not hidden accessors.',
    },
  },
  create(context) {
    // Map local aliases to their root query result. Naming is retained as a
    // compatibility fallback for custom query hooks whose names are not in
    // QUERY_HOOK_NAMES; direct hook results are recognized regardless of the
    // variable name.
    const queryRootsByScope = new WeakMap()

    function lexicalScope(node) {
      const ancestors = context.sourceCode.getAncestors(node)
      for (let i = ancestors.length - 1; i >= 0; i--) {
        if (
          FUNCTION_TYPES.has(ancestors[i].type) ||
          ancestors[i].type === "Program"
        ) {
          return ancestors[i]
        }
      }
      return null
    }

    function rootsFor(node) {
      const roots = new Map()
      for (const ancestor of context.sourceCode.getAncestors(node)) {
        const local = queryRootsByScope.get(ancestor)
        if (local) for (const [name, root] of local) roots.set(name, root)
      }
      return roots
    }

    function rootFor(roots, name) {
      let current = name
      const seen = new Set()
      while (roots.has(current) && !seen.has(current)) {
        seen.add(current)
        const next = roots.get(current)
        if (next === current) break
        current = next
      }
      return roots.has(name) ? current : null
    }

    function equivalentNames(roots, name) {
      const root = rootFor(roots, name)
      if (!root) return []
      const names = []
      for (const candidate of roots.keys()) {
        if (rootFor(roots, candidate) === root) names.push(candidate)
      }
      return names
    }

    return {
      VariableDeclarator(node) {
        const name = nodeName(node.id)
        if (!name) return
        const scope = lexicalScope(node)
        if (!scope) return
        let localRoots = queryRootsByScope.get(scope)
        if (!localRoots) {
          localRoots = new Map()
          queryRootsByScope.set(scope, localRoots)
        }
        const visibleRoots = rootsFor(node)
        const init = unwrapExpression(node.init)
        if (isQueryHookCall(init)) {
          localRoots.set(name, name)
          return
        }
        if (
          init?.type === "CallExpression" &&
          HOOK_RESULT_CALLEE.test(calleeName(init.callee)) &&
          QUERY_RESULT_NAME.test(name)
        ) {
          localRoots.set(name, name)
          return
        }
        if (
          (init?.type === "Identifier" ||
            init?.type === "IdentifierReference") &&
          (rootFor(visibleRoots, init.name) ||
            QUERY_RESULT_NAME.test(init.name))
        ) {
          localRoots.set(name, rootFor(visibleRoots, init.name) ?? init.name)
        }
      },

      MemberExpression(node) {
        if (node.computed || nodeName(node.property) !== "data") return
        const object = unwrapExpression(node.object)
        if (
          object?.type !== "Identifier" &&
          object?.type !== "IdentifierReference"
        ) {
          return
        }
        // Preserve coverage for concise expressions and imported/custom query
        // results where the declaration is outside this lint fixture or scope.
        const scope = lexicalScope(node)
        if (!scope) return
        let localRoots = queryRootsByScope.get(scope)
        if (!localRoots) {
          localRoots = new Map()
          queryRootsByScope.set(scope, localRoots)
        }
        const roots = rootsFor(node)
        if (
          !rootFor(roots, object.name) &&
          QUERY_RESULT_NAME.test(object.name)
        ) {
          localRoots.set(object.name, object.name)
          roots.set(object.name, object.name)
        }
        const names = equivalentNames(roots, object.name)
        if (names.length === 0) return

        const ancestors = context.sourceCode.getAncestors(node)
        let derived = null
        for (let i = ancestors.length - 1; i >= 0; i--) {
          if (!FUNCTION_TYPES.has(ancestors[i].type)) continue
          derived = ancestors[i]
          break
        }
        if (!derived || !isSolidDerivedFunction(context, derived)) return
        const pendingAliases = precedingPendingAliases(node, ancestors, names)
        if (
          names.some((name) =>
            isDominatedByGuard(node, ancestors, name, {
              allowEarlyReturn: true,
              truthyGuardAliases: pendingAliases,
            })
          )
        ) {
          return
        }
        context.report({ node, messageId: "missingGuard" })
      },
    }
  },
}

function hasJsxAttribute(element, attrName) {
  const attribute = (element?.openingElement?.attributes ?? []).find(
    (candidate) =>
      candidate.type === "JSXAttribute" && candidate.name?.name === attrName
  )
  if (!attribute) return false
  if (!attribute.value) return true
  if (attribute.value.type !== "JSXExpressionContainer") return true
  const value = unwrapExpression(attribute.value.expression)
  return !(value?.type === "Literal" && value.value === false)
}

function renderFunctionChild(element) {
  for (const child of element.children ?? []) {
    if (child.type !== "JSXExpressionContainer") continue
    const expression = unwrapExpression(child.expression)
    if (FUNCTION_TYPES.has(expression?.type)) return expression
  }
  return null
}

function hasFalseJsxAttribute(element, attrName) {
  const attribute = (element?.openingElement?.attributes ?? []).find(
    (candidate) =>
      candidate.type === "JSXAttribute" && candidate.name?.name === attrName
  )
  if (!attribute?.value || attribute.value.type !== "JSXExpressionContainer") {
    return false
  }
  const value = unwrapExpression(attribute.value.expression)
  return value?.type === "Literal" && value.value === false
}

function collectPatternNames(pattern, names = []) {
  if (!pattern || typeof pattern !== "object") return names
  if (pattern.type === "Identifier" || pattern.type === "BindingIdentifier") {
    names.push(pattern.name)
    return names
  }
  if (pattern.type === "AssignmentPattern") {
    return collectPatternNames(pattern.left, names)
  }
  if (pattern.type === "RestElement") {
    return collectPatternNames(pattern.argument, names)
  }
  if (pattern.type === "ArrayPattern") {
    for (const el of pattern.elements ?? []) collectPatternNames(el, names)
    return names
  }
  if (pattern.type === "ObjectPattern") {
    for (const prop of pattern.properties ?? []) {
      collectPatternNames(
        prop.type === "RestElement" ? prop.argument : prop.value,
        names
      )
    }
  }
  return names
}

function patternBindsName(pattern, name) {
  return collectPatternNames(pattern).includes(name)
}

function isMapCallExpression(node) {
  node = unwrapExpression(node)
  if (!node || node.type !== "CallExpression") return false
  const callee = unwrapExpression(node.callee)
  return (
    callee?.type === "MemberExpression" &&
    !callee.computed &&
    nodeName(callee.property) === "map"
  )
}

function returnsKeyProjection(fnNode) {
  return directReturnExpressions(fnNode).some((expr) =>
    isMapCallExpression(expr)
  )
}

function isKeyListInitializer(node) {
  node = unwrapExpression(node)
  if (!node) return false
  if (isMapCallExpression(node)) return true
  if (FUNCTION_TYPES.has(node.type)) return returnsKeyProjection(node)
  if (node.type === "CallExpression") {
    const name = calleeName(node.callee)
    if (name === "createMemo") {
      const arg = unwrapExpression(node.arguments?.[0])
      if (FUNCTION_TYPES.has(arg?.type)) return returnsKeyProjection(arg)
    }
  }
  return false
}

function matchesForParam(arg, paramName, allowAccessorCall) {
  arg = unwrapExpression(arg)
  if (!arg) return false
  if (
    (arg.type === "Identifier" || arg.type === "IdentifierReference") &&
    arg.name === paramName
  ) {
    return true
  }
  if (
    allowAccessorCall &&
    arg.type === "CallExpression" &&
    (arg.arguments?.length ?? 0) === 0
  ) {
    const callee = unwrapExpression(arg.callee)
    return (
      (callee?.type === "Identifier" ||
        callee?.type === "IdentifierReference") &&
      callee.name === paramName
    )
  }
  return false
}

const noForKeyMapLookupRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow iterating a separate key list in <For> and looking up rows in a reactive Map; use <For each={items()} keyed={...}> so row and value share one lifetime.",
    },
    messages: {
      forKeyMapLookup:
        'Do not iterate a separate key list in <For> and look up rows via "{{mapName}}().get({{param}})". When a row leaves, the Map drops it ahead of row disposal and causes undefined reads or "Stale read from <Show>." (PR #5403). Pass items directly to <For each={items()} keyed={(item) => item.id}> so Solid binds each row and its value to the same lifetime.',
    },
  },
  create(context) {
    const bindingsByScope = new WeakMap()
    const pendingAssignments = []
    const pendingForElements = []

    function getScopeMap(scope) {
      let map = bindingsByScope.get(scope)
      if (!map) {
        map = new Map()
        bindingsByScope.set(scope, map)
      }
      return map
    }

    function declarationScope(ancestors, blockScoped) {
      for (let i = ancestors.length - 1; i >= 0; i--) {
        const ancestor = ancestors[i]
        if (
          ancestor.type === "Program" ||
          FUNCTION_TYPES.has(ancestor.type) ||
          (blockScoped && ancestor.type === "BlockStatement")
        ) {
          return ancestor
        }
      }
      return null
    }

    function resolveBinding(ancestors, name) {
      for (let i = ancestors.length - 1; i >= 0; i--) {
        const local = bindingsByScope.get(ancestors[i])
        if (local?.has(name)) return local.get(name)
      }
      return null
    }

    function recordFunctionParams(fnNode) {
      const local = getScopeMap(fnNode)
      for (const param of fnNode.params ?? []) {
        for (const name of collectPatternNames(param)) {
          local.set(name, { isKeyList: false, reassigned: false })
        }
      }
    }

    function isKeyListEach(eachExpr, ancestors) {
      eachExpr = unwrapExpression(eachExpr)
      if (!eachExpr) return false
      if (isMapCallExpression(eachExpr)) return true
      if (
        eachExpr.type === "CallExpression" &&
        (eachExpr.arguments?.length ?? 0) === 0
      ) {
        const callee = unwrapExpression(eachExpr.callee)
        if (
          callee?.type === "Identifier" ||
          callee?.type === "IdentifierReference"
        ) {
          const binding = resolveBinding(ancestors, callee.name)
          return Boolean(binding?.isKeyList && !binding.reassigned)
        }
      }
      return false
    }

    return {
      FunctionDeclaration(node) {
        const name = nodeName(node.id)
        if (name) {
          const scope = declarationScope(
            context.sourceCode.getAncestors(node),
            true
          )
          if (scope) {
            getScopeMap(scope).set(name, {
              isKeyList: false,
              reassigned: false,
            })
          }
        }
        recordFunctionParams(node)
      },
      FunctionExpression: recordFunctionParams,
      ArrowFunctionExpression: recordFunctionParams,

      VariableDeclarator(node) {
        const ancestors = context.sourceCode.getAncestors(node)
        const decl = ancestors[ancestors.length - 1]
        const blockScoped = decl?.kind !== "var"
        const scope = declarationScope(ancestors, blockScoped)
        if (!scope) return
        const local = getScopeMap(scope)
        const simpleName = nodeName(node.id)
        if (simpleName) {
          local.set(simpleName, {
            isKeyList: isKeyListInitializer(node.init),
            reassigned: false,
          })
          return
        }
        for (const name of collectPatternNames(node.id)) {
          local.set(name, { isKeyList: false, reassigned: false })
        }
      },

      AssignmentExpression(node) {
        const left = unwrapExpression(node.left)
        if (
          left?.type !== "Identifier" &&
          left?.type !== "IdentifierReference"
        ) {
          return
        }
        pendingAssignments.push({
          name: left.name,
          ancestors: context.sourceCode.getAncestors(node),
        })
      },

      JSXElement(node) {
        if (jsxElementName(node) !== "For" || hasJsxAttribute(node, "keyed")) {
          return
        }
        pendingForElements.push({
          node,
          ancestors: context.sourceCode.getAncestors(node),
        })
      },

      "Program:exit"() {
        for (const { name, ancestors } of pendingAssignments) {
          const binding = resolveBinding(ancestors, name)
          if (binding) binding.reassigned = true
        }
        for (const { node, ancestors } of pendingForElements) {
          const child = renderFunctionChild(node)
          const firstParam = child?.params?.[0]
          if (
            !firstParam ||
            (firstParam.type !== "Identifier" &&
              firstParam.type !== "BindingIdentifier")
          ) {
            continue
          }
          const paramName = firstParam.name
          if (!paramName) continue

          const eachExpr = jsxAttributeExpression(node, "each")
          if (!isKeyListEach(eachExpr, ancestors)) continue

          const allowAccessorCall = hasFalseJsxAttribute(node, "keyed")
          const stack = [child.body]
          const seen = new Set()
          while (stack.length > 0) {
            const current = stack.pop()
            if (!current || typeof current !== "object" || seen.has(current)) {
              continue
            }
            seen.add(current)
            if (Array.isArray(current)) {
              for (const item of current) stack.push(item)
              continue
            }
            if (typeof current.type !== "string") continue
            if (
              current !== child &&
              FUNCTION_TYPES.has(current.type) &&
              (current.params ?? []).some((p) => patternBindsName(p, paramName))
            ) {
              continue
            }
            if (
              current.type === "CallExpression" &&
              current.arguments?.length === 1
            ) {
              const callee = unwrapExpression(current.callee)
              if (
                callee?.type === "MemberExpression" &&
                !callee.computed &&
                nodeName(callee.property) === "get"
              ) {
                const mapExpr = unwrapExpression(callee.object)
                if (
                  matchesForParam(
                    current.arguments[0],
                    paramName,
                    allowAccessorCall
                  ) &&
                  mapExpr?.type === "CallExpression" &&
                  (mapExpr.arguments?.length ?? 0) === 0
                ) {
                  const mapName = calleeName(mapExpr.callee) || "map"
                  context.report({
                    node: current,
                    messageId: "forKeyMapLookup",
                    data: { mapName, param: paramName },
                  })
                  break
                }
              }
            }
            for (const key of Object.keys(current)) {
              if (key === "parent") continue
              const value = current[key]
              if (value && typeof value === "object") stack.push(value)
            }
          }
        }
      },
    }
  },
}

const noUnstableKeyedShowRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Reject keyed Show forms that remount UI for incidental reactive changes.",
    },
    messages: {
      zeroArityChild:
        "A keyed <Show> render child must consume the keyed value. With a zero-parameter child Solid does not establish the intended keyed owner scope, so identity changes such as account switches may fail to recreate state; accept the value parameter or remove keyed.",
      queryDataIdentity:
        "Do not key <Show> by query.data object identity. Query refreshes commonly return a fresh object and remount stateful UI; key by a durable scalar identity or reconcile the data first.",
    },
  },
  create(context) {
    const queryNames = new Set()
    return {
      VariableDeclarator(node) {
        const name = nodeName(node.id)
        const init = unwrapExpression(node.init)
        if (!name || init?.type !== "CallExpression") return
        if (
          isQueryHookCall(init) ||
          (HOOK_RESULT_CALLEE.test(calleeName(init.callee)) &&
            QUERY_RESULT_NAME.test(name))
        ) {
          queryNames.add(name)
        }
      },
      JSXElement(node) {
        if (
          jsxElementName(node) !== "Show" ||
          !hasJsxAttribute(node, "keyed")
        ) {
          return
        }
        const child = renderFunctionChild(node)
        if (child && child.params.length === 0) {
          context.report({ node: child, messageId: "zeroArityChild" })
        }

        const when = unwrapExpression(jsxAttributeExpression(node, "when"))
        if (
          when?.type === "MemberExpression" &&
          !when.computed &&
          nodeName(when.property) === "data" &&
          queryNames.has(nodeName(unwrapExpression(when.object)))
        ) {
          context.report({ node: when, messageId: "queryDataIdentity" })
        }
      },
    }
  },
}

const QUERY_DATA_HELPERS = new Set([
  "queryData",
  "untrackedQueryData",
  "latestQueryData",
])

const DEEP_DETACH_HELPERS = new Set(["deep", "deepData"])

const PRIMITIVE_RETURNING_METHODS = new Set([
  "some",
  "every",
  "includes",
  "indexOf",
  "lastIndexOf",
  "findIndex",
  "findLastIndex",
  "join",
  "toString",
  "valueOf",
  "trim",
  "trimStart",
  "trimEnd",
  "toLowerCase",
  "toUpperCase",
  "startsWith",
  "endsWith",
  "charAt",
  "charCodeAt",
  "codePointAt",
  "localeCompare",
  "toFixed",
  "toPrecision",
  "toExponential",
  "has",
])

function isDirectQueryDataExpr(node, queryNames) {
  node = unwrapExpression(node)
  if (!node) return false
  if (node.type === "CallExpression") {
    const name = calleeName(node.callee)
    if (name === "snapshot") return false
    if (DEEP_DETACH_HELPERS.has(name)) {
      const arg = unwrapExpression(node.arguments?.[0])
      if (arg?.type === "ArrayExpression" || arg?.type === "ObjectExpression") {
        return isDirectQueryDataExpr(arg, queryNames)
      }
      return false
    }
    if (name === "structuredClone") {
      return isDirectQueryDataExpr(node.arguments?.[0], queryNames)
    }
    if (QUERY_DATA_HELPERS.has(name)) return true
    const callee = unwrapExpression(node.callee)
    if (callee?.type === "MemberExpression" && !callee.computed) {
      const methodName = nodeName(callee.property)
      if (PRIMITIVE_RETURNING_METHODS.has(methodName)) return false
      return isDirectQueryDataExpr(callee.object, queryNames)
    }
    return false
  }
  if (node.type === "ArrayExpression") {
    return (node.elements ?? []).some((element) =>
      element
        ? isDirectQueryDataExpr(
            element.type === "SpreadElement" ? element.argument : element,
            queryNames
          )
        : false
    )
  }
  if (node.type === "ObjectExpression") {
    return (node.properties ?? []).some((property) =>
      isDirectQueryDataExpr(property.value ?? property.argument, queryNames)
    )
  }
  if (node.type === "MemberExpression" && !node.computed) {
    const propName = nodeName(node.property)
    if (propName === "length" || propName === "size") return false
    const obj = unwrapExpression(node.object)
    if (
      propName === "data" &&
      (obj?.type === "Identifier" || obj?.type === "IdentifierReference") &&
      queryNames.has(obj.name)
    ) {
      return true
    }
    return isDirectQueryDataExpr(obj, queryNames)
  }
  if (node.type === "ConditionalExpression") {
    return (
      isDirectQueryDataExpr(node.consequent, queryNames) ||
      isDirectQueryDataExpr(node.alternate, queryNames)
    )
  }
  if (
    node.type === "LogicalExpression" &&
    (node.operator === "||" || node.operator === "??" || node.operator === "&&")
  ) {
    return (
      isDirectQueryDataExpr(node.left, queryNames) ||
      isDirectQueryDataExpr(node.right, queryNames)
    )
  }
  return false
}

function directReturnExpressions(fnNode) {
  const body = fnNode?.body
  if (!body) return []
  if (body.type !== "BlockStatement") return [body]
  const returns = []
  const stack = [...(body.body ?? [])]
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current || typeof current !== "object") continue
    if (FUNCTION_TYPES.has(current.type)) continue
    if (current.type === "ReturnStatement") {
      if (current.argument) returns.push(current.argument)
      continue
    }
    for (const key of Object.keys(current)) {
      if (key === "parent") continue
      const child = current[key]
      if (Array.isArray(child)) {
        for (const item of child) stack.push(item)
      } else if (
        child &&
        typeof child === "object" &&
        typeof child.type === "string"
      ) {
        stack.push(child)
      }
    }
  }
  return returns
}

const noUnsnapshottedQuerySignalRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow storing live Solid Query .data/queryData() projection proxies directly in signals without snapshot() or deep()/deepData().",
    },
    messages: {
      unsnapshottedQuerySignal:
        "Do not store live Solid Query data directly in a signal. Wrap it with snapshot() (or deep()/deepData() in an effect compute) to detach the projection proxy and prevent in-place mutation or reactive feedback cycles (OOM).",
    },
  },
  create(context) {
    const queryNames = new Set()
    const signalSetters = new Set()
    return {
      VariableDeclarator(node) {
        const init = unwrapExpression(node.init)
        if (init?.type === "CallExpression") {
          const callee = calleeName(init.callee)
          const name = nodeName(node.id)
          if (
            name &&
            (isQueryHookCall(init) ||
              (HOOK_RESULT_CALLEE.test(callee) && QUERY_RESULT_NAME.test(name)))
          ) {
            queryNames.add(name)
          }
          if (callee === "createSignal" && node.id?.type === "ArrayPattern") {
            const setter = node.id.elements?.[1]
            const setterName = nodeName(setter)
            if (setterName) signalSetters.add(setterName)
          }
        }
      },
      CallExpression(node) {
        const callee = calleeName(node.callee)
        if (callee === "createSignal") {
          const firstArg = node.arguments?.[0]
          if (firstArg && isDirectQueryDataExpr(firstArg, queryNames)) {
            context.report({
              node: firstArg,
              messageId: "unsnapshottedQuerySignal",
            })
          }
          return
        }
        if (!signalSetters.has(callee)) return
        const firstArg = unwrapExpression(node.arguments?.[0])
        if (!firstArg) return
        if (isDirectQueryDataExpr(firstArg, queryNames)) {
          context.report({
            node: firstArg,
            messageId: "unsnapshottedQuerySignal",
          })
          return
        }
        if (FUNCTION_TYPES.has(firstArg.type)) {
          for (const returnedExpr of directReturnExpressions(firstArg)) {
            if (isDirectQueryDataExpr(returnedExpr, queryNames)) {
              context.report({
                node: returnedExpr,
                messageId: "unsnapshottedQuerySignal",
              })
            }
          }
        }
      },
    }
  },
}

function lintFilename(context) {
  return context.filename ?? context.getFilename?.() ?? ""
}

function isSharedFocusRestoreFile(filename) {
  return /(?:^|\/)src\/lib\/(?:restoreFocusIfDropped|modal-accessibility)\.[cm]?[jt]sx?$/.test(
    filename
  )
}

function isSharedComposingKeyFile(filename) {
  return /(?:^|\/)src\/lib\/isComposingKey\.[cm]?[jt]sx?$/.test(filename)
}

function isLintTestFile(filename) {
  return /\.test\.[cm]?[jt]sx?$/.test(filename)
}

function isKeyCode229Literal(node) {
  return node?.type === "Literal" && node.value === 229
}

function isKeyCodeMember(node) {
  if (!isMemberExpression(node)) return false
  if (node.property?.name === "keyCode") return true
  return (
    node.computed === true &&
    node.property?.type === "Literal" &&
    node.property.value === "keyCode"
  )
}

function isInlineKeyCode229Check(node) {
  if (node?.type !== "BinaryExpression") return false
  if (!["===", "!==", "==", "!="].includes(node.operator)) return false
  return (
    (isKeyCodeMember(node.left) && isKeyCode229Literal(node.right)) ||
    (isKeyCode229Literal(node.left) && isKeyCodeMember(node.right))
  )
}

function isLocalComposingKeyName(name) {
  return name === "isComposingKey"
}

function isMemberExpression(node) {
  return (
    node?.type === "MemberExpression" || node?.type === "StaticMemberExpression"
  )
}

function isNamedIdentifier(node, name) {
  return (
    (node?.type === "Identifier" ||
      node?.type === "IdentifierReference" ||
      node?.type === "BindingIdentifier") &&
    node.name === name
  )
}

function isDocumentBody(node) {
  return (
    isMemberExpression(node) &&
    isNamedIdentifier(node.object, "document") &&
    node.property?.name === "body"
  )
}

function isDocumentActiveElement(node) {
  return (
    isMemberExpression(node) &&
    isNamedIdentifier(node.object, "document") &&
    node.property?.name === "activeElement"
  )
}

function identifierResolvesToActiveElement(context, node) {
  if (!node) return false
  if (isDocumentActiveElement(node)) return true
  if (
    node.type !== "Identifier" &&
    node.type !== "IdentifierReference" &&
    node.type !== "BindingIdentifier"
  ) {
    return false
  }
  const ancestors = context.sourceCode.getAncestors(node)
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const ancestor = ancestors[i]
    if (
      (ancestor.type === "FunctionDeclaration" ||
        ancestor.type === "FunctionExpression" ||
        ancestor.type === "ArrowFunctionExpression") &&
      (ancestor.params ?? []).some((param) =>
        patternBindsName(param, node.name)
      )
    ) {
      return false
    }
    const body = Array.isArray(ancestor.body)
      ? ancestor.body
      : ancestor.body?.body
    if (!Array.isArray(body)) continue
    for (const stmt of body) {
      if (stmt.type !== "VariableDeclaration") continue
      for (const decl of stmt.declarations ?? []) {
        if (nodeName(decl.id) === node.name) {
          return isDocumentActiveElement(decl.init)
        }
      }
    }
  }
  return false
}

function flattenLogical(expr, operator, parts = []) {
  if (expr?.type === "LogicalExpression" && expr.operator === operator) {
    flattenLogical(expr.left, operator, parts)
    flattenLogical(expr.right, operator, parts)
    return parts
  }
  parts.push(expr)
  return parts
}

function isActiveElementBodyCompare(part, context, operators) {
  return (
    part?.type === "BinaryExpression" &&
    operators.includes(part.operator) &&
    ((identifierResolvesToActiveElement(context, part.left) &&
      isDocumentBody(part.right)) ||
      (isDocumentBody(part.left) &&
        identifierResolvesToActiveElement(context, part.right)))
  )
}

function isDocumentElement(node) {
  return (
    isMemberExpression(node) &&
    isNamedIdentifier(node.object, "document") &&
    node.property?.name === "documentElement"
  )
}

function isNegatedActiveElement(part, context) {
  return (
    part?.type === "UnaryExpression" &&
    part.operator === "!" &&
    identifierResolvesToActiveElement(context, part.argument)
  )
}

function selectorMentionsInert(arg) {
  if (!arg) return false
  if (arg.type === "Literal" || arg.type === "StringLiteral") {
    return String(arg.value ?? "").includes("[inert]")
  }
  if (arg.type === "TemplateLiteral" && (arg.expressions ?? []).length === 0) {
    return String(arg.quasis?.[0]?.value?.cooked ?? "").includes("[inert]")
  }
  return false
}

function isInertClosest(part, context) {
  let call = part
  while (call?.type === "UnaryExpression") call = call.argument
  const callee = call?.callee
  return (
    (call?.type === "CallExpression" ||
      call?.type === "OptionalCallExpression") &&
    isMemberExpression(callee) &&
    callee.property?.name === "closest" &&
    identifierResolvesToActiveElement(context, callee.object) &&
    selectorMentionsInert(call.arguments?.[0])
  )
}

function isDroppedFocusOrChain(expr, context) {
  if (expr?.type !== "LogicalExpression" || expr.operator !== "||") return false
  const parts = flattenLogical(expr, "||")
  const comparesBody = parts.some((part) =>
    isActiveElementBodyCompare(part, context, ["===", "=="])
  )
  const droppedSignal = parts.some((part) => {
    if (
      isNegatedActiveElement(part, context) ||
      isInertClosest(part, context)
    ) {
      return true
    }
    return (
      part?.type === "BinaryExpression" &&
      (part.operator === "===" || part.operator === "==") &&
      ((identifierResolvesToActiveElement(context, part.left) &&
        isDocumentElement(part.right)) ||
        (isDocumentElement(part.left) &&
          identifierResolvesToActiveElement(context, part.right)))
    )
  })
  return comparesBody && droppedSignal
}

function findDroppedFocusOrChain(expr, context) {
  if (!expr || typeof expr !== "object") return false
  if (isDroppedFocusOrChain(expr, context)) return true
  if (expr.type === "LogicalExpression" || expr.type === "UnaryExpression") {
    return (
      findDroppedFocusOrChain(expr.left, context) ||
      findDroppedFocusOrChain(expr.right, context) ||
      findDroppedFocusOrChain(expr.argument, context)
    )
  }
  return false
}

function isFunctionNode(node) {
  return (
    node?.type === "FunctionDeclaration" ||
    node?.type === "FunctionExpression" ||
    node?.type === "ArrowFunctionExpression"
  )
}

function callName(node) {
  const callee = node?.callee
  if (callee?.type === "Identifier" || callee?.type === "IdentifierReference") {
    return callee.name
  }
  if (isMemberExpression(callee)) return callee.property?.name ?? ""
  return ""
}

function isFocusRestoreCallback(parent, node) {
  if (
    parent?.type !== "CallExpression" &&
    parent?.type !== "OptionalCallExpression"
  ) {
    return false
  }
  if (!(parent.arguments ?? []).includes(node)) return false
  return /^(?:requestAnimationFrame|queueMicrotask|setTimeout)$/.test(
    callName(parent)
  )
}

function nodeCallsFocus(node, parent) {
  if (!node || typeof node !== "object") return false
  if (Array.isArray(node))
    return node.some((child) => nodeCallsFocus(child, parent))
  if (isFunctionNode(node)) {
    const invoked =
      (parent?.type === "CallExpression" ||
        parent?.type === "OptionalCallExpression") &&
      parent.callee === node
    if (!invoked && !isFocusRestoreCallback(parent, node)) return false
    return nodeCallsFocus(node.body, node)
  }
  if (
    node.type === "CallExpression" ||
    node.type === "OptionalCallExpression"
  ) {
    const callee = node.callee
    if (
      callee?.type === "Identifier" ||
      callee?.type === "IdentifierReference"
    ) {
      if (callee.name === "focus") return true
    }
    if (isMemberExpression(callee) && callee.property?.name === "focus") {
      return true
    }
  }
  for (const key of Object.keys(node)) {
    if (
      key === "parent" ||
      key === "loc" ||
      key === "range" ||
      key === "start" ||
      key === "end"
    ) {
      continue
    }
    if (nodeCallsFocus(node[key], node)) return true
  }
  return false
}

function isCopiedDroppedFocusGuard(node, context) {
  const test =
    node?.type === "IfStatement"
      ? node.test
      : node?.type === "ReturnStatement"
        ? node.argument
        : node
  if (!test) return false

  if (
    (node?.type === "IfStatement" || node?.type === "ReturnStatement") &&
    test.type === "LogicalExpression" &&
    test.operator === "&&"
  ) {
    const parts = flattenLogical(test, "&&")
    const comparesBody = parts.some((part) =>
      isActiveElementBodyCompare(part, context, ["!==", "!="])
    )
    const checksConnected = parts.some(
      (part) =>
        isMemberExpression(part) &&
        part.property?.name === "isConnected" &&
        identifierResolvesToActiveElement(context, part.object)
    )
    if (comparesBody && checksConnected) return true
  }

  if (!findDroppedFocusOrChain(test, context)) return false
  if (node?.type === "IfStatement") return nodeCallsFocus(node.consequent, node)
  return node?.type === "ReturnStatement"
}

function isLocalFocusRestoreName(name) {
  return (
    /focusWasDropped$/i.test(name) ||
    /^(?:isFocusDropped|restoreFocusIfDropped|scheduleRestoreFocusIfDropped)$/.test(
      name
    )
  )
}

const LOADING_DISABLED_EXPR =
  /Loading|Pending|Busy|Fetching|Saving|Submitting|Uploading|Mutating/i

const loadingDisabledButtonBaseline = loadLoadingDisabledButtonBaseline()

function loadLoadingDisabledButtonBaseline() {
  const path = join(
    dirname(fileURLToPath(import.meta.url)),
    "loading-disabled-button-baseline.json"
  )
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    throw new Error(
      `Failed to load loading-disabled-button-baseline.json: ${String(error)}`
    )
  }
}

function repoRelativeLintPath(filename) {
  const normalized = String(filename ?? "").replaceAll("\\", "/")
  if (normalized.startsWith("src/") || normalized.startsWith("apps/")) {
    return normalized
  }
  const markers = ["/src/", "/apps/", "/scripts/"]
  for (const marker of markers) {
    const index = normalized.lastIndexOf(marker)
    if (index >= 0) return normalized.slice(index + 1)
  }
  return normalized
}

function loadingDisabledExpression(element) {
  const expression = jsxAttributeExpression(element, "disabled")
  if (!expression) return null
  return expression
}

const noLoadingDisabledButtonRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow native disabled on buttons while they load; native disabled drops keyboard focus to body.",
    },
    schema: [
      {
        type: "object",
        properties: {
          ignoreBaseline: { type: "boolean" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      loadingDisabledButton:
        "Do not set native disabled on a <button> while it loads. Native disabled drops keyboard focus to <body> (PR #5729). Keep the control focusable with aria-disabled and aria-busy (busyControlAttrs from @/lib/busyControlAttrs), and ignore clicks while busy. Shared <Button> already holds focus when a focused button becomes disabled.",
    },
  },
  create(context) {
    const ignoreBaseline = context.options?.[0]?.ignoreBaseline === true
    const filename = repoRelativeLintPath(lintFilename(context))
    const hits = []

    return {
      JSXElement(node) {
        if (jsxElementName(node) !== "button") return
        const expression = loadingDisabledExpression(node)
        if (!expression) return
        const source = context.sourceCode.getText(expression)
        if (!LOADING_DISABLED_EXPR.test(source)) return
        hits.push(node)
      },
      "Program:exit"() {
        const allowed = ignoreBaseline
          ? 0
          : Number(loadingDisabledButtonBaseline[filename] ?? 0)
        if (hits.length <= allowed) return
        for (const node of hits) {
          context.report({ node, messageId: "loadingDisabledButton" })
        }
      },
    }
  },
}

const rawErrorMessageBaseline = loadRawErrorMessageBaseline()

function loadRawErrorMessageBaseline() {
  const path = join(
    dirname(fileURLToPath(import.meta.url)),
    "raw-error-message-baseline.json"
  )
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    throw new Error(
      `Failed to load raw-error-message-baseline.json: ${String(error)}`
    )
  }
}

function isToastErrorCall(node) {
  const callee = node?.callee
  if (!isMemberExpression(callee)) return false
  return (
    isNamedIdentifier(callee.object, "toast") &&
    (callee.property?.name === "error" || callee.property?.value === "error")
  )
}

function containsRawErrorMessage(node) {
  const stack = [node]
  const seen = new Set()
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current || typeof current !== "object" || seen.has(current)) continue
    seen.add(current)
    if (
      isMemberExpression(current) &&
      (current.property?.name === "message" ||
        current.property?.value === "message")
    ) {
      return true
    }
    if (
      current.type === "CallExpression" &&
      (current.callee?.name === "getErrorMessage" ||
        current.callee?.property?.name === "getErrorMessage")
    ) {
      return true
    }
    for (const [key, value] of Object.entries(current)) {
      if (key === "parent" || key === "range" || key === "loc") continue
      if (Array.isArray(value)) {
        for (const item of value) stack.push(item)
      } else if (value && typeof value === "object" && value.type) {
        stack.push(value)
      }
    }
  }
  return false
}

const noRawErrorMessageRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow toasting raw error.message; use notifyError so copy comes from machine fields.",
    },
    schema: [
      {
        type: "object",
        properties: {
          ignoreBaseline: { type: "boolean" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      rawErrorMessage:
        "Do not toast raw error.message. User-facing errors must go through notifyError(error, t, { operation }) or toUserFacingError so copy comes from backend code/action/status, not backend text (AGENTS.md; PRs #3868 and #4198).",
    },
  },
  create(context) {
    const ignoreBaseline = context.options?.[0]?.ignoreBaseline === true
    const filename = lintFilename(context).replaceAll("\\", "/")
    if (/\.test\.[cm]?[jt]sx?$/.test(filename)) return {}
    const relative = (() => {
      if (filename.startsWith("src/") || filename.startsWith("apps/")) {
        return filename
      }
      const markers = ["/src/", "/apps/"]
      for (const marker of markers) {
        const index = filename.lastIndexOf(marker)
        if (index >= 0) return filename.slice(index + 1)
      }
      return filename
    })()
    const hits = []

    return {
      CallExpression(node) {
        if (!isToastErrorCall(node)) return
        if (
          (node.arguments ?? []).some((arg) => containsRawErrorMessage(arg))
        ) {
          hits.push(node)
        }
      },
      "Program:exit"() {
        const allowed = ignoreBaseline
          ? 0
          : Number(rawErrorMessageBaseline[relative] ?? 0)
        if (hits.length <= allowed) return
        for (const node of hits) {
          context.report({ node, messageId: "rawErrorMessage" })
        }
      },
    }
  },
}

const noInlineComposingKeyRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow inline IME composition checks; use isComposingKey from @/lib/isComposingKey.",
    },
    messages: {
      inlineComposingKey:
        "Do not copy the IME composition check (isComposing / keyCode 229). Call isComposingKey(event) from @/lib/isComposingKey so confirming Enter during composition is never treated as a command.",
    },
  },
  create(context) {
    const filename = lintFilename(context)
    if (isSharedComposingKeyFile(filename) || isLintTestFile(filename)) {
      return {}
    }

    return {
      BinaryExpression(node) {
        if (!isInlineKeyCode229Check(node)) return
        context.report({ node, messageId: "inlineComposingKey" })
      },
      FunctionDeclaration(node) {
        if (!isLocalComposingKeyName(nodeName(node.id))) return
        context.report({ node: node.id, messageId: "inlineComposingKey" })
      },
      VariableDeclarator(node) {
        if (!isLocalComposingKeyName(nodeName(node.id))) return
        context.report({ node: node.id, messageId: "inlineComposingKey" })
      },
    }
  },
}

const noLocalFocusRestoreRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow local copies of the dropped-focus restore guard; use restoreFocusIfDropped from @/lib/restoreFocusIfDropped.",
    },
    messages: {
      localFocusRestore:
        "Do not reimplement the dropped-focus restore check here. When a focused control unmounts, keyboard focus falls to <body> (DITTO-4178 / PR #5790). Call restoreFocusIfDropped() or isFocusDropped() from @/lib/restoreFocusIfDropped.",
    },
  },
  create(context) {
    const filename = lintFilename(context)
    if (isSharedFocusRestoreFile(filename)) return {}

    return {
      FunctionDeclaration(node) {
        const name = nodeName(node.id)
        if (isLocalFocusRestoreName(name)) {
          context.report({ node: node.id, messageId: "localFocusRestore" })
        }
      },
      VariableDeclarator(node) {
        const name = nodeName(node.id)
        if (isLocalFocusRestoreName(name)) {
          context.report({ node: node.id, messageId: "localFocusRestore" })
        }
      },
      IfStatement(node) {
        if (!isCopiedDroppedFocusGuard(node, context)) return
        context.report({ node: node.test, messageId: "localFocusRestore" })
      },
      ReturnStatement(node) {
        if (!isCopiedDroppedFocusGuard(node, context)) return
        context.report({ node: node.argument, messageId: "localFocusRestore" })
      },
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

  "no-unstable-keyed-show": noUnstableKeyedShowRule,

  "no-unsnapshotted-query-signal": noUnsnapshottedQuerySignalRule,

  "no-for-key-map-lookup": noForKeyMapLookupRule,

  "no-local-focus-restore": noLocalFocusRestoreRule,

  "no-inline-composing-key": noInlineComposingKeyRule,

  "no-loading-disabled-button": noLoadingDisabledButtonRule,

  "no-raw-error-message": noRawErrorMessageRule,

  // Backwards-compatible alias for older local configs while the stack rolls out.
  "require-pending-guarded-query-data": requireGuardedQueryDataRule,
}

export default {
  meta: { name: "ditto-solid-query" },
  rules,
}

/* Local simulator verification only. Source callbacks are never copied or run. */
;(() => {
  const byId = (id) => document.getElementById(id)
  const frame = byId("ditto")
  const data = window.DITTO_NOTIFICATION_REPLAY
  const namedStates = window.DITTO_FEEDBACK_REVIEW_CASES
  const configs = [390, 415, 1440].flatMap((width) =>
    ["light", "dark"].map((theme) => ({
      id: `${width}-${theme}`,
      width,
      height: width === 1440 ? 900 : 844,
      theme,
    }))
  )
  const surfaceSelector =
    ".v2-top-drawer-peek, .v2-top-drawer-history, .v2-top-drawer-dialog"
  const legacySelector =
    "[data-sonner-toaster], [data-sonner-toast], .v2-island-notification, .Toastify__toast-container, [data-hot-toast]"
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  let revision = 0
  let running = false
  let report
  let connected
  let timer
  let activeStep
  const plans = new Map()
  const visible = (element, win) => {
    const style = win.getComputedStyle(element)
    return (
      element.getClientRects().length > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity) > 0.02 &&
      !element.closest("[hidden], [inert]")
    )
  }
  const rectOf = (element) => {
    const r = element.getBoundingClientRect()
    return {
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      right: r.right,
      bottom: r.bottom,
    }
  }
  const normalize = (value) =>
    String(value ?? "")
      .replace(/\s+/g, " ")
      .trim()
  const stopped = (token) => {
    if (token !== revision)
      throw new DOMException("Audit stopped", "AbortError")
  }
  async function waitFor(read, timeout, description, token) {
    const until = Date.now() + timeout
    while (Date.now() < until) {
      stopped(token)
      const result = read()
      if (result) return result
      await sleep(50)
    }
    throw new Error(`Timed out: ${description}`)
  }
  async function settle(win, token) {
    const start = performance.now()
    await Promise.race([
      new Promise((resolve) =>
        win.requestAnimationFrame(() => win.requestAnimationFrame(resolve))
      ),
      sleep(1500).then(() => {
        throw new Error("App animation frames did not settle")
      }),
    ])
    await sleep(Math.max(0, 180 - (performance.now() - start)))
    stopped(token)
  }
  function setControls(busy) {
    running = busy
    for (const id of ["run-selected", "run-all", "configuration", "scope"])
      byId(id).disabled = busy
    byId("stop").disabled = !busy
    byId("download").disabled = !report
  }
  function paintReport(force = false) {
    if (!report) return
    const passed = report.results.filter((result) => result.passed).length
    const failed = report.results.length - passed
    report.summary = {
      planned: report.planned,
      completed: report.results.length,
      passed,
      failed,
      unexecuted: report.planned - report.results.length,
    }
    byId("completed").textContent =
      `Completed: ${report.results.length} / ${report.planned}`
    byId("passed").textContent = `Passed: ${passed}`
    byId("failed").textContent = `Failed: ${failed}`
    byId("remaining").textContent = `Unexecuted: ${report.summary.unexecuted}`
    byId("elapsed").textContent =
      `Elapsed: ${Math.round((Date.now() - Date.parse(report.startedAt)) / 1000)}s`
    byId("progress").max = Math.max(1, report.planned)
    byId("progress").value = report.results.length
    byId("failure-summary").textContent = failed
      ? `${failed} sample${failed === 1 ? "" : "s"} failed. Every failure is retained in the complete JSON.`
      : running
        ? "No failures recorded so far; the run is still incomplete."
        : "No failures recorded in the executed samples. Check unexecuted count before treating the run as complete."
    byId("recent").textContent = report.results
      .slice(-8)
      .map(
        (result) =>
          `${result.passed ? "PASS" : "FAIL"} ${result.configuration} · ${result.kind} · ${result.id}${result.issues.length ? ` · ${result.issues.join("; ")}` : ""}`
      )
      .join("\n")
    if (force || byId("result-details").open)
      byId("result-json").textContent = JSON.stringify(report, null, 2)
    document.title = `Ditto audit · ${report.results.length}/${report.planned} · ${failed} failed`
  }
  function record(result) {
    report.results.push(result)
    if (!result.passed) {
      const li = document.createElement("li")
      const text = document.createElement("span")
      text.textContent = `${result.configuration} · ${result.kind} · ${result.id}: ${result.issues.join("; ")}`
      li.append(text)
      const button = document.createElement("button")
      button.textContent = "Show this sample"
      button.addEventListener("click", async () => {
        if (running) return
        const step = plans.get(result.planKey)
        if (!step) return
        setControls(true)
        const token = ++revision
        try {
          const app = await connect(step.configuration, token)
          await present(step, app, token)
          byId("current").textContent =
            `Reviewing ${result.id}. Production callbacks are not attached.`
        } catch (error) {
          byId("current").textContent = String(error)
        } finally {
          setControls(false)
        }
      })
      li.append(button)
      byId("failures").append(li)
    }
    paintReport(report.results.length % 25 === 0)
  }
  async function connect(config, token) {
    connected?.observer.disconnect()
    connected?.api.clear()
    connected = undefined
    frame.style.width = `${config.width}px`
    frame.style.height = `${config.height}px`
    byId("frame-label").textContent =
      `Real Ditto app · ${config.width}px × ${config.height}px · ${config.theme}`
    const url = new URL("/", location.origin)
    url.search = new URLSearchParams({
      snapshot: "chat",
      snapshotTheme: config.theme,
      auditRun: String(token),
      auditWidth: String(config.width),
    }).toString()
    frame.src = url.href
    const app = await waitFor(
      () => {
        try {
          const win = frame.contentWindow
          const doc = win.document
          const api = win.__dittoFeedbackReview
          return win.location.href === url.href &&
            typeof api?.showCatalogEntry === "function" &&
            doc.getElementById("main-content") &&
            doc.documentElement.dataset.snapshotReady === "true"
            ? { win, doc, api }
            : undefined
        } catch {
          return undefined
        }
      },
      35000,
      "real simulator and notification review API",
      token
    )
    await sleep(600)
    stopped(token)
    app.win.__SOLID_GRAB__?.destroy?.()
    const liveCases = new Set(app.api.cases.map((entry) => entry.id))
    const listedCases = new Set(namedStates.map((entry) => entry.id))
    const missingCases = [...liveCases].filter((id) => !listedCases.has(id))
    const staleCases = [...listedCases].filter((id) => !liveCases.has(id))
    if (missingCases.length || staleCases.length)
      throw new Error(
        `Named-state manifest is stale: missing ${missingCases.join(", ") || "none"}; removed ${staleCases.join(", ") || "none"}`
      )
    app.api.clear()
    app.api.pause(false)
    app.main = app.doc.getElementById("main-content")
    app.removals = 0
    app.observer = new app.win.MutationObserver((records) => {
      for (const record of records)
        for (const removed of record.removedNodes) {
          if (
            removed.nodeType === 1 &&
            (removed.id === "main-content" ||
              removed.querySelector?.("#main-content"))
          )
            app.removals++
        }
    })
    app.observer.observe(app.doc.getElementById("root"), {
      childList: true,
      subtree: true,
    })
    app.configuration = config
    app.url = url.href
    app.baselineDocumentOverflow = Math.max(
      0,
      app.doc.documentElement.scrollWidth - app.win.innerWidth
    )
    app.errors = []
    app.win.addEventListener("error", (event) => app.errors.push(event.message))
    app.win.addEventListener("unhandledrejection", (event) =>
      app.errors.push(`Unhandled rejection: ${String(event.reason)}`)
    )
    connected = app
    return app
  }
  function expectedSurface(step) {
    if (step.kind === "source")
      return step.entry.kind === "dismiss"
        ? "none"
        : step.entry.kind === "confirmation"
          ? "dialog"
          : "peek"
    const id = step.entry.id
    if (
      id.startsWith("history") ||
      id.startsWith("workflow-") ||
      [
        "approval-history",
        "approval-expired",
        "approval-decided",
        "approval-uncertain",
      ].includes(id)
    )
      return "history"
    if (
      id.startsWith("dialog-") ||
      id.startsWith("confirmation") ||
      id.startsWith("release-notes") ||
      id.startsWith("permission") ||
      id.startsWith("live-consent")
    )
      return "dialog"
    return "peek"
  }
  async function present(step, app, token) {
    stopped(token)
    if (
      frame.contentDocument !== app.doc ||
      app.win.__dittoFeedbackReview !== app.api
    )
      throw new Error(
        "App document or review controller changed during the run"
      )
    app.errors.splice(0)
    if (step.kind === "source")
      app.api.showCatalogEntry(step.entry, { duration: Infinity })
    else app.api.show(step.entry.id, { duration: Infinity })
    let prepared = false
    let error
    app.api.whenReady().then(
      () => {
        prepared = true
      },
      (reason) => {
        error = reason
        prepared = true
      }
    )
    await waitFor(
      () => prepared,
      10000,
      `${step.kind} preparation ${step.entry.id}`,
      token
    )
    if (error) throw error
    const snapshot = app.api.snapshot()
    if (snapshot.preparationError) throw new Error(snapshot.preparationError)
    if (!snapshot.ready)
      throw new Error(`${step.kind} sample did not report ready`)
    await settle(app.win, token)
  }
  function inspect(step, app) {
    const { doc, win, api } = app
    const issues = []
    const expect = expectedSurface(step)
    const root = doc.getElementById("v2-top-drawer-root")
    const surfaces = [...doc.querySelectorAll(surfaceSelector)].filter(
      (element) => visible(element, win)
    )
    const expectedClass = {
      peek: "v2-top-drawer-peek",
      history: "v2-top-drawer-history",
      dialog: "v2-top-drawer-dialog",
    }[expect]
    if (
      expect === "none"
        ? surfaces.length !== 0
        : !surfaces.some((element) => element.classList.contains(expectedClass))
    )
      issues.push(
        `Expected ${expect}; visible drawers: ${surfaces.map((element) => element.className).join(" | ") || "none"}`
      )
    if (surfaces.length > 1)
      issues.push(`Competing visible drawers: ${surfaces.length}`)
    const legacy = [...doc.querySelectorAll(legacySelector)]
    if (legacy.length)
      issues.push(`Legacy toast/notification nodes: ${legacy.length}`)
    const escapedDialogs = [
      ...doc.querySelectorAll(
        '[role="dialog"], [role="alertdialog"], [data-slot="dialog-content"], dialog[open]'
      ),
    ].filter((element) => visible(element, win) && !root?.contains(element))
    if (escapedDialogs.length)
      issues.push(
        `Visible dialogs outside the top drawer: ${escapedDialogs.length}`
      )
    const snapshot = api.snapshot()
    if (
      step.kind === "source" &&
      expect !== "none" &&
      snapshot.activeId !== `feedback:review:catalog:${step.entry.id}` &&
      snapshot.activeId !== `review:catalog:${step.entry.id}`
    )
      issues.push(`Wrong source identity: ${snapshot.activeId || "missing"}`)
    if (
      step.kind === "source" &&
      expect !== "none" &&
      normalize(snapshot.activeTitle) !== normalize(step.entry.title)
    )
      issues.push("Source state title differs from the catalog sample")
    if (step.kind === "source" && expect !== "none") {
      const surface = surfaces.find((element) =>
        element.classList.contains(expectedClass)
      )
      const title = surface?.querySelector(
        expect === "dialog"
          ? '[data-slot="dialog-title"]'
          : ".v2-top-drawer-feedback-title"
      )
      if (normalize(title?.textContent) !== normalize(step.entry.title))
        issues.push("Visible source title differs from the catalog sample")
    }
    if (app.main !== doc.getElementById("main-content") || app.removals)
      issues.push("The main app content was removed or remounted")
    if (win.innerWidth !== step.configuration.width)
      issues.push(`Incorrect iframe width: ${win.innerWidth}`)
    const mode = doc.documentElement.getAttribute("data-ditto-mode")
    if (mode !== step.configuration.theme)
      issues.push(`Incorrect app theme: ${mode}`)
    const canvas = doc.createElement("canvas")
    canvas.width = canvas.height = 1
    const context = canvas.getContext("2d", { willReadFrequently: true })
    const rgba = (color) => {
      if (!context || !color || color === "none") return undefined
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = "rgba(0,0,0,0)"
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data]
    }
    const reference = doc.createElement("span")
    reference.hidden = true
    root?.append(reference)
    const resolveToken = (token) => {
      reference.style.backgroundColor = `var(${token})`
      return win.getComputedStyle(reference).backgroundColor
    }
    const expectedPaint = resolveToken("--ditto-surface")
    const palette = [
      "--ditto-surface",
      "--app-surface",
      "--app-ink",
      "--app-muted",
      "--app-muted-strong",
      "--app-line",
      "--app-control-rest",
      "--app-control-hover",
    ]
      .map(resolveToken)
      .map(rgba)
      .filter(Boolean)
    reference.remove()
    const matches = (a, b) =>
      a && b && a.every((value, index) => Math.abs(value - b[index]) <= 2)
    const neutral = (color) => {
      const value = rgba(color)
      return (
        !value ||
        value[3] < 6 ||
        palette.some((allowed) => matches(value, allowed)) ||
        Math.max(...value.slice(0, 3)) - Math.min(...value.slice(0, 3)) <= 28
      )
    }
    const colorIssues = []
    const details = surfaces.map((surface) => {
      const box = rectOf(surface)
      const style = win.getComputedStyle(surface)
      if (!matches(rgba(style.backgroundColor), rgba(expectedPaint)))
        issues.push(
          `Drawer background ${style.backgroundColor} differs from neutral surface ${expectedPaint}`
        )
      if (surface.scrollWidth > surface.clientWidth + 2)
        issues.push(
          `Drawer horizontal overflow: ${surface.scrollWidth - surface.clientWidth}px`
        )
      if (box.x < -1 || box.right > win.innerWidth + 1)
        issues.push(
          `Drawer exceeds viewport: left ${box.x}, right ${box.right}`
        )
      const closeControls = [
        ...surface.querySelectorAll(
          '[data-slot="dialog-close"], button[aria-label^="Close dialog"], button[aria-label="Close"]'
        ),
      ].filter((element) => visible(element, win))
      if (closeControls.length > 1)
        issues.push(
          `Duplicate visible dialog close controls: ${closeControls.length}`
        )
      const header = doc.querySelector(".v2-shell-header")
      if (
        header &&
        Math.abs(box.y - (header.getBoundingClientRect().bottom - 1)) > 3
      )
        issues.push("Drawer does not meet the header edge")
      for (const element of [surface, ...surface.querySelectorAll("*")]) {
        if (!visible(element, win)) continue
        const computed = win.getComputedStyle(element)
        const hasText = [...element.childNodes].some(
          (node) => node.nodeType === 3 && node.textContent.trim()
        )
        const recordPaint = (paint, properties, pseudo) => {
          const paintedProperties = [...properties]
          for (const edge of ["Top", "Right", "Bottom", "Left"])
            if (
              parseFloat(paint[`border${edge}Width`]) > 0 &&
              !["none", "hidden"].includes(paint[`border${edge}Style`])
            )
              paintedProperties.push(`border${edge}Color`)
          if (
            parseFloat(paint.outlineWidth) > 0 &&
            !["none", "hidden"].includes(paint.outlineStyle)
          )
            paintedProperties.push("outlineColor")
          if (
            /gradient\(/i.test(paint.backgroundImage || "") &&
            colorIssues.length < 30
          )
            colorIssues.push({
              tag: element.tagName,
              className: element.getAttribute("class") || "",
              pseudo,
              property: "backgroundImage",
              value: paint.backgroundImage,
              manualReview:
                "Visible gradient; inspect whether it is intentional content or legacy notification paint",
            })
          for (const property of paintedProperties) {
            if (!neutral(paint[property]) && colorIssues.length < 30)
              colorIssues.push({
                tag: element.tagName,
                className: element.getAttribute("class") || "",
                pseudo,
                property,
                value: paint[property],
                text: normalize(element.textContent).slice(0, 90),
                contentContext: element.closest(".whats-new-drawer")
                  ? "Release-note content; inspect whether artwork is an intentional brand color"
                  : "Notification feedback",
              })
          }
        }
        recordPaint(computed, [
          "backgroundColor",
          ...(hasText ? ["color"] : []),
          ...(element.namespaceURI === "http://www.w3.org/2000/svg"
            ? ["fill", "stroke"]
            : []),
        ])
        for (const pseudo of ["::before", "::after"]) {
          const paint = win.getComputedStyle(element, pseudo)
          if (
            paint.content &&
            !["none", "normal"].includes(paint.content) &&
            paint.display !== "none" &&
            paint.visibility !== "hidden"
          )
            recordPaint(paint, ["backgroundColor", "color"], pseudo)
        }
        if (element.tagName === "PROGRESS")
          for (const pseudo of [
            "::-webkit-progress-bar",
            "::-webkit-progress-value",
          ])
            recordPaint(
              win.getComputedStyle(element, pseudo),
              ["backgroundColor"],
              pseudo
            )
      }
      return {
        className: surface.className,
        rect: box,
        scrollWidth: surface.scrollWidth,
        clientWidth: surface.clientWidth,
        background: style.backgroundColor,
        color: style.color,
      }
    })
    if (colorIssues.length)
      issues.push(
        `Non-neutral painted feedback elements: ${colorIssues.length}`
      )
    const peek = surfaces.find((surface) =>
      surface.classList.contains("v2-top-drawer-peek")
    )
    if (peek && step.configuration.width < 640) {
      const actions = peek.querySelector(
        ":scope > .v2-top-drawer-feedback-actions"
      )
      const copy = peek.querySelector(":scope > .v2-top-drawer-feedback-copy")
      if (actions && copy) {
        const a = actions.getBoundingClientRect(),
          c = copy.getBoundingClientRect(),
          p = peek.getBoundingClientRect()
        if (a.top < c.bottom - 2)
          issues.push("Mobile actions are beside the copy instead of below it")
        if (Math.abs((a.left + a.right) / 2 - (p.left + p.right) / 2) > 2)
          issues.push("Mobile action group is not centered in the drawer")
      }
    }
    const documentOverflow = Math.max(
      0,
      doc.documentElement.scrollWidth - win.innerWidth
    )
    if (documentOverflow > app.baselineDocumentOverflow + 2)
      issues.push(
        `App horizontal overflow increased by ${documentOverflow - app.baselineDocumentOverflow}px`
      )
    issues.push(...app.errors.map((message) => `Browser error: ${message}`))
    return {
      issues,
      surfaces: details,
      expectedSurface: expect,
      expectedPaint,
      colorIssues,
      legacyNodes: legacy.length,
      escapedDialogs: escapedDialogs.map((element) => ({
        tag: element.tagName,
        className: element.className,
      })),
      snapshot,
      viewport: { width: win.innerWidth, height: win.innerHeight },
      mode,
      mainStable:
        app.main === doc.getElementById("main-content") && app.removals === 0,
    }
  }
  async function receiptLifecycle(app, token, caseId = "receipt") {
    const issues = []
    app.api.show(caseId)
    await app.api.whenReady()
    app.api.pause(false)
    await settle(app.win, token)
    const start = app.api.snapshot()
    const id = start.activeId
    if (!id) issues.push("Receipt did not appear")
    const peek = app.doc.querySelector(".v2-top-drawer-peek")
    if (peek?.querySelector(".v2-top-drawer-dismiss"))
      issues.push("Transient receipt has a close button")
    if (start.rows.some((row) => row.id === id))
      issues.push("Transient receipt appeared in bell history")
    const unreadBadge = app.doc.querySelector(".v2-card-indicator-count")
    if (
      unreadBadge &&
      visible(unreadBadge, app.win) &&
      Number(unreadBadge.textContent) > 0
    )
      issues.push("A plain receipt raised the bell unread count")
    await sleep(3100)
    stopped(token)
    const end = app.api.snapshot()
    if (end.activeId === id && id)
      issues.push("Receipt did not automatically expire after three seconds")
    if (end.rows.some((row) => row.id === id))
      issues.push("Expired receipt remains in bell history")
    return { issues, initial: start, afterExpiry: end, waitMs: 3100 }
  }
  function makePlan(all) {
    const selected = configs.find(
      (config) => config.id === byId("configuration").value
    )
    const scope = all ? "both" : byId("scope").value
    const groups = all ? configs : [selected]
    return groups.map((configuration) => ({
      configuration,
      steps: [
        ...(scope !== "states" && (!all || configuration.width === 390)
          ? data.entries.map((entry) => ({
              configuration,
              kind: "source",
              entry,
            }))
          : []),
        ...(scope !== "source"
          ? namedStates.map((entry) => ({
              configuration,
              kind: "state",
              entry,
            }))
          : []),
        ...(scope !== "source"
          ? ["receipt", "card-receipt"].map((caseId) => ({
              configuration,
              kind: "lifecycle",
              entry: { id: `${caseId}-lifecycle`, caseId },
            }))
          : []),
      ],
    }))
  }
  async function run(all) {
    if (running || !data?.entries?.length || !namedStates?.length) return
    const token = ++revision
    const groups = makePlan(all)
    const plan = groups.flatMap((group) => group.steps)
    plans.clear()
    for (const step of plan)
      plans.set(`${step.configuration.id}:${step.kind}:${step.entry.id}`, step)
    report = {
      schema: 1,
      startedAt: new Date().toISOString(),
      status: "running",
      planned: plan.length,
      selection: all ? "full-matrix" : byId("configuration").value,
      sourceManifest: {
        generatedAt: data.generatedAt,
        inventoryGeneratedAt: data.inventoryGeneratedAt,
        baseCommit: data.baseCommit,
        sourceCalls: data.totalSourceCalls,
        emittedEntries: data.entries.length,
        dynamicEntries: data.dynamicEntries,
        scope: data.scope,
      },
      configurations: groups.map((group) => ({
        ...group.configuration,
        samples: group.steps.length,
      })),
      settle: {
        minimumMs: 180,
        animationFrames: 2,
        namedStatePreparation: true,
        sourcePreparation: true,
        visibleSourceTitleVerification: true,
      },
      limitations: [
        "Source replay uses inert sample copy and action labels; source callbacks and backend delivery are not exercised.",
        "Dynamic runtime values and flattened confirmation JSX remain samples, identified per entry.",
        "Paint checks inspect computed colors and native canvas color resolution; external images, canvas/WebGL and cross-origin embedded content are not analyzed.",
        "This run checks the current locally served simulator. It is not proof of a deployed production build or native OS notification styling.",
      ],
      results: [],
    }
    byId("failures").replaceChildren()
    setControls(true)
    byId("status-heading").textContent = "Audit running"
    byId("coverage").textContent =
      `${plan.filter((step) => step.kind === "source").length} source samples · ${plan.filter((step) => step.kind === "state").length} named states · ${plan.filter((step) => step.kind === "lifecycle").length} receipt lifecycle checks`
    timer = setInterval(() => paintReport(), 1000)
    paintReport(true)
    try {
      for (const group of groups) {
        byId("current").textContent = `Loading ${group.configuration.id}…`
        const app = await connect(group.configuration, token)
        for (const step of group.steps) {
          stopped(token)
          activeStep = step
          const started = performance.now()
          byId("current").textContent =
            `${report.results.length + 1}/${report.planned} · ${step.configuration.id} · ${step.entry.label || step.entry.title || step.entry.id}`
          let result
          try {
            if (step.kind === "lifecycle")
              result = await receiptLifecycle(app, token, step.entry.caseId)
            else {
              await present(step, app, token)
              result = inspect(step, app)
            }
          } catch (error) {
            if (error.name === "AbortError") throw error
            result = { issues: [error.message || String(error)] }
          }
          record({
            planKey: `${step.configuration.id}:${step.kind}:${step.entry.id}`,
            configuration: step.configuration.id,
            kind: step.kind,
            id: step.entry.id,
            source: step.entry.source,
            sourceCallId: step.entry.sourceCallId,
            sourceCategory: step.entry.sourceCategory,
            dynamic: step.entry.dynamic,
            sampleTitle: step.entry.title,
            sampleDescription: step.entry.description,
            elapsedMs: Math.round(performance.now() - started),
            ...result,
            passed: result.issues.length === 0,
          })
          if (
            frame.contentDocument !== app.doc ||
            app.win.__dittoFeedbackReview !== app.api
          )
            throw new Error("App reloaded; remaining samples were not executed")
        }
      }
      report.status = report.results.some((result) => !result.passed)
        ? "completed-with-failures"
        : "passed"
      byId("status-heading").textContent =
        report.status === "passed"
          ? "All planned samples passed"
          : "Audit completed with failures"
      byId("current").textContent =
        "Complete. Review failures or download the full result JSON."
    } catch (error) {
      report.status = error.name === "AbortError" ? "stopped" : "blocked"
      report.stopReason = error.message || String(error)
      report.stoppedAtSample = activeStep?.entry.id
      byId("status-heading").textContent =
        report.status === "stopped" ? "Audit stopped" : "Audit blocked"
      byId("current").textContent =
        `${report.stopReason}. Unexecuted samples are not counted as passes.`
    } finally {
      clearInterval(timer)
      report.finishedAt = new Date().toISOString()
      connected?.observer.disconnect()
      setControls(false)
      paintReport(true)
    }
  }
  byId("run-selected").addEventListener("click", () => void run(false))
  byId("run-all").addEventListener("click", () => void run(true))
  byId("stop").addEventListener("click", () => {
    revision++
    connected?.api.clear()
  })
  byId("result-details").addEventListener("toggle", () => {
    if (byId("result-details").open) paintReport(true)
  })
  byId("download").addEventListener("click", () => {
    if (!report) return
    paintReport(true)
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json" })
    )
    const a = document.createElement("a")
    a.href = url
    a.download = `ditto-notification-audit-${report.startedAt.replace(/[:.]/g, "-")}.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  window.__dittoNotificationAudit = {
    snapshot: () => report,
    isRunning: () => running,
  }
  if (!data?.entries?.length || !namedStates?.length) {
    byId("inventory").textContent =
      "The replay data or named-state catalog failed to load. No samples can be counted."
    byId("run-selected").disabled = byId("run-all").disabled = true
  } else {
    byId("inventory").textContent =
      `${data.entries.length.toLocaleString()} source entries from ${data.totalSourceCalls.toLocaleString()} source calls · ${namedStates.length} named states · ${data.dynamicEntries} entries contain sample runtime values. Catalog generated ${data.generatedAt}.`
  }
})()

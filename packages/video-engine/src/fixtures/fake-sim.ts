/**
 * A stand-in simulator for commands.test.ts: the control API on
 * `window.__dittoSim` with state that lives in the page, a request that never
 * finishes, and a third-party fetch the engine must block. Prints its URL.
 */
const PAGE = `<!doctype html><html><body><h1>Sim PATH</h1><button id="go">Go</button>
<p id="state"></p><a href="/other">Other</a>
<script>
  let state = { scenario: "default", flags: {} }
  const show = () => (document.getElementById("state").textContent = JSON.stringify(state))
  let readyResolve; const ready = new Promise((r) => (readyResolve = r))
  window.__dittoSim = {
    ready: () => ready,
    state: () => state,
    scenario: (a) => { state = { ...state, scenario: a.name }; show() },
    setFlags: (a) => { state = { ...state, flags: { ...state.flags, ...a } }; show() },
    emit: (a) => { document.body.dataset.emitted = a.type },
  }
  setTimeout(() => { show(); readyResolve() }, 50)
  fetch("/slow").catch(() => {})
  fetch("https://third-party.example/beacon").catch(() => {})
</script></body></html>`

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req) {
    const path = new URL(req.url).pathname
    if (path === "/slow") return new Promise<Response>(() => {})
    if (path === "/favicon.ico") return new Response(null, { status: 404 })
    return new Response(PAGE.replace("PATH", path), {
      headers: { "content-type": "text/html" },
    })
  },
})
console.log(`http://127.0.0.1:${server.port}`)

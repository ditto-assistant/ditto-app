"use strict";

/**
 * Makes pages that place a blocked site in many different ways, the same ones
 * for the same seed, and clicks and types all over them. The blocked site
 * reports whatever reaches it.
 */
const WIDTH = 560;
const HEIGHT = 420;
/** Kept clear of everything else, so a click here must always work. */
const BUTTON = { x: 640, y: 60 };
const POINTS_PER_LAYOUT = 14;
/** Set DITTO_TEST_LAYOUTS to try more. */
const LAYOUTS = Number(process.env.DITTO_TEST_LAYOUTS) || 36;
/** Every fourth layout is zoomed in with two fingers, which moves everything. */
const isZoomed = (index) => index % 4 === 3;

function createRandom(seed) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const between = (low, high) => low + Math.floor(next() * (high - low + 1));
  const pick = (items) => items[between(0, items.length - 1)];
  return { next, between, pick };
}

const reports = (what) =>
  `<script>for (const type of ["mousedown", "mouseup", "click", "keydown", "input"]) addEventListener(type, () => fetch("/got/${what}/" + type), true)</script>`;

function createFrameLayouts({ seed = Number(process.env.DITTO_TEST_LAYOUT_SEED) || 7883, at, hosts }) {
  const got = [];
  /** Documents of the layouts made so far, by path. */
  const documents = new Map();
  let nextId = 0;

  const publish = (host, body) => {
    const path = `/layout/${(nextId += 1)}`;
    documents.set(path, body);
    return at(host, path);
  };

  const style = (random, extra = "") => {
    const rules = [
      `position:absolute;left:${random.between(0, 200)}px;top:${random.between(0, 150)}px`,
      `width:${random.between(120, 360)}px;height:${random.between(100, 280)}px;border:${random.pick([0, 0, 7])}px solid`,
    ];
    if (random.next() < 0.35) rules.push(`padding:${random.between(5, 90)}px`);
    if (random.next() < 0.35)
      rules.push(
        `transform:${random.pick(["scale(.5)", "scale(1.4)", "rotate(25deg)", "translate(40px,30px)", "skewX(15deg)", "perspective(300px) rotateY(30deg)"])};transform-origin:${random.pick(["0 0", "center"])}`,
      );
    if (random.next() < 0.15) rules.push(`zoom:${random.pick([0.6, 1.5])}`);
    if (random.next() < 0.15) rules.push("clip-path:circle(40%)");
    if (random.next() < 0.1) rules.push("pointer-events:none");
    if (random.next() < 0.15) rules.push("opacity:0");
    return `style="${rules.join(";")};${extra}"`;
  };

  const blocked = (random) => {
    const src = at(random.pick(hosts.blocked), "/blocked");
    return random.next() < 0.15
      ? `<object type="text/html" data="${src}" ${style(random)}></object>`
      : `<iframe src="${src}" ${style(random)}></iframe>`;
  };

  let shadowId = 0;
  const inShadow = (random, mode, inner) => {
    const id = `shadow${(shadowId += 1)}`;
    return `<div id="${id}" ${style(random)}></div><script>document.getElementById("${id}").attachShadow({ mode: "${mode}" }).innerHTML = ${JSON.stringify(inner).replaceAll("</", "<\\/")}</script>`;
  };

  const part = (random, depth) => {
    const inner = () => (depth > 0 ? part(random, depth - 1) : blocked(random));
    const frame = (host) =>
      `<iframe src="${publish(host, `<body style="margin:0">${inner()}<button ${style(random)}>Inner</button>`)}" ${style(random)}></iframe>`;
    return random.pick([
      () => blocked(random),
      () => frame(hosts.page),
      () => frame(hosts.page),
      () => frame(hosts.other),
      () => inShadow(random, "closed", inner()),
      () => inShadow(random, "open", inner()),
      () => `<div ${style(random, "overflow:auto")}><div style="height:900px;position:relative">${inner()}</div></div>`,
      () => `<dialog ${style(random)}>${inner()}</dialog><script>document.currentScript.previousSibling.showModal?.()</script>`,
      () => `<div popover ${style(random)}>${inner()}</div><script>document.currentScript.previousSibling.showPopover?.()</script>`,
      () => `${inner()}<div ${style(random)}>Cover</div>`,
      () => `<div ${style(random)}>${inner()}</div>`,
    ])();
  };

  const layout = (index) => {
    const random = createRandom(seed * 1_000 + index);
    let content = Array.from({ length: random.between(1, 2) }, () => part(random, random.between(0, 2))).join("");
    // The body's own shadow root hides everything else in the body.
    const wholeBody = random.next() < 0.15;
    const button = `<button style="position:absolute;left:600px;top:30px;width:80px;height:60px" onclick="fetch('/got/button/click')">Plain</button>`;
    const text = `<p style="position:absolute;top:${HEIGHT + 20}px">Text</p>`;
    // A modal dialog keeps clicks from the rest of the page, as it should.
    const isModal = content.includes("showModal");
    if (wholeBody)
      content = `<script>document.body.attachShadow({ mode: "closed" }).innerHTML = ${JSON.stringify(blocked(random) + button + text).replaceAll("</", "<\\/")}</script>`;
    const scrolled = random.next() < 0.25 ? random.between(1, 400) + random.pick([0, 0.5]) : 0;
    const url = publish(
      hosts.page,
      `<body style="margin:0;height:2500px"><div style="position:absolute;top:${scrolled}px;left:0">${wholeBody ? "" : button + text}${content}</div><script>addEventListener("load", () => scrollTo(0, ${scrolled}))</script>`,
    );
    const points = Array.from({ length: POINTS_PER_LAYOUT }, () => ({
      x: random.between(0, WIDTH),
      y: random.between(0, HEIGHT),
    }));
    return { url, points, hasButton: !(isModal && !wholeBody) && !(wholeBody && scrolled), random };
  };

  /** Answers the requests these pages make. False when it is not one of them. */
  const serve = (req, res) => {
    if (req.url.startsWith("/got/")) {
      got.push(req.url.slice(5));
      res.end();
      return true;
    }
    const body = req.url === "/blocked" ? `<body style="margin:0"><input style="width:100%;height:100vh;box-sizing:border-box">${reports("blocked")}` : documents.get(req.url);
    if (!body) return false;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html>${body}`);
    return true;
  };

  /**
   * `go` opens a page as a person would, and `focusFrame` moves the keyboard
   * into one of its frames. `send` sends a command past Ditto's own checks.
   */
  const run = async ({ driver, go, focusFrame, send }) => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const totals = { layouts: 0, clicks: 0, refused: 0, sent: 0, keysRefused: 0, keysSent: 0, buttons: 0, zoomed: 0 };
    const problems = [];
    for (let index = 0; index < LAYOUTS; index += 1) {
      const { url, points, hasButton, random } = layout(index);
      got.length = 0;
      await go(url);
      const target = await driver._ensureActiveTarget();
      const sessionId = await driver._ensureSession(target.targetId);
      const attempt = async (send) => {
        try {
          await send();
          return true;
        } catch (err) {
          if (err.refusedLocally !== true) throw err;
          return false;
        }
      };
      // Before any input the page is not active, and no frame says it has the focus
      // by itself. What Ditto finds out has to match where the browser sends a key.
      await focusFrame(sessionId, random.between(0, 3));
      await wait(30);
      const firstAllowed = await attempt(() => driver._assertInputAllowed(target, sessionId));
      const listed = await driver._readFrames(target, sessionId);
      const refused = listed.slice(1).filter((item) => driver._frameRefused(item));
      const claimed = refused.length > 0 && (await (async () => {
        try {
          const { blocked: frames } = await driver._frameMap(target, listed, refused);
          return await driver._anyHasFocus(target, sessionId, frames);
        } catch {
          return true; // Refused, whatever the answer would be.
        }
      })());
      for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: "b", code: "KeyB" });
      await wait(40);
      if (got.includes("blocked/keydown")) {
        if (firstAllowed) problems.push(`layout ${index}: the first key was allowed`);
        if (!claimed) problems.push(`layout ${index}: a blocked frame with the focus was not noticed`);
      }
      got.length = 0;
      if (isZoomed(index)) {
        await send("Emulation.setPageScaleFactor", { pageScaleFactor: random.pick([1.5, 2, 3]) });
        totals.zoomed += 1;
      }
      for (const { x, y } of points) {
        const sent = await attempt(() => driver._dispatchMouseClick(sessionId, x, y, { target }));
        totals.clicks += 1;
        totals[sent ? "sent" : "refused"] += 1;
      }
      // With the focus wherever the clicks left it, and then in a frame.
      for (const focusFirst of [false, true]) {
        if (focusFirst) await focusFrame(sessionId, random.between(0, 3));
        const typed = await attempt(() => driver._dispatchKey(sessionId, "a", 0, { target }));
        totals[typed ? "keysSent" : "keysRefused"] += 1;
      }
      await wait(60);
      if (got.some((entry) => entry.startsWith("blocked/"))) problems.push(`layout ${index}: ${[...new Set(got)]}`);
      if (isZoomed(index)) await send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
      if (hasButton && !isZoomed(index)) {
        got.length = 0;
        // While frames are still loading, a click may be refused.
        let sent = false;
        for (let i = 0; i < 20 && !sent; i += 1) {
          sent = await attempt(() => driver._dispatchMouseClick(sessionId, BUTTON.x, BUTTON.y, { target }));
          if (!sent) await wait(100);
        }
        for (let i = 0; i < 80 && sent && !got.includes("button/click"); i += 1) await wait(25);
        if (!got.includes("button/click")) problems.push(`layout ${index}: the plain button ${sent ? "got nothing" : "was refused"}`);
        totals.buttons += 1;
      }
      totals.layouts += 1;
    }
    // Otherwise the clicks did not really try anything.
    const enough = totals.refused >= LAYOUTS / 2 && totals.sent > LAYOUTS && totals.buttons > LAYOUTS / 3;
    return { totals, problems, enough };
  };

  return { run, serve };
}

module.exports = { createFrameLayouts };

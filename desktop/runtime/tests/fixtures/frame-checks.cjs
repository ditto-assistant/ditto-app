"use strict";

/**
 * Situations with a blocked site inside an ordinary page, for both browsers.
 * `browser` opens pages as a person would, runs scripts in them and sends raw
 * commands past Ditto's own checks.
 */
const SIZE = "position:absolute;border:0";
const FRAMES = ["pay.docs.localhost", "pay.shop.localhost"]; // in the page's process, and in its own

function createFrameChecks({ at }) {
  const got = [];
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const frame = (host, left, top, size) =>
    `<iframe src="${at(host, "/check-pay")}" style="${SIZE};left:${left}px;top:${top}px;width:${size}px;height:${size}px"></iframe>`;
  const pages = {
    "/check-pay": () =>
      `<body style="margin:0"><input style="width:100%;height:100vh"><script>for (const type of ["mousedown", "keydown"]) addEventListener(type, () => fetch("/got-check/" + type), true)</script>`,
    "/check-plain": () => `<body style="margin:0;height:3000px"><button style="${SIZE};width:400px;height:400px">OK</button>`,
  };
  for (const host of FRAMES)
    pages[`/check-${host}`] = () =>
      `<body style="margin:0;height:3000px"><button id="ok" style="${SIZE};left:0;top:0;width:100px;height:100px">OK</button>${frame(host, 150, 150, 120)}${frame(host, 150, 350, 120)}<p style="padding-top:600px">Plain text</p>`;

  const serve = (req, res) => {
    if (req.url.startsWith("/got-check/")) {
      got.push(req.url.slice(11));
      res.end();
      return true;
    }
    const page = pages[req.url]?.();
    if (!page) return false;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><title>Check</title>${page}`);
    return true;
  };

  const run = async ({ driver, browser }) => {
    const results = {};
    const call = (args) => driver.call("computer_browser", args);
    const open = async (page) => {
      await browser.go(at("docs.localhost", page));
      await wait(250);
      got.length = 0;
      const target = await driver._ensureActiveTarget();
      return { target, sessionId: await driver._ensureSession(target.targetId) };
    };
    const outcome = (res) => res.structuredContent.code ?? (res.isError ? res.content[0].text : "ok");

    for (const host of FRAMES) {
      const name = host.split(".")[1];
      // Zoomed in with two fingers, also on a page that is scrolled.
      const zoomed = [];
      const zooms = {
        scale: () => browser.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 }),
        scrolled: async () => {
          await browser.inPage("scrollTo(0, 200)");
          await browser.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
        },
        pinch: () => browser.send("Input.synthesizePinchGesture", { x: 60, y: 60, scaleFactor: 2 }),
      };
      for (const [how, zoom] of Object.entries(zooms)) {
        await open(`/check-${host}`);
        await zoom();
        await wait(150);
        const scale = await browser.inPage("visualViewport.scale");
        if (!(scale > 1.5)) zoomed.push(`${how} did not zoom`);
        for (const [x, y] of [[200, 200], [100, 100], [180, 60], [60, 180], [240, 240]]) await call({ action: "click", x, y });
        await wait(80);
        if (got.length > 0) zoomed.push(`${how}: reached`);
      }
      await browser.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
      results[`${name} zoomed`] = zoomed;

      // The first key, before the page counts as active.
      const { target, sessionId } = await open(`/check-${host}`);
      const listed = await driver._readFrames(target, sessionId);
      const refused = listed.slice(1).filter((item) => driver._frameRefused(item));
      const { blocked } = await driver._frameMap(target, listed, refused);
      const before = await driver._anyHasFocus(target, sessionId, blocked);
      await browser.inPage(`document.querySelector("iframe").focus()`);
      await wait(80);
      results[`${name} focus`] = [before, await driver._anyHasFocus(target, sessionId, blocked)];

      // The blocked site asks the person something.
      await open(`/check-${host}`);
      await browser.inFrame(host, `setTimeout(() => confirm("Private?"), 30)`);
      await wait(250);
      const started = Date.now();
      await driver.inspectTarget("computer_browser", { action: "snapshot" });
      const held = [];
      for (const args of [{ action: "snapshot" }, { action: "screenshot" }, { action: "click", x: 50, y: 50 }, { action: "press", key: "a" }]) {
        const res = await call(args);
        held.push(outcome(res));
        if (/Private|"dialogs"|pay\./.test(JSON.stringify(res))) held.push("told");
      }
      const tabs = await call({ action: "tabs" });
      results[`${name} dialog`] = {
        held: [...new Set(held)],
        tabs: outcome(tabs),
        quick: Date.now() - started < 3_000,
        stillOpen: driver.openDialogs.size > 0,
      };
      await browser.send("Page.handleJavaScriptDialog", { accept: false }).catch(() => {});
      await wait(100);
      results[`${name} afterwards`] = outcome(await call({ action: "snapshot" }));
    }

    // A blocked site that hangs must not hold up the page around it for long.
    await open("/check-pay.shop.localhost");
    await browser.inFrame("pay.shop.localhost", "setTimeout(() => { const end = Date.now() + 7000; while (Date.now() < end); }, 10)");
    await wait(60);
    const asked = Date.now();
    const click = await call({ action: "click", x: 50, y: 50 });
    results.hangs = [outcome(click), Date.now() - asked < 4_500];

    await open("/check-plain");
    await browser.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    results.plain = outcome(await call({ action: "click", x: 90, y: 90 }));
    await browser.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    return results;
  };

  const waiting = "This tab is waiting for the person to answer a dialog. Use another tab.";
  const expected = { hangs: ["denied_locally", true], plain: "ok" };
  for (const name of ["docs", "shop"])
    Object.assign(expected, {
      [`${name} zoomed`]: [],
      [`${name} focus`]: [false, true],
      [`${name} dialog`]: { held: [waiting], tabs: "ok", quick: true, stillOpen: true },
      [`${name} afterwards`]: "ok",
    });
  return { expected, run, serve };
}

module.exports = { createFrameChecks };

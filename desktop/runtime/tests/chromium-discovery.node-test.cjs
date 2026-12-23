"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CHROME_DOWNLOAD_URL,
  discoverChromiumBrowsers,
  findInstalledChromiumBrowsers,
} = require("../src/chromium-discovery.cjs");

test("discoverChromiumBrowsers prefers Google Chrome and lists Brave/Edge/Vivaldi fallbacks on macOS", () => {
  const installed = new Set([
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Vivaldi.app/Contents/MacOS/Vivaldi",
  ]);
  const res = discoverChromiumBrowsers({
    platform: "darwin",
    homeDir: "/Users/tester",
    env: {},
    fileExists: (p) => installed.has(p),
  });
  assert.equal(res.chromeInstalled, true);
  assert.equal(res.recommended?.id, "chrome");
  assert.equal(res.installPrompt.required, false);
  assert.deepEqual(
    res.fallbacks.map((b) => b.id),
    ["edge", "brave", "vivaldi"],
  );
  assert.deepEqual(
    findInstalledChromiumBrowsers({
      platform: "darwin",
      homeDir: "/Users/tester",
      env: {},
      fileExists: (p) => installed.has(p),
    }),
    [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Vivaldi.app/Contents/MacOS/Vivaldi",
    ],
  );
});

test("discoverChromiumBrowsers offers fallback and Chrome recommendation when only Brave/Vivaldi installed", () => {
  const installed = new Set([
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/Applications/Vivaldi.app/Contents/MacOS/Vivaldi",
  ]);
  const res = discoverChromiumBrowsers({
    platform: "darwin",
    homeDir: "/Users/tester",
    env: {},
    fileExists: (p) => installed.has(p),
  });
  assert.equal(res.chromeInstalled, false);
  assert.equal(res.recommended?.id, "brave");
  assert.equal(res.installPrompt.required, false);
  assert.equal(res.installPrompt.downloadUrl, CHROME_DOWNLOAD_URL);
  assert.match(res.installPrompt.message, /Brave Browser/);
});

test("discoverChromiumBrowsers prompts to install Google Chrome when no Chromium browser exists", () => {
  const res = discoverChromiumBrowsers({
    platform: "darwin",
    homeDir: "/Users/tester",
    env: {},
    fileExists: () => false,
  });
  assert.equal(res.chromeInstalled, false);
  assert.equal(res.recommended, null);
  assert.equal(res.all.length, 0);
  assert.equal(res.installPrompt.required, true);
  assert.equal(res.installPrompt.downloadUrl, CHROME_DOWNLOAD_URL);
});

test("discoverChromiumBrowsers honors DITTO_CHROME_BIN override", () => {
  const res = discoverChromiumBrowsers({
    platform: "linux",
    homeDir: "/home/ci",
    env: { DITTO_CHROME_BIN: "/opt/custom/chrome" },
    fileExists: (p) => p === "/opt/custom/chrome",
  });
  assert.equal(res.chromeInstalled, true);
  assert.equal(res.recommended?.binaryPath, "/opt/custom/chrome");
});

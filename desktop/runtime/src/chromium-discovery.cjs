"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CHROME_DOWNLOAD_URL = "https://www.google.com/chrome/";

/**
 * Known Chromium-family browsers in priority order.
 * Google Chrome is primary (full Widevine DRM, Google Sign-In/Sync, Chrome Web
 * Store, 24-48h auto-updates); Edge, Brave, and Vivaldi are supported fallbacks.
 */
function buildCandidateEntries({ platform, env, homeDir }) {
  const entries = [];
  if (env && typeof env.DITTO_CHROME_BIN === "string" && env.DITTO_CHROME_BIN.trim()) {
    entries.push({
      id: "custom",
      name: "Chromium (DITTO_CHROME_BIN)",
      binaryPath: env.DITTO_CHROME_BIN.trim(),
      isPrimary: true,
      isFallback: false,
    });
  }

  if (platform === "darwin") {
    const defs = [
      {
        id: "chrome",
        name: "Google Chrome",
        rel: "Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        isPrimary: true,
        isFallback: false,
      },
      {
        id: "edge",
        name: "Microsoft Edge",
        rel: "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "brave",
        name: "Brave Browser",
        rel: "Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "vivaldi",
        name: "Vivaldi",
        rel: "Applications/Vivaldi.app/Contents/MacOS/Vivaldi",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "chrome-canary",
        name: "Google Chrome Canary",
        rel: "Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "chromium",
        name: "Chromium",
        rel: "Applications/Chromium.app/Contents/MacOS/Chromium",
        isPrimary: false,
        isFallback: true,
      },
    ];
    for (const def of defs) {
      entries.push({
        id: def.id,
        name: def.name,
        binaryPath: `/${def.rel}`,
        isPrimary: def.isPrimary,
        isFallback: def.isFallback,
      });
      entries.push({
        id: def.id,
        name: def.name,
        binaryPath: path.join(homeDir, def.rel),
        isPrimary: def.isPrimary,
        isFallback: def.isFallback,
      });
    }
  } else if (platform === "win32") {
    const roots = [
      env?.LOCALAPPDATA,
      env?.ProgramFiles,
      env?.PROGRAMFILES,
      env?.["ProgramFiles(x86)"],
      env?.["PROGRAMFILES(X86)"],
    ].filter((value) => typeof value === "string" && value.length > 0);
    const defs = [
      {
        id: "chrome",
        name: "Google Chrome",
        rel: path.join("Google", "Chrome", "Application", "chrome.exe"),
        isPrimary: true,
        isFallback: false,
      },
      {
        id: "edge",
        name: "Microsoft Edge",
        rel: path.join("Microsoft", "Edge", "Application", "msedge.exe"),
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "brave",
        name: "Brave Browser",
        rel: path.join("BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "vivaldi",
        name: "Vivaldi",
        rel: path.join("Vivaldi", "Application", "vivaldi.exe"),
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "chrome-canary",
        name: "Google Chrome Canary",
        rel: path.join("Google", "Chrome SxS", "Application", "chrome.exe"),
        isPrimary: false,
        isFallback: true,
      },
      {
        id: "chromium",
        name: "Chromium",
        rel: path.join("Chromium", "Application", "chrome.exe"),
        isPrimary: false,
        isFallback: true,
      },
    ];
    for (const def of defs) {
      for (const root of roots) {
        entries.push({
          id: def.id,
          name: def.name,
          binaryPath: path.join(root, def.rel),
          isPrimary: def.isPrimary,
          isFallback: def.isFallback,
        });
      }
    }
  } else {
    const searchDirs = [
      ...(env?.PATH ? env.PATH.split(path.delimiter).filter(Boolean) : []),
      "/usr/bin",
      "/usr/local/bin",
      "/snap/bin",
    ];
    const defs = [
      { id: "chrome", name: "Google Chrome", bin: "google-chrome", isPrimary: true, isFallback: false },
      { id: "chrome", name: "Google Chrome", bin: "google-chrome-stable", isPrimary: true, isFallback: false },
      { id: "edge", name: "Microsoft Edge", bin: "microsoft-edge", isPrimary: false, isFallback: true },
      { id: "edge", name: "Microsoft Edge", bin: "microsoft-edge-stable", isPrimary: false, isFallback: true },
      { id: "brave", name: "Brave Browser", bin: "brave-browser", isPrimary: false, isFallback: true },
      { id: "vivaldi", name: "Vivaldi", bin: "vivaldi", isPrimary: false, isFallback: true },
      { id: "chromium", name: "Chromium", bin: "chromium", isPrimary: false, isFallback: true },
      { id: "chromium", name: "Chromium", bin: "chromium-browser", isPrimary: false, isFallback: true },
    ];
    for (const def of defs) {
      for (const dir of searchDirs) {
        entries.push({
          id: def.id,
          name: def.name,
          binaryPath: path.join(dir, def.bin),
          isPrimary: def.isPrimary,
          isFallback: def.isFallback,
        });
      }
    }
  }

  return entries;
}

/**
 * Returns installed Chromium-family browser metadata in priority order.
 */
function discoverChromiumBrowsers(deps = {}) {
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const homeDir = deps.homeDir ?? os.homedir();
  const fileExists = deps.fileExists ?? fs.existsSync;

  const candidates = buildCandidateEntries({ platform, env, homeDir });
  const seen = new Set();
  const installed = [];
  for (const entry of candidates) {
    const dedupeKey = platform === "win32" ? entry.binaryPath.toLowerCase() : entry.binaryPath;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    if (fileExists(entry.binaryPath)) {
      installed.push(entry);
    }
  }

  const primary = installed.find((b) => b.isPrimary) || null;
  const fallbacks = installed.filter((b) => !b.isPrimary);
  const recommended = primary || fallbacks[0] || null;
  const chromeInstalled = Boolean(primary);

  let installPrompt;
  if (chromeInstalled) {
    installPrompt = {
      required: false,
      title: "",
      message: "",
      downloadUrl: CHROME_DOWNLOAD_URL,
    };
  } else if (fallbacks.length > 0) {
    const names = [...new Set(fallbacks.map((b) => b.name))].join(", ");
    installPrompt = {
      required: false,
      title: "Google Chrome recommended",
      message: `Google Chrome is not installed. Ditto can use ${names} as a fallback, or you can install Google Chrome for full DRM and Google sign-in parity.`,
      downloadUrl: CHROME_DOWNLOAD_URL,
    };
  } else {
    installPrompt = {
      required: true,
      title: "Install Google Chrome",
      message:
        "Google Chrome (or Brave, Microsoft Edge, or Vivaldi) is required to run Ditto's isolated local browser.",
      downloadUrl: CHROME_DOWNLOAD_URL,
    };
  }

  return {
    chromeInstalled,
    recommended,
    fallbacks,
    all: installed,
    installPrompt,
  };
}

/**
 * Returns installed Chromium-family browser binary paths in priority order.
 * Preserves the exact signature expected by `desktop/googleMessagesBrowser.ts`.
 */
function findInstalledChromiumBrowsers(deps = {}) {
  return discoverChromiumBrowsers(deps).all.map((entry) => entry.binaryPath);
}

module.exports = {
  CHROME_DOWNLOAD_URL,
  discoverChromiumBrowsers,
  findInstalledChromiumBrowsers,
};

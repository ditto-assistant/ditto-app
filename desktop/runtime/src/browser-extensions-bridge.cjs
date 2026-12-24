"use strict";

const path = require("node:path");

const CHROME_EXTENSION_ID_RE = /^[a-p]{32}$/;

const activeChromeDelegateBySession = new WeakMap();
const activeWebStoreBeforeInstallBySession = new WeakMap();
const chromeExtensionsInitBySession = new WeakMap();
const webStoreInitBySession = new WeakMap();
const crxProtocolBoundSessions = new WeakSet();

function loadChromeExtensionsModule(injected) {
  if (injected && typeof injected === "object") {
    return injected;
  }
  return require("electron-chrome-extensions");
}

function loadChromeWebStoreModule(injected) {
  if (injected && typeof injected === "object") {
    return injected;
  }
  return require("electron-chrome-web-store");
}

/**
 * Extracts and validates a 32-character Chrome Web Store extension ID from
 * either a bare ID or a Chrome Web Store URL.
 */
function parseChromeExtensionId(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (CHROME_EXTENSION_ID_RE.test(lower)) {
    return lower;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host !== "chromewebstore.google.com" && host !== "chrome.google.com") {
      return "";
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const candidate = segments[i].toLowerCase();
      if (CHROME_EXTENSION_ID_RE.test(candidate)) {
        return candidate;
      }
    }
  } catch {
    return "";
  }
  return "";
}

/**
 * Attaches `ElectronChromeExtensions` once per Electron `Session`, routing tab
 * and window callbacks through a hot-swappable session delegate so engine
 * swaps reuse the existing session instance without stale runtime references.
 */
function attachChromeExtensionsToSession(
  session,
  delegate = {},
  { uiSessions = [], modulePath = "", chromeExtensionsModule = null, logError = () => {} } = {},
) {
  if (!session) return null;
  activeChromeDelegateBySession.set(session, delegate || {});

  const mod = loadChromeExtensionsModule(chromeExtensionsModule);
  const ElectronChromeExtensions = mod?.ElectronChromeExtensions;
  if (typeof ElectronChromeExtensions !== "function") {
    return null;
  }

  for (const uiSession of uiSessions) {
    if (!uiSession || crxProtocolBoundSessions.has(uiSession)) continue;
    if (typeof ElectronChromeExtensions.handleCRXProtocol === "function") {
      try {
        ElectronChromeExtensions.handleCRXProtocol(uiSession);
        crxProtocolBoundSessions.add(uiSession);
      } catch (err) {
        logError("Failed to bind crx:// protocol for browser toolbar session", err);
      }
    }
  }

  let instance =
    chromeExtensionsInitBySession.get(session) ||
    (typeof ElectronChromeExtensions.fromSession === "function"
      ? ElectronChromeExtensions.fromSession(session)
      : null);

  if (!instance) {
    const opts = {
      session,
      ...(modulePath ? { modulePath } : {}),
      createTab: async (details) => {
        const current = activeChromeDelegateBySession.get(session);
        if (typeof current?.createTab !== "function") {
          throw new Error("No active Ditto Browser runtime available to create extension tab.");
        }
        return current.createTab(details);
      },
      selectTab: (tab, browserWindow) => {
        const current = activeChromeDelegateBySession.get(session);
        current?.selectTab?.(tab, browserWindow);
      },
      removeTab: (tab, browserWindow) => {
        const current = activeChromeDelegateBySession.get(session);
        current?.removeTab?.(tab, browserWindow);
      },
      createWindow: async (details) => {
        const current = activeChromeDelegateBySession.get(session);
        if (typeof current?.createWindow !== "function") {
          throw new Error("No active Ditto Browser runtime available to create extension window.");
        }
        return current.createWindow(details);
      },
      removeWindow: (browserWindow) => {
        const current = activeChromeDelegateBySession.get(session);
        current?.removeWindow?.(browserWindow);
      },
    };
    instance = new ElectronChromeExtensions(opts);
    chromeExtensionsInitBySession.set(session, instance);
  }

  return {
    extensions: instance,
    addTab: (wc, win) => {
      try {
        if (wc && win && typeof instance.addTab === "function") {
          instance.addTab(wc, win);
        }
      } catch (err) {
        logError("Failed to register tab with ElectronChromeExtensions", err);
      }
    },
    selectTab: (wc) => {
      try {
        if (wc && typeof instance.selectTab === "function") {
          instance.selectTab(wc);
        }
      } catch (err) {
        logError("Failed to select tab in ElectronChromeExtensions", err);
      }
    },
    removeTab: (wc) => {
      try {
        if (wc && typeof instance.removeTab === "function") {
          instance.removeTab(wc);
        }
      } catch {
        // Ignore teardown races when WebContents is already destroyed.
      }
    },
    getContextMenuItems: (wc, params) => {
      if (!wc || typeof instance.getContextMenuItems !== "function") return [];
      try {
        return instance.getContextMenuItems(wc, params) || [];
      } catch {
        return [];
      }
    },
    getURLOverrides: () => {
      if (typeof instance.getURLOverrides !== "function") return {};
      try {
        return instance.getURLOverrides() || {};
      } catch {
        return {};
      }
    },
  };
}

/**
 * Attaches `electron-chrome-web-store` once per `Session` so browsing
 * `chromewebstore.google.com` inside Ditto Browser supports "Add to Chrome",
 * persistence in `extensionsPath`, and automatic updates.
 */
function attachChromeWebStoreToSession(
  session,
  {
    extensionsPath = "",
    autoUpdate = true,
    loadExtensions = true,
    minimumManifestVersion = 3,
    beforeInstall = null,
    modulePath = "",
    chromeWebStoreModule = null,
    logError = () => {},
  } = {},
) {
  if (!session) return Promise.resolve(false);
  activeWebStoreBeforeInstallBySession.set(
    session,
    typeof beforeInstall === "function" ? beforeInstall : null,
  );

  const existing = webStoreInitBySession.get(session);
  if (existing) return existing;

  const mod = loadChromeWebStoreModule(chromeWebStoreModule);
  if (typeof mod?.installChromeWebStore !== "function") {
    return Promise.resolve(false);
  }

  const initPromise = Promise.resolve()
    .then(() =>
      mod.installChromeWebStore({
        session,
        ...(extensionsPath ? { extensionsPath: path.resolve(extensionsPath) } : {}),
        ...(modulePath ? { modulePath } : {}),
        autoUpdate: Boolean(autoUpdate),
        loadExtensions: Boolean(loadExtensions),
        minimumManifestVersion,
        beforeInstall: async (details) => {
          const handler = activeWebStoreBeforeInstallBySession.get(session);
          if (typeof handler !== "function") {
            return { action: "allow" };
          }
          const result = await handler(details);
          if (result && typeof result === "object" && (result.action === "allow" || result.action === "deny")) {
            return result;
          }
          return { action: result === true ? "allow" : "deny" };
        },
      }),
    )
    .then(() => true)
    .catch((err) => {
      webStoreInitBySession.delete(session);
      logError("Failed to initialize Chrome Web Store support", err);
      return false;
    });

  webStoreInitBySession.set(session, initPromise);
  return initPromise;
}

async function installWebStoreExtension(
  extensionIdOrUrl,
  {
    session,
    extensionsPath = "",
    loadExtensionOptions = {},
    chromeWebStoreModule = null,
  } = {},
) {
  const id = parseChromeExtensionId(extensionIdOrUrl);
  if (!id) {
    const err = new Error(
      "Invalid Chrome Web Store extension ID or URL (expected a 32-character extension ID or chromewebstore.google.com link).",
    );
    err.code = "invalid_extension_id";
    throw err;
  }
  const mod = loadChromeWebStoreModule(chromeWebStoreModule);
  if (typeof mod?.installExtension !== "function") {
    const err = new Error("Chrome Web Store installer is unavailable in this runtime.");
    err.code = "extensions_unsupported";
    throw err;
  }
  return mod.installExtension(id, {
    ...(session ? { session } : {}),
    ...(extensionsPath ? { extensionsPath: path.resolve(extensionsPath) } : {}),
    ...(loadExtensionOptions && typeof loadExtensionOptions === "object"
      ? { loadExtensionOptions }
      : {}),
  });
}

async function uninstallWebStoreExtension(
  extensionId,
  { session, extensionsPath = "", chromeWebStoreModule = null } = {},
) {
  const id = parseChromeExtensionId(extensionId);
  if (!id) return false;
  const mod = loadChromeWebStoreModule(chromeWebStoreModule);
  if (typeof mod?.uninstallExtension !== "function") return false;
  await mod.uninstallExtension(id, {
    ...(session ? { session } : {}),
    ...(extensionsPath ? { extensionsPath: path.resolve(extensionsPath) } : {}),
  });
  return true;
}

async function updateWebStoreExtensions(session, { chromeWebStoreModule = null } = {}) {
  const mod = loadChromeWebStoreModule(chromeWebStoreModule);
  if (typeof mod?.updateExtensions !== "function") return false;
  await mod.updateExtensions(session);
  return true;
}

module.exports = {
  attachChromeExtensionsToSession,
  attachChromeWebStoreToSession,
  installWebStoreExtension,
  parseChromeExtensionId,
  uninstallWebStoreExtension,
  updateWebStoreExtensions,
};

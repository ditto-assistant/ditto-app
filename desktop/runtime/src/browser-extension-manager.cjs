"use strict";

const fsp = require("node:fs/promises");
const path = require("node:path");
const {
  installWebStoreExtension: bridgeInstallWebStoreExtension,
  parseChromeExtensionId,
  uninstallWebStoreExtension: bridgeUninstallWebStoreExtension,
  updateWebStoreExtensions: bridgeUpdateWebStoreExtensions,
} = require("./browser-extensions-bridge.cjs");

const CHROME_EXTENSION_ID_RE = /^[a-p]{32}$/;
const MAX_MANIFEST_BYTES = 256 * 1024;

function isValidChromeExtensionId(raw) {
  return typeof raw === "string" && CHROME_EXTENSION_ID_RE.test(raw.trim().toLowerCase());
}

function getChromeWebStoreInstallUrl(extensionId) {
  const clean = parseChromeExtensionId(extensionId);
  if (!clean) {
    const err = new Error("Invalid Chrome Web Store extension ID (expected 32 lowercase characters a-p).");
    err.code = "invalid_extension_id";
    throw err;
  }
  return `https://chromewebstore.google.com/detail/${clean}`;
}

async function validateUnpackedExtensionDir(rawDirPath) {
  if (typeof rawDirPath !== "string" || !rawDirPath.trim()) {
    const err = new Error("Extension directory path is required.");
    err.code = "invalid_extension_path";
    throw err;
  }
  const resolved = path.resolve(rawDirPath.trim());
  const dirStat = await fsp.lstat(resolved);
  if (dirStat.isSymbolicLink()) {
    const err = new Error(`Refusing symlinked extension path: ${resolved}`);
    err.code = "symlink_not_allowed";
    throw err;
  }
  if (!dirStat.isDirectory()) {
    const err = new Error("Extension path must be a directory.");
    err.code = "invalid_extension_path";
    throw err;
  }
  const manifestPath = path.join(resolved, "manifest.json");
  const manifestStat = await fsp.lstat(manifestPath);
  if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) {
    const err = new Error("Extension manifest.json must be a regular file.");
    err.code = "invalid_extension_manifest";
    throw err;
  }
  if (manifestStat.size > MAX_MANIFEST_BYTES) {
    const err = new Error("Extension manifest.json exceeds maximum supported size.");
    err.code = "invalid_extension_manifest";
    throw err;
  }
  let manifest;
  try {
    manifest = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
  } catch {
    const err = new Error("Extension manifest.json is not valid JSON.");
    err.code = "invalid_extension_manifest";
    throw err;
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    const err = new Error("Extension manifest.json must be a JSON object.");
    err.code = "invalid_extension_manifest";
    throw err;
  }
  const manifestVersion = Number(manifest.manifest_version);
  if (manifestVersion !== 2 && manifestVersion !== 3) {
    const err = new Error("Extension manifest_version must be 2 or 3.");
    err.code = "invalid_extension_manifest";
    throw err;
  }
  const name = typeof manifest.name === "string" ? manifest.name.trim() : "";
  const version = typeof manifest.version === "string" ? manifest.version.trim() : "";
  if (!name || !version) {
    const err = new Error("Extension manifest.json must declare non-empty name and version.");
    err.code = "invalid_extension_manifest";
    throw err;
  }
  return {
    resolvedDir: resolved,
    manifestVersion,
    name: name.slice(0, 160),
    version: version.slice(0, 64),
    permissions: Array.isArray(manifest.permissions)
      ? manifest.permissions.filter((p) => typeof p === "string").slice(0, 64)
      : [],
  };
}

function summarizeExtension(ext) {
  if (!ext || typeof ext !== "object") return null;
  const id = typeof ext.id === "string" ? ext.id.trim() : "";
  if (!id) return null;
  const manifest = ext.manifest && typeof ext.manifest === "object" ? ext.manifest : {};
  return {
    id,
    name: typeof ext.name === "string" && ext.name.trim()
      ? ext.name.trim()
      : typeof manifest.name === "string"
        ? manifest.name.trim()
        : id,
    version: typeof ext.version === "string" && ext.version.trim()
      ? ext.version.trim()
      : typeof manifest.version === "string"
        ? manifest.version.trim()
        : "",
    manifestVersion: Number(manifest.manifest_version) || 3,
    path: typeof ext.path === "string" ? ext.path : "",
  };
}

/**
 * Manages Chromium extensions loaded into Ditto Browser's isolated Electron
 * partition (`persist:ditto-browser`).
 *
 * Supports both Electron 35+'s `session.extensions` API and legacy
 * `session.loadExtension`/`getAllExtensions`/`removeExtension` methods, plus an
 * optional `electron-chrome-extensions` adapter hook when present.
 */
class BrowserExtensionManager {
  constructor({
    getSession,
    getExtensionsDir = null,
    createChromeExtensionsAdapter = null,
    chromeWebStoreModule = null,
    logError = () => {},
  } = {}) {
    if (typeof getSession !== "function") {
      throw new Error("BrowserExtensionManager requires a getSession() callback.");
    }
    this.getSession = getSession;
    this.getExtensionsDir = typeof getExtensionsDir === "function" ? getExtensionsDir : null;
    this.createChromeExtensionsAdapter =
      typeof createChromeExtensionsAdapter === "function" ? createChromeExtensionsAdapter : null;
    this.chromeWebStoreModule = chromeWebStoreModule || null;
    this.logError = typeof logError === "function" ? logError : () => {};
    this._chromeExtensionsAdapter = null;
  }

  _resolveExtensionsDir() {
    const raw = typeof this.getExtensionsDir === "function" ? this.getExtensionsDir() : "";
    return typeof raw === "string" && raw.trim() ? path.resolve(raw.trim()) : "";
  }

  _extensionApi(session) {
    if (!session) return null;
    if (session.extensions && typeof session.extensions === "object") {
      return session.extensions;
    }
    return session;
  }

  ensureChromeExtensionsAttached() {
    const sess = this.getSession();
    if (!sess) return false;
    if (this._chromeExtensionsAdapter) return true;
    if (!this.createChromeExtensionsAdapter) return false;
    try {
      this._chromeExtensionsAdapter = this.createChromeExtensionsAdapter(sess);
      return Boolean(this._chromeExtensionsAdapter);
    } catch (err) {
      this.logError("Failed to initialize electron-chrome-extensions adapter", err);
      return false;
    }
  }

  listExtensions() {
    const sess = this.getSession();
    const api = this._extensionApi(sess);
    if (!api || typeof api.getAllExtensions !== "function") {
      return [];
    }
    const raw = api.getAllExtensions();
    if (!Array.isArray(raw)) return [];
    return raw.map(summarizeExtension).filter(Boolean);
  }

  async loadUnpackedExtension(dirPath, { allowFileAccess = false } = {}) {
    const validated = await validateUnpackedExtensionDir(dirPath);
    const sess = this.getSession();
    const api = this._extensionApi(sess);
    if (!api || typeof api.loadExtension !== "function") {
      const err = new Error("Active browser runtime does not expose Electron extension loading.");
      err.code = "extensions_unsupported";
      throw err;
    }
    this.ensureChromeExtensionsAttached();
    const loaded = await api.loadExtension(validated.resolvedDir, {
      allowFileAccess: Boolean(allowFileAccess),
    });
    const summary = summarizeExtension(loaded) || {
      id: "",
      name: validated.name,
      version: validated.version,
      manifestVersion: validated.manifestVersion,
      path: validated.resolvedDir,
    };
    return {
      ...summary,
      permissions: validated.permissions,
    };
  }

  async installWebStoreExtension(extensionIdOrUrl, { allowFileAccess = false } = {}) {
    const cleanId = parseChromeExtensionId(extensionIdOrUrl);
    if (!cleanId) {
      const err = new Error(
        "Invalid Chrome Web Store extension ID or URL (expected a 32-character extension ID or chromewebstore.google.com link).",
      );
      err.code = "invalid_extension_id";
      throw err;
    }
    const sess = this.getSession();
    if (!sess) {
      const err = new Error("Active browser runtime does not expose an Electron session for extensions.");
      err.code = "extensions_unsupported";
      throw err;
    }
    this.ensureChromeExtensionsAttached();
    const extensionsPath = this._resolveExtensionsDir();
    const installed = await bridgeInstallWebStoreExtension(cleanId, {
      session: sess,
      extensionsPath,
      loadExtensionOptions: { allowFileAccess: Boolean(allowFileAccess) },
      chromeWebStoreModule: this.chromeWebStoreModule,
    });
    const summary = summarizeExtension(installed);
    if (summary) return summary;
    const found = this.listExtensions().find((ext) => ext.id === cleanId);
    return (
      found || {
        id: cleanId,
        name: cleanId,
        version: "",
        manifestVersion: 3,
        path: extensionsPath ? path.join(extensionsPath, cleanId) : "",
      }
    );
  }

  async updateWebStoreExtensions() {
    const sess = this.getSession();
    if (!sess) return false;
    return bridgeUpdateWebStoreExtensions(sess, {
      chromeWebStoreModule: this.chromeWebStoreModule,
    });
  }

  async removeExtension(extensionId) {
    const cleanId = typeof extensionId === "string" ? extensionId.trim() : "";
    if (!cleanId) {
      const err = new Error("extensionId is required.");
      err.code = "invalid_extension_id";
      throw err;
    }
    const sess = this.getSession();
    const api = this._extensionApi(sess);
    if (!api || typeof api.removeExtension !== "function") {
      const err = new Error("Active browser runtime does not expose Electron extension removal.");
      err.code = "extensions_unsupported";
      throw err;
    }
    const extensionsPath = this._resolveExtensionsDir();
    let uninstalledFromStore = false;
    if (extensionsPath && parseChromeExtensionId(cleanId)) {
      try {
        uninstalledFromStore = await bridgeUninstallWebStoreExtension(cleanId, {
          session: sess,
          extensionsPath,
          chromeWebStoreModule: this.chromeWebStoreModule,
        });
      } catch (err) {
        this.logError("Failed to uninstall extension via Chrome Web Store helper; falling back to session removal", err);
      }
    }
    const stillLoaded =
      typeof api.getExtension === "function"
        ? Boolean(api.getExtension(cleanId))
        : !uninstalledFromStore;
    if (stillLoaded) {
      await api.removeExtension(cleanId);
    }
    return { removed: true, id: cleanId };
  }
}

module.exports = {
  BrowserExtensionManager,
  getChromeWebStoreInstallUrl,
  isValidChromeExtensionId,
  parseChromeExtensionId,
  validateUnpackedExtensionDir,
};

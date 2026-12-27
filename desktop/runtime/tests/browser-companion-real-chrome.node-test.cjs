"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { CdpPipeClient } = require("../src/cdp-pipe.cjs");
const { BrowserCompanionBridge } = require("../src/browser-companion-bridge.cjs");
const { ComputerLocalPolicy } = require("../src/computer-local-policy.cjs");
const { LocalBrowserDriver } = require("../src/local-browser-driver.cjs");
const { DISALLOWED_KEY_RE } = require("../src/browser-companion-protocol.cjs");

/**
 * Finds a Chrome for Testing binary (which still honors `--load-extension` for
 * automated extension QA, unlike branded Google Chrome 137+).
 */
function findChromeForTestingBinary() {
  if (process.env.CHROME_FOR_TESTING_BIN && fs.existsSync(process.env.CHROME_FOR_TESTING_BIN)) {
    return process.env.CHROME_FOR_TESTING_BIN;
  }
  const cacheDir = path.join(os.homedir(), "Library", "Caches", "ms-playwright");
  if (!fs.existsSync(cacheDir)) return "";
  const entries = fs
    .readdirSync(cacheDir)
    .filter((name) => name.startsWith("chromium-"))
    .sort()
    .reverse();
  for (const dir of entries) {
    for (const arch of ["chrome-mac-arm64", "chrome-mac-x64"]) {
      const candidate = path.join(
        cacheDir,
        dir,
        arch,
        "Google Chrome for Testing.app",
        "Contents",
        "MacOS",
        "Google Chrome for Testing",
      );
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return "";
}

/**
 * Generates an ephemeral in-memory RSA public key (never committed) and computes
 * the deterministic 32-character Chrome extension ID (SHA-256 first 16 bytes -> a..p).
 */
function generateEphemeralExtensionKeyAndId() {
  const { publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const der = publicKey.export({ type: "spki", format: "der" });
  const hash = crypto.createHash("sha256").update(der).digest();
  let id = "";
  for (let i = 0; i < 16; i += 1) {
    const byte = hash[i];
    id += String.fromCharCode(97 + ((byte >> 4) & 0x0f));
    id += String.fromCharCode(97 + (byte & 0x0f));
  }
  return {
    keyBase64: der.toString("base64"),
    extensionId: id,
  };
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

async function waitForCondition(fn, timeoutMs = 10_000, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(
    `Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ""}`,
  );
}

const CFT_BIN = findChromeForTestingBinary();

test(
  "real Chrome for Testing E2E: side panel, Native Messaging round-trip, Take over / Hand back / STOP, tab group, allowed_origins rejection, and zero secret leak",
  { skip: !CFT_BIN && "Chrome for Testing binary not found in ms-playwright cache" },
  async (t) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-cft-p4d-"));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

    const profileDir = path.join(tmpDir, "ditto-profile");
    const userDataDir = path.join(tmpDir, "desktop-data");
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });

    // Local mock P3 backend control server to prove Desktop calls the P3 control endpoints.
    const backendControlCalls = [];
    const backendSrv = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => {
        body += c.toString("utf8");
      });
      req.on("end", () => {
        backendControlCalls.push({
          method: req.method,
          url: req.url,
          body: body ? JSON.parse(body) : {},
        });
        const state = req.url.endsWith("/take-over") ? "human" : "agent";
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ computerId: "host:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", state }));
      });
    });
    backendSrv.listen(0, "127.0.0.1");
    await once(backendSrv, "listening");
    const backendBase = `http://127.0.0.1:${backendSrv.address().port}`;
    t.after(() => new Promise((r) => backendSrv.close(r)));

    // Local web page with sensitive cookie + page text (must NEVER cross Native Messaging).
    const SECRET_COOKIE_VALUE = "ditto_qa_super_secret_cookie_998877";
    const SECRET_PAGE_BODY = "TOP_SECRET_BANK_BALANCE_987654321";
    const pageSrv = http.createServer((_req, res) => {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Set-Cookie": `qa_session=${SECRET_COOKIE_VALUE}; Path=/; HttpOnly`,
      });
      res.end(
        `<!doctype html><html><head><title>QA Page</title></head><body><p>${SECRET_PAGE_BODY}</p></body></html>`,
      );
    });
    pageSrv.listen(0, "127.0.0.1");
    await once(pageSrv, "listening");
    const pageUrl = `http://127.0.0.1:${pageSrv.address().port}/`;
    t.after(() => new Promise((r) => pageSrv.close(r)));

    // 1. Prepare unpacked copy of extensions/ditto-companion/ with ephemeral test-only public key.
    const repoRoot = path.resolve(__dirname, "../../..");
    const extCompanionDir = path.join(tmpDir, "ext-companion");
    copyDirRecursive(path.join(repoRoot, "extensions/ditto-companion"), extCompanionDir);
    const companionKey = generateEphemeralExtensionKeyAndId();
    const companionManifestPath = path.join(extCompanionDir, "manifest.json");
    const companionManifest = JSON.parse(fs.readFileSync(companionManifestPath, "utf8"));
    companionManifest.key = companionKey.keyBase64;
    fs.writeFileSync(companionManifestPath, JSON.stringify(companionManifest, null, 2));

    // 2. Prepare a SECOND rogue extension with a DIFFERENT ID to prove allowed_origins rejects it.
    const extRogueDir = path.join(tmpDir, "ext-rogue");
    fs.mkdirSync(extRogueDir, { recursive: true });
    const rogueKey = generateEphemeralExtensionKeyAndId();
    assert.notEqual(companionKey.extensionId, rogueKey.extensionId);
    fs.writeFileSync(
      path.join(extRogueDir, "manifest.json"),
      JSON.stringify(
        {
          manifest_version: 3,
          name: "Rogue Extension Probe",
          version: "0.1.0",
          key: rogueKey.keyBase64,
          permissions: ["nativeMessaging"],
        },
        null,
        2,
      ),
    );
    fs.writeFileSync(
      path.join(extRogueDir, "probe.html"),
      `<!doctype html><html><body><div id="result">pending</div><script src="probe.js"></script></body></html>`,
    );
    fs.writeFileSync(
      path.join(extRogueDir, "probe.js"),
      `
      const el = document.getElementById("result");
      try {
        const port = chrome.runtime.connectNative("ai.omniaura.ditto.companion");
        port.onMessage.addListener((m) => {
          el.textContent = "UNEXPECTED_MESSAGE:" + JSON.stringify(m);
        });
        port.onDisconnect.addListener(() => {
          el.textContent = "DISCONNECTED:" + (chrome.runtime.lastError?.message || "no_error");
        });
      } catch (err) {
        el.textContent = "THREW:" + String(err);
      }
      `,
    );

    // 3. Set up policy, runtime facade, LocalBrowserDriver, and BrowserCompanionBridge.
    const policy = new ComputerLocalPolicy({ userDataDir });
    policy.setBrowserControlEnabled(true);
    let cdpClient = null;
    const runtimeFacade = {
      getProfileDir: () => profileDir,
      isRunning: () => Boolean(cdpClient && !cdpClient.isClosed),
      registerExtensionBridge: () => {},
      sendCdp: (method, params, opts) => cdpClient.send(method, params, opts),
      onCdpEvent: (method, fn) => cdpClient.onEvent(method, fn),
      stopAutomation: async () => {},
      discoverBrowsers: () => ({ recommended: { binaryPath: CFT_BIN, name: "Chrome for Testing" } }),
    };
    const driver = new LocalBrowserDriver({ runtime: runtimeFacade, localPolicy: policy, autoLaunch: false });

    const observedWireMessages = [];
    const bridge = new BrowserCompanionBridge({
      runtime: runtimeFacade,
      driver,
      localPolicy: policy,
      userDataDir,
      execPath: process.execPath,
      isElectron: false,
      // The published ID outranks a custom one, so status() would look for the wrong origin.
      publishedExtensionId: "",
      onControlAction: async (action, params) => {
        const res = await fetch(
          `${backendBase}/api/v5/computers/host%3Aaaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/control/${action}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(params || {}),
          },
        );
        const data = await res.json();
        return { ok: res.ok, localOnly: false, state: data.state };
      },
      onLocalStop: async (reason) => {
        policy.stop(reason);
        await driver.stopAutomation(reason);
      },
    });
    t.after(() => bridge.close());

    // Capture every message entering/leaving the bridge to verify zero secret/content leakage.
    const origHandleLine = bridge._handleClientLine.bind(bridge);
    bridge._handleClientLine = async (client, line) => {
      observedWireMessages.push({ dir: "in", raw: line });
      return origHandleLine(client, line);
    };
    const origSendClient = bridge._sendToClient.bind(bridge);
    bridge._sendToClient = (client, msg) => {
      observedWireMessages.push({ dir: "out", raw: JSON.stringify(msg) });
      return origSendClient(client, msg);
    };
    const origBroadcast = bridge._broadcastState.bind(bridge);
    bridge._broadcastState = () => {
      observedWireMessages.push({
        dir: "broadcast",
        raw: JSON.stringify(bridge.buildStateSnapshot()),
      });
      return origBroadcast();
    };

    // Register Native Messaging host strictly for companionKey.extensionId inside synthetic profile.
    const regStatus = await bridge.registerNativeHost(companionKey.extensionId);
    assert.equal(regStatus.nativeHostRegistered, true);
    assert.deepEqual(regStatus.allowedOrigins, [
      `chrome-extension://${companionKey.extensionId}/`,
    ]);
    bridge.updateRelayStatus({
      connected: true,
      computerId: "host:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    });

    // 4. Launch real Chrome for Testing in the synthetic profile over --remote-debugging-pipe.
    const chromeChild = spawn(
      CFT_BIN,
      [
        `--user-data-dir=${profileDir}`,
        "--remote-debugging-pipe",
        "--headless=new",
        "--no-first-run",
        "--no-default-browser-check",
        `--disable-extensions-except=${extCompanionDir},${extRogueDir}`,
        `--load-extension=${extCompanionDir},${extRogueDir}`,
        pageUrl,
      ],
      {
        stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
      },
    );
    t.after(async () => {
      if (cdpClient && !cdpClient.isClosed) {
        await cdpClient.send("Browser.close").catch(() => {});
        cdpClient.close("test_end");
      }
      if (chromeChild.exitCode === null) {
        chromeChild.kill("SIGKILL");
      }
    });

    cdpClient = new CdpPipeClient(chromeChild.stdio[3], chromeChild.stdio[4]);
    await cdpClient.send("Browser.getVersion", {}, { timeoutMs: 15_000 });

    // 5. Wait for Chrome to spawn the registered Native Messaging host and connect to Desktop's bridge!
    await waitForCondition(
      () => bridge.status().bridgeConnected === true,
      15_000,
      "Ditto Companion extension connecting over real Chrome Native Messaging",
    );

    // 6. Open the Companion sidepanel.html page in Chrome for Testing and attach CDP to drive its UI.
    const sidePanelUrl = `chrome-extension://${companionKey.extensionId}/sidepanel.html`;
    const createdPanel = await cdpClient.send("Target.createTarget", { url: sidePanelUrl });
    const panelAttached = await cdpClient.send("Target.attachToTarget", {
      targetId: createdPanel.targetId,
      flatten: true,
    });
    const panelSession = panelAttached.sessionId;
    await cdpClient.send("Runtime.enable", {}, { sessionId: panelSession });

    const evalPanel = async (expr) => {
      const res = await cdpClient.send(
        "Runtime.evaluate",
        { expression: expr, returnByValue: true, awaitPromise: true },
        { sessionId: panelSession },
      );
      if (res?.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      }
      return res?.result?.value;
    };

    // Verify iframe points to https://app.heyditto.ai/?surface=chrome-sidepanel and native status renders.
    const panelInfo = await waitForCondition(async () => {
      const info = await evalPanel(`(() => {
        const frame = document.querySelector('[data-testid="companion-chat-iframe"]');
        const label = document.querySelector('[data-testid="companion-status-label"]')?.textContent?.trim() || "";
        return frame && label && !label.includes("Connecting") ? { src: frame.getAttribute("src"), label } : null;
      })()`);
      return info;
    }, 10_000, "sidepanel initial render");
    assert.equal(panelInfo.src, "https://app.heyditto.ai/?surface=chrome-sidepanel");
    assert.equal(panelInfo.label, "Ditto ready");

    // 7. Simulate agent driving tab 0 -> verify side panel status, Take over button, AND real Chrome tabGroups!
    bridge.updateDriverActivity({ driving: true, activeTabIndices: [0], taskLabel: "Flight search" });
    const drivingState = await waitForCondition(async () => {
      const st = await evalPanel(`(async () => {
        const label = document.querySelector('[data-testid="companion-status-label"]')?.textContent?.trim() || "";
        const takeOverHidden = document.querySelector('[data-testid="companion-take-over"]')?.classList.contains("hidden");
        const groups = await chrome.tabGroups.query({});
        const dittoGroup = groups.find((g) => g.title && g.title.startsWith("Ditto"));
        if (label.includes("Flight search") && takeOverHidden === false && dittoGroup) {
          return { label, groupTitle: dittoGroup.title, groupColor: dittoGroup.color };
        }
        return null;
      })()`);
      return st;
    }, 10_000, "agent driving indicator & Ditto tab group");
    assert.equal(drivingState.groupTitle, "Ditto · Flight search");
    assert.equal(drivingState.groupColor, "cyan");

    // 8. Click "Take over" in the real side panel -> proves full round-trip through Chrome Native Messaging -> P3 endpoint!
    await evalPanel(`document.querySelector('[data-testid="companion-take-over"]').click()`);
    const afterTakeOver = await waitForCondition(async () => {
      const st = await evalPanel(`(() => {
        const label = document.querySelector('[data-testid="companion-status-label"]')?.textContent?.trim() || "";
        const handBackHidden = document.querySelector('[data-testid="companion-hand-back"]')?.classList.contains("hidden");
        return label === "You have control" && handBackHidden === false ? { label } : null;
      })()`);
      return st;
    }, 10_000, "Take over state update");
    assert.equal(afterTakeOver.label, "You have control");
    assert.equal(driver.isHumanControlActive(), true);
    assert.equal(backendControlCalls.length, 1);
    assert.match(backendControlCalls[0].url, /\/control\/take-over$/);

    // 9. Click "Hand back" in the real side panel -> proves round-trip to P3 hand-back endpoint!
    await evalPanel(`document.querySelector('[data-testid="companion-hand-back"]').click()`);
    const afterHandBack = await waitForCondition(async () => {
      const st = await evalPanel(`(() => {
        const label = document.querySelector('[data-testid="companion-status-label"]')?.textContent?.trim() || "";
        return label === "Ditto ready" ? { label } : null;
      })()`);
      return st;
    }, 10_000, "Hand back state update");
    assert.equal(afterHandBack.label, "Ditto ready");
    assert.equal(driver.isHumanControlActive(), false);
    assert.equal(backendControlCalls.length, 2);
    assert.match(backendControlCalls[1].url, /\/control\/hand-back$/);

    // 10. Click "STOP" in the real side panel -> proves Mac-local kill switch!
    await evalPanel(`document.querySelector('[data-testid="companion-stop"]').click()`);
    const afterStop = await waitForCondition(async () => {
      const st = await evalPanel(`(() => {
        const label = document.querySelector('[data-testid="companion-status-label"]')?.textContent?.trim() || "";
        const handBackHidden = document.querySelector('[data-testid="companion-hand-back"]')?.classList.contains("hidden");
        return label === "STOPPED on this Mac" && handBackHidden === true ? { label } : null;
      })()`);
      return st;
    }, 10_000, "STOP state update");
    assert.equal(afterStop.label, "STOPPED on this Mac");
    assert.equal(policy.status().localStopped, true);

    // 11. NEGATIVE SECURITY PROOF: Rogue extension (different ID) attempts connectNative -> MUST be rejected by Chrome allowed_origins!
    const rogueProbeUrl = `chrome-extension://${rogueKey.extensionId}/probe.html`;
    const createdRogue = await cdpClient.send("Target.createTarget", { url: rogueProbeUrl });
    const rogueAttached = await cdpClient.send("Target.attachToTarget", {
      targetId: createdRogue.targetId,
      flatten: true,
    });
    const rogueSession = rogueAttached.sessionId;
    await cdpClient.send("Runtime.enable", {}, { sessionId: rogueSession });

    const rogueResult = await waitForCondition(async () => {
      const res = await cdpClient.send(
        "Runtime.evaluate",
        {
          expression: `document.getElementById("result")?.textContent || ""`,
          returnByValue: true,
        },
        { sessionId: rogueSession },
      );
      const text = res?.result?.value || "";
      return text && text !== "pending" ? text : null;
    }, 10_000, "rogue extension native messaging rejection");

    assert.match(
      rogueResult,
      /^DISCONNECTED:.*(forbidden|not allowed|Access to the specified native messaging host is forbidden)/i,
      `Rogue extension must be rejected by allowed_origins, got: ${rogueResult}`,
    );
    assert.equal(
      observedWireMessages.some((m) => m.raw.includes(rogueKey.extensionId)),
      false,
      "Rogue extension must never reach Desktop bridge",
    );

    // 12. ZERO-LEAK PROOF: No cookie, page body, or disallowed key ever crossed Native Messaging.
    assert.ok(observedWireMessages.length >= 6, "expected multiple real native messages captured");
    for (const entry of observedWireMessages) {
      assert.equal(
        entry.raw.includes(SECRET_COOKIE_VALUE),
        false,
        "Cookie value must never cross native messaging",
      );
      assert.equal(
        entry.raw.includes(SECRET_PAGE_BODY),
        false,
        "Page content must never cross native messaging",
      );
      assert.equal(
        entry.raw.includes("qa_session"),
        false,
        "Cookie name must never cross native messaging",
      );
      const parsed = JSON.parse(entry.raw);
      if (parsed.type !== "bridge.auth") {
        for (const k of Object.keys(parsed)) {
          assert.equal(DISALLOWED_KEY_RE.test(k), false, `Disallowed key crossed wire: ${k}`);
        }
      }
    }
  },
);

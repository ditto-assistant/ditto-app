const assert = require("node:assert/strict");
const test = require("node:test");
const Module = require("node:module");

test("DesktopBrowser installs deny-by-default permission handlers on its session (P1-2)", () => {
  const originalLoad = Module._load;
  const fakeSession = {
    checkHandler: null,
    requestHandler: null,
    displayHandler: null,
    deviceHandler: null,
    usbHandler: null,
    setPermissionCheckHandler(fn) {
      this.checkHandler = fn;
    },
    setPermissionRequestHandler(fn) {
      this.requestHandler = fn;
    },
    setDisplayMediaRequestHandler(fn) {
      this.displayHandler = fn;
    },
    setDevicePermissionHandler(fn) {
      this.deviceHandler = fn;
    },
    setUSBProtectedClassesHandler(fn) {
      this.usbHandler = fn;
    },
  };
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "electron") {
      return {
        WebContentsView: class FakeWebContentsView {
          constructor() {
            this.webContents = {
              session: fakeSession,
              setWindowOpenHandler() {},
              on() {},
            };
          }
        },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve("../src/browser.cjs")];
    const { DesktopBrowser } = require("../src/browser.cjs");
    const browser = new DesktopBrowser({}, () => {}, "persist:ditto-browser-test");
    browser.ensure();

    assert.equal(typeof fakeSession.checkHandler, "function");
    assert.equal(fakeSession.checkHandler({}, "media", "https://evil.example"), false);
    assert.equal(fakeSession.checkHandler({}, "clipboard-read", "https://evil.example"), false);
    assert.equal(fakeSession.checkHandler({}, "geolocation", "https://evil.example"), false);

    assert.equal(typeof fakeSession.requestHandler, "function");
    let granted = true;
    fakeSession.requestHandler({}, "media", (allow) => {
      granted = allow;
    });
    assert.equal(granted, false);

    assert.equal(typeof fakeSession.displayHandler, "function");
    let displayResult = null;
    fakeSession.displayHandler({}, (res) => {
      displayResult = res;
    });
    assert.deepEqual(displayResult, {});

    assert.equal(typeof fakeSession.deviceHandler, "function");
    assert.equal(fakeSession.deviceHandler({}), false);

    assert.equal(typeof fakeSession.usbHandler, "function");
    assert.deepEqual(fakeSession.usbHandler({}), []);
  } finally {
    Module._load = originalLoad;
  }
});

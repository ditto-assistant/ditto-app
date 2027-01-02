const { dispatchLivePointer } = require("./live-pointer.cjs");
const WebSocket = require("ws");
const { isBrowserToolName } = require("./local-browser-driver.cjs");
const { errorResult, isVideoToolName } = require("./video-service.cjs");

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const CLOSE_CODE_REVOKED = 4403;
const CLOSE_CODE_DISABLED = 4408;
const CLOSE_CODE_REPLACED = 4409;
// Concurrent frames one relay handles before answering extras as busy.
const MAX_PENDING_FRAMES = 8;

// Only native OS input tools reset macOS CGEventSourceSecondsSinceLastEventType.
// Read-only observe calls and renderer-scoped CDP browser calls must NOT suppress
// physical local input detection (DITTO-3577 idle-baseline fix).
const NATIVE_SYNTHETIC_INPUT_TOOLS = new Set([
  "computer_click",
  "computer_double_click",
  "computer_right_click",
  "computer_drag",
  "computer_drag_cursor",
  "computer_move_cursor",
  "computer_type_text",
  "computer_type_text_chars",
  "computer_press_key",
  "computer_hotkey",
  "computer_set_value",
  "computer_scroll",
  "computer_zoom",
  "computer_page",
]);

// Turn session used when the native helper is off but another local tool set
// (browser control or Video Studio) keeps the relay up.
function nativeHelperDisabledSession() {
  return {
    tools: [],
    call: async () => {
      const err = new Error("Native Computer Use helper is not enabled.");
      err.code = "native_helper_disabled";
      throw err;
    },
    close: () => {},
  };
}

class ComputerRelay {
  constructor({
    service,
    browserDriver = null,
    apiBase,
    onChange = () => {},
    WebSocketImpl = WebSocket,
    uid = "",
    hostId = "",
    deviceId = "",
    keyAlg = "",
    publicKey = "",
    signChallenge = null,
    onRevoked = () => {},
    liveStream = null,
    videoService = null,
  }) {
    this.service = service;
    this.browserDriver = browserDriver || null;
    this.apiBase = apiBase;
    this.onChange = onChange;
    this.WebSocket = WebSocketImpl;
    this.uid = uid;
    this.hostId = hostId;
    this.deviceId = deviceId;
    this.keyAlg = keyAlg;
    this.publicKey = publicKey;
    this.signChallenge = typeof signChallenge === "function" ? signChallenge : null;
    this.onRevoked = typeof onRevoked === "function" ? onRevoked : () => {};
    this.liveStream = liveStream || null;
    // Video Studio tools ride this relay (video_* names); see
    // docs/architecture/video-studio-bridge.md.
    this.videoService = videoService || null;
    this.sessions = new Map();
    this.opening = new Map();
    // Cancelled startups consume capacity until their helper creation settles.
    this.creating = new Set();
    this.pending = new Set();
    this.completed = new Set();
    this.leaseID = "";
    this.computerId = hostId ? `host:${hostId}` : "";
    this.connecting = false;
    this.revoked = false;
    this.replaced = false;
    this.disabled = false;
    this.authFailed = false;
    this.detail = "Cloud chats are disconnected.";
  }
  _localPolicy() {
    return (
      this.service?.localPolicy ||
      this.browserDriver?.localPolicy ||
      this.videoService?.localPolicy ||
      null
    );
  }
  // The relay serves a Mac where Computer Use, local browser control or Video
  // Studio is on.
  _isEnabled() {
    return Boolean(
      this.service?.enabled || this.browserDriver?.enabled || this.videoService?.enabled,
    );
  }
  status() {
    return {
      connected: Boolean(this.leaseID),
      connecting: this.connecting,
      leaseID: this.leaseID,
      hostId: this.hostId,
      computerId: this.computerId,
      revoked: this.revoked,
      replaced: this.replaced,
      disabled: this.disabled,
      authFailed: this.authFailed,
      detail: this.detail,
    };
  }
  stop(detail = "Cloud chats are disconnected.", flags = null) {
    this.detail = detail;
    this.leaseID = "";
    this.connecting = false;
    if (flags) {
      if (typeof flags.revoked === "boolean") this.revoked = flags.revoked;
      if (typeof flags.replaced === "boolean") this.replaced = flags.replaced;
      if (typeof flags.disabled === "boolean") this.disabled = flags.disabled;
      if (typeof flags.authFailed === "boolean") this.authFailed = flags.authFailed;
    }
    clearInterval(this.heartbeat);
    const socket = this.socket;
    this.socket = null;
    socket?.terminate();
    this.liveStream?.stopAll("relay_stopped");
    // A reconnect, a host re-link (keepJobs) or a replacement by a newer
    // connection (close code 4409) keeps Video Studio jobs running: the shared
    // VideoService outlives this relay. Any other stop cancels them.
    if (!flags?.connecting && !flags?.keepJobs && flags?.replaced !== true) {
      this.videoService?.cancelAll("relay_stopped");
    }
    if (this.browserDriver && typeof this.browserDriver.stopAutomation === "function") {
      const shouldStop =
        (flags?.replaced !== true && flags?.connecting !== true) ||
        Boolean(flags?.revoked || flags?.disabled) ||
        Boolean(this._localPolicy()?.status().localStopped);
      if (shouldStop) {
        void Promise.resolve(this.browserDriver.stopAutomation(detail)).catch(() => {});
      }
    }
    for (const session of this.sessions.values()) session.close();
    this.sessions.clear();
    this.opening.clear();
    this.pending.clear();
    this.completed.clear();
    this.onChange(this.status());
  }
  sendFrame(payload) {
    if (!this.socket || this.socket.readyState !== this.WebSocket.OPEN || !this._isEnabled()) {
      return false;
    }
    if (this._localPolicy()?.status().localStopped) {
      return false;
    }
    try {
      this.socket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }
  async link(token) {
    if (this._localPolicy()?.status().localStopped) {
      this.stop("Local computer control is stopped on this Mac.");
      return this.status();
    }
    if (!this._isEnabled()) {
      this.stop();
      return this.status();
    }
    if (
      typeof token !== "string" ||
      token.length < 20 ||
      token.length > 10000 ||
      /[\r\n]/.test(token)
    )
      throw new Error("Sign in with Ditto to connect computer tools.");
    if (this.leaseID && this.socket?.readyState === this.WebSocket.OPEN) return this.status();
    this.stop("Connecting to Ditto cloud...", {
      revoked: false,
      replaced: false,
      disabled: false,
      authFailed: false,
      connecting: true,
    });
    this.connecting = true;
    const url = new URL("/api/v5/desktop/computer/ws", this.apiBase);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new this.WebSocket(url, {
      headers: { Authorization: `Bearer ${token}` },
      maxPayload: 128000,
      handshakeTimeout: 15000,
    });
    this.socket = socket;
    const deviceBound = Boolean(this.hostId || this.deviceId);
    let lastPong = Date.now();
    socket.on("pong", () => {
      lastPong = Date.now();
    });
    this.heartbeat = setInterval(() => {
      if (Date.now() - lastPong > 60000) socket.terminate();
      else if (socket.readyState === this.WebSocket.OPEN) socket.ping();
    }, 20000);
    this.heartbeat.unref();
    return new Promise((resolve, reject) => {
      let ready = false;
      let settled = false;
      const timer = setTimeout(() => {
        socket.terminate();
      }, 15000);
      const finishResolve = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      const disconnected = (code) => {
        clearTimeout(timer);
        const closeCode = typeof code === "number" ? code : 0;
        // A newer link() replaced this socket; that is a local cancellation,
        // not evidence about the backend.
        const current = this.socket === socket;
        if (current) {
          if (closeCode === CLOSE_CODE_REVOKED) {
            this.stop("This Mac was revoked from local computer control.", {
              revoked: true,
            });
            try {
              this.onRevoked(this.uid);
            } catch {
              // Revocation listener failures must not mask disconnect.
            }
          } else if (closeCode === CLOSE_CODE_REPLACED) {
            this.stop("A newer connection from this Mac replaced this relay.", {
              replaced: true,
            });
          } else if (closeCode === CLOSE_CODE_DISABLED) {
            this.stop("Local computer control is disabled for this Mac.", {
              disabled: true,
            });
          } else if (this.authFailed) {
            this.stop("Computer relay device authentication failed.", {
              authFailed: true,
            });
          } else {
            this.stop(
              "Cloud computer tools are disconnected. Local Ditto Code remains available.",
            );
          }
        }
        if (!ready)
          finishReject(
            new Error(
              current
                ? "Cloud computer tools need the updated Ditto backend. Local Ditto Code remains available."
                : "A newer cloud computer link replaced this one.",
            ),
          );
      };
      if (deviceBound) {
        socket.on("open", () => {
          if (this.socket !== socket) return;
          const hello = {
            type: "hello",
            ...(this.hostId ? { hostId: this.hostId } : {}),
            ...(this.deviceId ? { deviceId: this.deviceId } : {}),
            ...(this.keyAlg ? { keyAlg: this.keyAlg } : {}),
            ...(this.publicKey ? { publicKey: this.publicKey } : {}),
          };
          if (socket.readyState === this.WebSocket.OPEN) {
            socket.send(JSON.stringify(hello));
          }
        });
      }
      socket.on("error", () => disconnected(0));
      socket.on("close", (code) => disconnected(code));
      socket.on("message", (data) => {
        if (this.socket !== socket || !this._isEnabled()) return;
        let frame;
        try {
          frame = JSON.parse(data.toString());
          if (!frame || typeof frame !== "object" || Array.isArray(frame))
            throw new Error("Invalid cloud computer frame.");
        } catch {
          socket.terminate();
          return;
        }
        if (!ready) {
          if (frame.type === "auth.challenge") {
            if (
              !this.signChallenge ||
              typeof frame.challenge !== "string" ||
              frame.purpose !== "desktop_computer" ||
              (this.hostId && frame.hostId && frame.hostId !== this.hostId)
            ) {
              this.authFailed = true;
              socket.terminate();
              return;
            }
            void Promise.resolve()
              .then(() => this.signChallenge(this.uid, frame.challenge))
              .then((signature) => {
                if (this.socket !== socket) return;
                if (typeof signature !== "string" || !signature) {
                  this.authFailed = true;
                  socket.terminate();
                  return;
                }
                if (socket.readyState === this.WebSocket.OPEN) {
                  socket.send(JSON.stringify({ type: "auth.response", signature }));
                }
              })
              .catch(() => {
                if (this.socket === socket) {
                  this.authFailed = true;
                  socket.terminate();
                }
              });
            return;
          }
          if (frame.type !== "ready" || !UUID.test(frame.leaseID)) {
            socket.terminate();
            return;
          }
          if (typeof frame.hostId === "string" && UUID.test(frame.hostId)) {
            if (this.hostId && this.hostId !== frame.hostId) {
              this.authFailed = true;
              socket.terminate();
              return;
            }
            this.hostId = frame.hostId;
            this.computerId =
              typeof frame.computerId === "string" && frame.computerId
                ? frame.computerId
                : `host:${frame.hostId}`;
          }
          clearTimeout(timer);
          ready = true;
          this.connecting = false;
          this.leaseID = frame.leaseID;
          this.detail = "Regular Ditto agents are connected to this Mac.";
          if (this.liveStream) {
            this.liveStream.setHostId(this.hostId);
            this.liveStream.syncLocalInputMonitor();
          }
          this.onChange(this.status());
          finishResolve(this.status());
          return;
        }
        void this.handle(socket, frame);
      });
    });
  }
  // One turn session over every local tool set: the computer catalog when
  // Computer Use is on, plus video_* tools when Video Studio is on. video_*
  // calls go to the VideoService; everything else to the Computer Use helper.
  // Browser tools never reach the session (handle() routes them to the
  // LocalBrowserDriver first).
  async createSession() {
    const video = this.videoService?.enabled ? this.videoService.createSession() : null;
    let computer = null;
    // Computer Use failing to start must not hide Video Studio, and must not
    // read as "not enabled" either: its own error answers its calls.
    let computerError = null;
    if (this.service?.enabled) {
      try {
        computer = await this.service.createSession({
          onInput: () => this.liveStream?.physicalInput?.(),
          canAct: (human) => !this.liveStream?.controlState ||
            this.liveStream.controlState === (human ? "human" : "agent"),
        });
      } catch (error) {
        if (!video) throw error;
        computerError = error instanceof Error && error.message ? error.message : String(error);
      }
    }
    computer ??= nativeHelperDisabledSession();
    if (!video) return computer;
    return {
      video,
      tools: [...(computer.tools || []), ...video.tools],
      call: (name, args, human) => {
        if (isVideoToolName(name)) return video.call(name, args);
        if (computerError) {
          const err = new Error(computerError);
          err.code = "computer_startup_failed";
          throw err;
        }
        return computer.call(name, args, human);
      },
      close: () => {
        computer.close();
        video.close();
      },
    };
  }
  handleLiveControlFrame(frame) {
    if (!this.liveStream) return true;
    if (this.hostId && frame.hostId && frame.hostId !== this.hostId) {
      return true;
    }
    switch (frame.type) {
      case "live.start":
        void this.liveStream.startStream({
          streamId: frame.streamId,
          source: frame.source || "screen",
          viewerLabel: frame.viewerLabel || "Phone",
          maxWidth: frame.maxWidth,
          maxHeight: frame.maxHeight,
          quality: frame.quality,
          targetFps: frame.targetFps,
        });
        return true;
      case "live.params":
        this.liveStream.updateParams({
          streamId: frame.streamId,
          maxWidth: frame.maxWidth,
          maxHeight: frame.maxHeight,
          quality: frame.quality,
          targetFps: frame.targetFps,
        });
        return true;
      case "live.ack":
        this.liveStream.ackFrame({
          streamId: frame.streamId,
          seq: frame.seq,
        });
        return true;
      case "live.stop":
        this.liveStream.stopStream(frame.streamId, frame.reason || "viewer_closed", false);
        return true;
      case "control.state":
        this.liveStream.setControlState(frame.state);
        return true;
      default:
        return false;
    }
  }
  // Who is acting comes from the relay frame and this Mac's own control state,
  // as it does for native tools. It never comes from the caller's context.
  _browserCallContext(frame) {
    const raw = frame.params?.context;
    const context = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {};
    delete context.verifiedHumanInput;
    delete context.controlState;
    const liveStream = this.liveStream;
    return Object.defineProperties(context, {
      verifiedHumanInput: { value: frame.params?.humanInput === true, enumerable: true },
      // Read when used: the call may wait in the driver's queue past a hand-back.
      controlState: { get: () => liveStream?.controlState || "agent", enumerable: true },
    });
  }
  async handle(socket, frame) {
    const policy = this._localPolicy();
    if (policy?.status().localStopped) {
      policy.appendLog({
        toolName:
          frame?.method === "call" && typeof frame?.params?.name === "string"
            ? frame.params.name
            : `relay:${String(frame?.method || frame?.type || "frame")}`,
        decision: "refused_locally",
        outcome: "denied",
        code: "local_stopped",
        reason: "Local computer control is stopped on this Mac.",
        isSecureField:
          frame?.method === "call" && isBrowserToolName(frame?.params?.name),
        args:
          frame?.method === "call" && frame?.params?.name !== "computer_browser"
            ? frame?.params?.arguments
            : undefined,
      });
      this.stop("Local computer control is stopped on this Mac.");
      return;
    }
    if (typeof frame.type === "string" && frame.type) {
      if (this.handleLiveControlFrame(frame)) return;
    }
    if (
      !UUID.test(frame.id) ||
      !UUID.test(frame.turnID) ||
      !Number.isFinite(frame.deadline) ||
      frame.deadline * 1000 < Date.now() ||
      this.pending.has(frame.id) ||
      this.completed.has(frame.id)
    )
      return;
    // In device-bound mode, refuse any frame whose hostId does not match this Mac.
    if (this.hostId && frame.hostId !== this.hostId) {
      policy?.appendLog({
        toolName:
          frame?.method === "call" && typeof frame?.params?.name === "string"
            ? frame.params.name
            : `relay:${String(frame?.method || "frame")}`,
        decision: "refused_locally",
        outcome: "blocked",
        code: "host_mismatch",
        reason: "Refused misrouted computer RPC frame for another host.",
      });
      if (socket.readyState === this.WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            id: frame.id,
            error: "Host identity mismatch.",
            errCode: "host_mismatch",
          }),
        );
      }
      return;
    }
    if (this.pending.size >= MAX_PENDING_FRAMES) {
      // Long polls (video_job_status) can hold every slot; answer the extra
      // frame with a retryable error rather than dropping the whole relay,
      // which would close sessions and cancel running video jobs.
      if (socket.readyState === this.WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            id: frame.id,
            error: "This Mac is busy with other computer calls. Try again shortly.",
            errCode: "relay_busy",
            retryable: true,
          }),
        );
      }
      return;
    }
    this.pending.add(frame.id);
    const owner = this.leaseID;
    let result;
    let error;
    try {
      if (frame.method === "open") {
        if (
          this.sessions.has(frame.turnID) ||
          this.opening.has(frame.turnID) ||
          this.sessions.size + this.creating.size >= 4
        )
          throw new Error();
        // Reserve before yielding; Stop or a new lease may replace this reservation.
        const reservation = {};
        this.opening.set(frame.turnID, reservation);
        this.creating.add(reservation);
        try {
          const session = await this.createSession();
          if (
            this.socket !== socket ||
            this.leaseID !== owner ||
            !this._isEnabled() ||
            this.opening.get(frame.turnID) !== reservation
          ) {
            session.close();
            throw new Error();
          }
          this.sessions.set(frame.turnID, session);
          result = { tools: session.tools };
        } finally {
          this.creating.delete(reservation);
          if (this.opening.get(frame.turnID) === reservation) this.opening.delete(frame.turnID);
        }
      } else if (frame.method === "browser_target") {
        if (!this.browserDriver) {
          const err = new Error("Local browser runtime is not configured on this Mac.");
          err.code = "browser_not_configured";
          throw err;
        }
        result = await this.browserDriver.inspectTarget(
          frame.params?.name,
          frame.params?.arguments,
        );
        this.browserDriver.localPolicy?.appendLog?.({
          toolName: "browser_target",
          decision: "granted",
          outcome: "succeeded",
          targetOrigin:
            (result && typeof result.origin === "string" && result.origin) ||
            (result && typeof result.url === "string" && result.url) ||
            "",
          args: { tool: frame.params?.name || "" },
        });
      } else if (frame.method === "call") {
        const toolName = frame.params?.name;
        if (isBrowserToolName(toolName)) {
          if (!this.browserDriver) {
            const err = new Error("Local browser runtime is not configured on this Mac.");
            err.code = "browser_not_configured";
            throw err;
          }
          // Renderer-scoped CDP calls do not trigger macOS synthetic OS idle reset.
          result = await this.browserDriver.call(
            toolName,
            frame.params?.arguments,
            this._browserCallContext(frame),
          );
        } else if (isVideoToolName(toolName)) {
          const session = this.sessions.get(frame.turnID);
          if (!session) throw new Error();
          result = session.video
            ? await session.call(toolName, frame.params?.arguments)
            : errorResult(
                "video_studio_disabled",
                "Video Studio is off on this Mac. Turn it on in Ditto Desktop settings.",
              );
        } else {
          const session = this.sessions.get(frame.turnID);
          if (!session) throw new Error();
          const isSyntheticInput = NATIVE_SYNTHETIC_INPUT_TOOLS.has(toolName);
          let syntheticToken = null;
          let beganSyntheticInput = false;
          if (isSyntheticInput && this.liveStream?.beginSyntheticInput) {
            syntheticToken = this.liveStream.beginSyntheticInput();
            beganSyntheticInput = true;
          }
          let appliedSyntheticInput = true;
          try {
            const args = frame.params?.arguments;
            const human = frame.params?.humanInput === true;
            const caller = { call: (name, input) => session.call(name, input, human) };
            result = args?.liveFrame
              ? await dispatchLivePointer(this.liveStream?.sources.get("screen"), caller, toolName, args)
              : await caller.call(toolName, args);
            appliedSyntheticInput = !(
              result &&
              typeof result === "object" &&
              result.isError === true
            );
          } finally {
            if (beganSyntheticInput) {
              this.liveStream?.endSyntheticInput?.({
                applied: appliedSyntheticInput,
                token: syntheticToken,
              });
            }
          }
        }
      } else if (frame.method === "close") {
        this.opening.delete(frame.turnID);
        this.sessions.get(frame.turnID)?.close();
        this.sessions.delete(frame.turnID);
        result = {};
      } else throw new Error();
    } catch (err) {
      if (err && typeof err === "object" && err.code === "local_stopped") {
        error = "Local computer control is stopped on this Mac.";
      } else if (err && typeof err === "object" && err.code === "browser_not_installed") {
        error = "Local browser is not installed on this Mac.";
      } else if (err && typeof err === "object" && err.code === "browser_not_configured") {
        error = "Local browser runtime is not configured on this Mac.";
      } else if (err && typeof err === "object" && err.code === "browser_control_disabled") {
        error = "Local browser control is not enabled on this Mac.";
      } else if (err && typeof err === "object" && err.code === "browser_not_running") {
        error = "Local browser is not running on this Mac.";
      } else if (err && typeof err === "object" && err.code === "native_helper_disabled") {
        error = "Native Computer Use helper is not enabled.";
      } else if (
        err &&
        typeof err === "object" &&
        err.code === "computer_startup_failed" &&
        typeof err.message === "string" &&
        err.message
      ) {
        // The helper's own startup failure, saved when Video Studio kept the
        // session open; report it rather than a generic disconnect.
        error = err.message;
      } else {
        error = "Computer Use stopped or disconnected.";
      }
    } finally {
      this.pending.delete(frame.id);
      this.completed.add(frame.id);
      if (this.completed.size > 4096) {
        this.stop();
      }
    }
    if (this.socket !== socket || !this._isEnabled() || this.leaseID !== owner) return;
    let response = JSON.stringify({ id: frame.id, result, error });
    if (Buffer.byteLength(response) > 4 * 1024 * 1024)
      response = JSON.stringify({
        id: frame.id,
        error: "Computer Use result is too large. Request a smaller view.",
      });
    if (socket.readyState === this.WebSocket.OPEN) socket.send(response);
  }
}

module.exports = {
  ComputerRelay,
  CLOSE_CODE_REVOKED,
  CLOSE_CODE_DISABLED,
  CLOSE_CODE_REPLACED,
};

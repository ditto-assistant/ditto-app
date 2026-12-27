const os = require("node:os");
const { randomUUID, createHash } = require("node:crypto");
const WebSocket = require("ws");

const RPC_PATH = "/ditto-desktop/v1";
const MAX_FRAME = 65536;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const CLOSE_CODE_REVOKED = 4403;
const VALID_PRESENCES = new Set(["online", "idle", "asleep", "locked"]);

class DesktopDevices {
  constructor({
    apiBase,
    getKey,
    getHostId = () => null,
    saveHostId = () => {},
    getComputerUseCapabilities = () => null,
    getDeviceId = () => "",
    getPublicKey = () => null,
    signChallenge = null,
    onRevoked = () => {},
    version,
    onStatus = () => {},
    maintenance,
    sessionStart = null,
    WebSocketImpl = WebSocket,
    fetchImpl = fetch,
  }) {
    this.apiBase = apiBase;
    this.getKey = getKey;
    this.getHostId = getHostId;
    this.saveHostId = saveHostId;
    this.getComputerUseCapabilities = getComputerUseCapabilities;
    this.getDeviceId = getDeviceId;
    this.getPublicKey = getPublicKey;
    this.signChallenge = typeof signChallenge === "function" ? signChallenge : null;
    this.onRevoked = typeof onRevoked === "function" ? onRevoked : () => {};
    this.version = version;
    this.onStatus = onStatus;
    this.maintenance = maintenance;
    // Optional SessionStartHost (session-start.cjs): Ditto-started coding
    // sessions on this computer, when the person opted in.
    this.sessionStart = sessionStart;
    this.detachSessionStart = null;
    this.WebSocket = WebSocketImpl;
    this.fetch = fetchImpl;
    const hostId = getHostId();
    this.hostId = typeof hostId === "string" && UUID.test(hostId) ? hostId : null;
    this.computerUseCapabilities = null;
    this.pendingCapabilitiesSync = false;
    this.socket = null;
    this.enabled = false;
    this.revoked = false;
    this.presence = "online";
    this.paired = new Set();
    this.pairingTokens = new Map();
    this.tunnels = new Map();
    this.replays = new Map();
    this.clients = new Set();
    this.state = { online: false, detail: "Device network is off." };
    this.retry = 1000;
  }
  status() {
    return {
      ...this.state,
      enabled: this.enabled,
      revoked: this.revoked,
      presence: this.revoked ? "revoked" : this.state.online ? this.presence : "offline",
      hostId: this.hostId,
      pairedCount: this.paired.size,
    };
  }
  setPresence(state) {
    if (!VALID_PRESENCES.has(state)) return this.status();
    if (this.presence === state) return this.status();
    this.presence = state;
    if (this.state.online && this.socket?.readyState === this.WebSocket.OPEN) {
      this.send({ type: "host.presence", state });
    }
    this.onStatus(this.status());
    return this.status();
  }
  handleRevoked(detail = "This computer was revoked. Re-enroll to reconnect.") {
    if (this.revoked) return;
    this.revoked = true;
    this.enabled = false;
    this.releaseSessionStart();
    clearTimeout(this.reconnect);
    clearInterval(this.heartbeat);
    const socket = this.socket;
    this.socket = null;
    socket?.terminate();
    for (const client of this.clients) client.terminate();
    this.clients.clear();
    this.tunnels.clear();
    this.paired.clear();
    this.pairingTokens.clear();
    this.hostId = null;
    try {
      this.saveHostId(null);
    } catch {
      /* Ignore persistence failures during revocation teardown. */
    }
    try {
      this.onRevoked();
    } catch {
      /* Ignore callback failures during revocation teardown. */
    }
    this.report(false, detail);
  }
  report(online, detail) {
    this.state = { online, detail };
    this.onStatus(this.status());
  }
  wsUrl(route) {
    const url = new URL(route, this.apiBase);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return url.toString();
  }
  _sanitizeComputerUseCapabilities(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return null;
    const rawOrigins = Array.isArray(snapshot.autonomousSocialOrigins)
      ? snapshot.autonomousSocialOrigins
      : [];
    const seen = new Set();
    const origins = [];
    for (const entry of rawOrigins) {
      if (typeof entry !== "string") continue;
      const trimmed = entry.trim();
      if (!trimmed) continue;
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "https:" || !parsed.host) continue;
        const origin = `https://${parsed.host.toLowerCase()}`;
        if (seen.has(origin)) continue;
        seen.add(origin);
        origins.push(origin);
      } catch {
        // Ignore malformed origins.
      }
    }
    origins.sort();
    const allowAutonomous =
      snapshot.allowAutonomousLocalSocialWrites === true && origins.length > 0;
    return {
      accessibility: snapshot.accessibility === true,
      screenRecording: snapshot.screenRecording === true,
      ...(typeof snapshot.checkedAt === "string" && snapshot.checkedAt
        ? { checkedAt: snapshot.checkedAt }
        : {}),
      ...(typeof snapshot.browserCdp === "boolean" ? { browserCdp: snapshot.browserCdp } : {}),
      ...(allowAutonomous
        ? {
            allowAutonomousLocalSocialWrites: true,
            autonomousSocialOrigins: origins,
          }
        : {}),
    };
  }
  buildCapabilities() {
    const computerUse = this._sanitizeComputerUseCapabilities(
      this.computerUseCapabilities ?? this.getComputerUseCapabilities?.() ?? null,
    );
    return {
      harnesses: [],
      attachments: false,
      headless: false,
      teleport: true,
      ...(this.sessionStart ? this.sessionStart.capabilities() : {}),
      ...(computerUse ? { computerUse } : {}),
    };
  }
  updateComputerUseCapabilities(snapshot) {
    this.computerUseCapabilities = this._sanitizeComputerUseCapabilities(snapshot);
    if (this.state.online && this.socket) {
      this.pendingCapabilitiesSync = false;
      this.send({
        type: "host.capabilities",
        capabilities: this.buildCapabilities(),
      });
    } else if (this.socket) {
      // Updated between hello and welcome; flush once welcome marks online.
      this.pendingCapabilitiesSync = true;
    }
  }
  start() {
    this.getKey();
    if (this.enabled) return this.status();
    if (this.revoked) {
      this.revoked = false;
      this.presence = "online";
    }
    this.enabled = true;
    this.connect();
    return this.status();
  }
  connect() {
    if (!this.enabled) return;
    this.report(false, "Connecting this Mac to Ditto…");
    let socket;
    try {
      socket = new this.WebSocket(this.wsUrl("/api/v5/hosts/ws"), {
        headers: { Authorization: `Bearer ${this.getKey()}` },
        maxPayload: 4 * 1024 * 1024,
        handshakeTimeout: 15000,
      });
    } catch {
      this.stop();
      this.report(false, "Sign in with Ditto to connect this Mac.");
      return;
    }
    this.socket = socket;
    this.lastPong = Date.now();
    const welcomeDeadline = setTimeout(() => socket.terminate(), 20000);
    socket.on("open", () => {
      const deviceId = typeof this.getDeviceId === "function" ? this.getDeviceId() : "";
      const keyInfo = typeof this.getPublicKey === "function" ? this.getPublicKey() : null;
      this.send({
        type: "hello",
        ...(this.hostId ? { hostId: this.hostId } : {}),
        ...(deviceId ? { deviceId } : {}),
        ...(keyInfo?.publicKey && keyInfo?.keyAlg
          ? { publicKey: keyInfo.publicKey, keyAlg: keyInfo.keyAlg }
          : {}),
        presence: this.presence,
        kind: "desktop",
        name: os.hostname().replace(/\.local$/, ""),
        platform: os.platform(),
        version: this.version,
        capabilities: (this.advertised = this.buildCapabilities()),
      });
    });
    socket.on("message", (bytes) => {
      if (this.socket !== socket) return;
      try {
        const frame = JSON.parse(bytes.toString());
        if (frame.type === "auth.challenge" && typeof frame.challenge === "string") {
          const failSigning = () => {
            if (this.socket !== socket) return;
            this.enabled = false;
            clearTimeout(this.reconnect);
            this.report(
              false,
              "This computer could not sign the device authentication challenge. Check its device enrollment, then reconnect.",
            );
            socket.terminate();
          };
          if (!this.signChallenge) {
            failSigning();
            return;
          }
          Promise.resolve()
            .then(() => this.signChallenge(frame.challenge))
            .then((signature) => {
              if (this.socket !== socket) return;
              if (typeof signature !== "string" || !signature) {
                failSigning();
                return;
              }
              this.send({
                type: "auth.response",
                ...(typeof frame.hostId === "string" ? { hostId: frame.hostId } : {}),
                ...(typeof frame.nonce === "string" ? { nonce: frame.nonce } : {}),
                signature,
              });
            })
            .catch(() => {
              failSigning();
            });
        } else if (frame.type === "welcome" && UUID.test(frame.hostId)) {
          clearTimeout(welcomeDeadline);
          this.hostId = frame.hostId;
          this.saveHostId(frame.hostId);
          this.setPaired(frame.pairedHostIds);
          this.retry = 1000;
          this.lastPong = Date.now();
          this.report(true, "This Mac is online in your Ditto device network.");
          if (this.pendingCapabilitiesSync) {
            this.pendingCapabilitiesSync = false;
            this.send({
              type: "host.capabilities",
              capabilities: (this.advertised = this.buildCapabilities()),
            });
          }
          if (this.sessionStart) {
            this.releaseSessionStart();
            this.detachSessionStart = this.sessionStart.attach(
              {
                getKey: () => this.getKey(),
                getHostId: () => this.hostId,
                sendCapabilities: () =>
                  this.send({ type: "host.capabilities", capabilities: this.buildCapabilities() }),
                sendInventory: (inventory) => this.send({ type: "host.inventory", inventory }),
              },
              this.advertised || {},
            );
          }
          clearInterval(this.heartbeat);
          const interval = Math.min(60000, Math.max(5000, (frame.heartbeatSeconds || 30) * 1000));
          this.heartbeat = setInterval(() => {
            if (Date.now() - this.lastPong > interval * 3) socket.terminate();
            else this.send({ type: "ping" });
          }, interval);
          this.heartbeat.unref();
        } else if (frame.type === "pong") this.lastPong = Date.now();
        else if (frame.type === "ping") this.send({ type: "pong" });
        else if (frame.type === "hosts.paired") this.setPaired(frame.hostIds);
        else if (frame.type === "env.open") this.openTunnel(frame);
        else if (frame.type === "env.close") this.tunnels.delete(frame.tunnelId);
        else if (frame.type === "env.frame") void this.onTunnelFrame(frame);
        else if (frame.type === "session.start" || frame.type === "session.fleet.start") void this.onSessionStart(frame, socket);
        else if (frame.type === "error") {
          if (frame.code === "host_revoked") {
            this.handleRevoked();
          } else {
            this.report(
              false,
              "Ditto rejected the device connection. Reconnect after checking sign-in.",
            );
          }
        }
      } catch {
        /* Invalid frames never invoke a command. */
      }
    });
    socket.on("error", () => {});
    socket.on("close", (code) => {
      clearTimeout(welcomeDeadline);
      if (this.socket !== socket) return;
      clearInterval(this.heartbeat);
      this.socket = null;
      this.releaseSessionStart();
      this.tunnels.clear();
      this.paired.clear();
      this.pairingTokens.clear();
      if (code === CLOSE_CODE_REVOKED) {
        this.handleRevoked();
        return;
      }
      if (this.enabled) {
        this.report(false, "Connection lost. Reconnecting…");
        this.reconnect = setTimeout(() => this.connect(), this.retry);
        this.reconnect.unref();
        this.retry = Math.min(30000, this.retry * 2);
      }
    });
  }
  releaseSessionStart() {
    const detach = this.detachSessionStart;
    this.detachSessionStart = null;
    detach?.();
  }
  stop() {
    this.enabled = false;
    this.releaseSessionStart();
    clearTimeout(this.reconnect);
    clearInterval(this.heartbeat);
    const socket = this.socket;
    this.socket = null;
    socket?.terminate();
    for (const client of this.clients) client.terminate();
    this.clients.clear();
    this.tunnels.clear();
    this.paired.clear();
    this.pairingTokens.clear();
    this.report(false, "Device network is off.");
    return this.status();
  }
  send(frame) {
    if (
      this.socket?.readyState === this.WebSocket.OPEN &&
      this.socket.bufferedAmount < 4 * 1024 * 1024
    )
      this.socket.send(JSON.stringify(frame));
  }
  setPaired(ids) {
    this.paired = new Set(
      Array.isArray(ids) ? ids.filter((id) => typeof id === "string" && UUID.test(id)) : [],
    );
    for (const peer of this.pairingTokens.keys())
      if (!this.paired.has(peer)) this.pairingTokens.delete(peer);
    for (const peer of this.paired)
      if (!this.pairingTokens.has(peer)) this.pairingTokens.set(peer, Symbol());
    for (const [id, tunnel] of this.tunnels)
      if (tunnel.peer && !this.paired.has(tunnel.peer))
        this.closeTunnel(id, "Device pairing removed.");
  }
  async onSessionStart(frame, socket) {
    if (typeof frame.requestId !== "string" || !UUID.test(frame.requestId)) return;
    let result = null;
    try {
      result = this.sessionStart
        ? await this.sessionStart.start(frame)
        : {
            type: "session.start.result",
            requestId: frame.requestId,
            ok: false,
            error: { code: "disabled", message: "Starting coding sessions is turned off on this computer." },
          };
    } catch {
      result = {
        type: "session.start.result",
        requestId: frame.requestId,
        ok: false,
        error: { code: "launch_failed", message: "Ditto Desktop could not start the session." },
      };
    }
    // An answer for a closed connection is dropped; the backend retries the
    // request id on the next one and gets the same result.
    if (result && this.socket === socket) this.send(result);
  }
  closeTunnel(id, reason) {
    this.tunnels.delete(id);
    this.send({ type: "env.close", tunnelId: id, reason });
  }
  openTunnel(frame) {
    if (!UUID.test(frame.tunnelId)) return;
    if (
      !this.state.online ||
      frame.path !== RPC_PATH ||
      this.tunnels.size >= 8 ||
      this.tunnels.has(frame.tunnelId) ||
      (frame.peerHostId !== "" && !this.paired.has(frame.peerHostId))
    ) {
      this.send({
        type: "env.close",
        tunnelId: frame.tunnelId,
        reason: "Unsupported or unpaired Desktop connection.",
      });
      return;
    }
    this.tunnels.set(frame.tunnelId, { peer: frame.peerHostId, pending: 0 });
  }
  async onTunnelFrame(frame) {
    const tunnel = this.tunnels.get(frame.tunnelId);
    if (!tunnel) return;
    if (
      typeof frame.payload !== "string" ||
      frame.payload.length > MAX_FRAME * 1.4 ||
      tunnel.pending >= 4
    ) {
      this.closeTunnel(frame.tunnelId, "Desktop request limit exceeded.");
      return;
    }
    let request;
    try {
      const bytes = Buffer.from(frame.payload, "base64");
      if (bytes.length > MAX_FRAME) throw new Error("Frame too large");
      request = JSON.parse(bytes.toString());
      if (
        !UUID.test(request.id) ||
        request.version !== 1 ||
        !["desktop.status", "engines.status", "engines.update"].includes(request.method)
      )
        throw new Error("Invalid method");
      if (
        request.method === "engines.update" &&
        (!request.params ||
          Object.keys(request.params).length !== 1 ||
          !["codex", "claude", "cursor", "grok"].includes(request.params.provider))
      )
        throw new Error("Invalid engine");
      if (request.method !== "engines.update" && request.params !== undefined)
        throw new Error("Unexpected params");
    } catch {
      this.closeTunnel(frame.tunnelId, "Invalid Desktop request.");
      return;
    }
    tunnel.pending++;
    // A reconnect or duplicate delivery must not run an installation twice.
    const replayKey = `${tunnel.peer || "owner"}:${request.id}`;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([request.method, request.params]))
      .digest("hex");
    for (const [key, entry] of this.replays)
      if (entry.done && Date.now() - entry.at > 600000) this.replays.delete(key);
    let entry = this.replays.get(replayKey);
    if (entry && entry.fingerprint !== fingerprint) {
      this.closeTunnel(frame.tunnelId, "Request ID reused.");
      tunnel.pending--;
      return;
    }
    if (!entry) {
      if (this.replays.size >= 256) {
        this.closeTunnel(frame.tunnelId, "Desktop request limit exceeded.");
        tunnel.pending--;
        return;
      }
      entry = { at: Date.now(), fingerprint, done: false };
      entry.result = Promise.resolve()
        .then(() => {
          // Pairing or the connection can disappear after a frame is queued.
          // Recheck before starting an updater; an already running update is not cancelled.
          if (
            !this.state.online ||
            this.tunnels.get(frame.tunnelId) !== tunnel ||
            (tunnel.peer && !this.paired.has(tunnel.peer))
          )
            throw new Error("Desktop connection closed before the request started.");
          return request.method === "desktop.status"
            ? {
                name: "Ditto Desktop",
                version: this.version,
                online: this.state.online,
                capabilities: ["engine-maintenance"],
              }
            : request.method === "engines.status"
              ? this.maintenance.status()
              : this.maintenance.update(request.params.provider);
        })
        .then(
          (result) => ({ version: 1, id: request.id, result }),
          (error) => ({
            version: 1,
            id: request.id,
            error: String(error.message || error).slice(0, 1000),
          }),
        )
        .finally(() => {
          entry.done = true;
          entry.at = Date.now();
        });
      this.replays.set(replayKey, entry);
    }
    try {
      const response = await entry.result;
      if (this.tunnels.get(frame.tunnelId) === tunnel)
        this.send({
          type: "env.frame",
          tunnelId: frame.tunnelId,
          payload: Buffer.from(JSON.stringify(response)).toString("base64"),
        });
    } finally {
      tunnel.pending--;
    }
  }
  requireOnline() {
    if (!this.state.online || !this.hostId)
      throw new Error("Connect this Mac to the device network first.");
  }
  async api(route, method = "GET", body) {
    const response = await this.fetch(new URL(route, this.apiBase), {
      method,
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${this.getKey()}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`Ditto device request failed (HTTP ${response.status}).`);
    if (response.status === 204) return null;
    return response.json();
  }
  async list() {
    const data = await this.api(`/api/v5/hosts${this.hostId ? `?hostId=${this.hostId}` : ""}`);
    return data.hosts || [];
  }
  async pairCode() {
    this.requireOnline();
    return this.api("/api/v5/hosts/pairings", "POST", { hostId: this.hostId });
  }
  async claim(code) {
    this.requireOnline();
    if (typeof code !== "string" || !/^\d{6}$/.test(code))
      throw new Error("Enter the six-digit code from your other Mac.");
    return this.api("/api/v5/hosts/pairings/claim", "POST", { code, hostId: this.hostId });
  }
  async unpair(peer) {
    this.requireOnline();
    if (!UUID.test(peer) || !this.paired.has(peer)) throw new Error("Choose a paired device.");
    const hostId = this.hostId;
    const socket = this.socket;
    const pairing = this.pairingTokens.get(peer);
    const result = await this.api(`/api/v5/hosts/${hostId}/pairings/${peer}`, "DELETE");
    // An acknowledgement must not revoke a newer pairing, even on the same connection.
    if (
      this.hostId === hostId &&
      this.socket === socket &&
      this.pairingTokens.get(peer) === pairing
    )
      this.setPaired([...this.paired].filter((id) => id !== peer));
    return result;
  }
  async request(peer, method, params) {
    this.requireOnline();
    if (!UUID.test(peer) || !this.paired.has(peer))
      throw new Error("Pair this device before managing its engines.");
    if (!["desktop.status", "engines.status", "engines.update"].includes(method))
      throw new Error("Unsupported Desktop request.");
    if (
      method === "engines.update" &&
      (!params ||
        Object.keys(params).length !== 1 ||
        !["codex", "claude", "cursor", "grok"].includes(params.provider))
    )
      throw new Error("Unsupported coding engine.");
    const id = randomUUID();
    const route = `/api/v5/hosts/${peer}/env?fromHostId=${this.hostId}&path=${encodeURIComponent(RPC_PATH)}`;
    return new Promise((resolve, reject) => {
      const client = new this.WebSocket(this.wsUrl(route), {
        headers: { Authorization: `Bearer ${this.getKey()}` },
        maxPayload: MAX_FRAME,
        handshakeTimeout: 15000,
      });
      this.clients.add(client);
      let settled = false;
      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.clients.delete(client);
        client.close();
        if (error) reject(error);
        else resolve(result);
      };
      const timer = setTimeout(
        () =>
          finish(
            new Error("The other Mac did not respond. Check its network and Desktop version."),
          ),
        method === "engines.update" ? 330000 : 30000,
      );
      client.on("open", () => {
        if (!this.state.online || !this.paired.has(peer)) {
          finish(
            new Error("Desktop connection or paired device changed before the request started."),
          );
          return;
        }
        client.send(JSON.stringify({ version: 1, id, method, ...(params ? { params } : {}) }));
      });
      client.on("message", (bytes) => {
        try {
          const frame = JSON.parse(bytes.toString());
          if (frame.id !== id || frame.version !== 1) return;
          finish(frame.error ? new Error(frame.error) : null, frame.result);
        } catch {
          finish(new Error("The other Mac returned an invalid Desktop response."));
        }
      });
      client.on("error", () =>
        finish(new Error("Could not reach the paired Mac. Check that Ditto Desktop is online.")),
      );
      client.on("close", () =>
        finish(new Error("The paired Mac disconnected before the request finished.")),
      );
    });
  }
}

module.exports = { DesktopDevices, RPC_PATH, CLOSE_CODE_REVOKED };

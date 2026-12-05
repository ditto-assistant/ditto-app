"use strict";

const DEFAULT_CDP_TIMEOUT_MS = 15_000;
const MAX_CDP_BUFFER_BYTES = 32 * 1024 * 1024; // 32 MiB ceiling for large screenshots/AX trees

/**
 * Zero-TCP Chrome DevTools Protocol client speaking NUL-delimited JSON-RPC
 * over Chromium's `--remote-debugging-pipe` POSIX file descriptors (fd 3 write,
 * fd 4 read).
 *
 * Security invariant: no TCP port is opened and no DevToolsActivePort file is
 * used; only the parent process holding the anonymous OS pipes can speak CDP.
 */
class CdpPipeClient {
  constructor(writeStream, readStream, { defaultTimeoutMs = DEFAULT_CDP_TIMEOUT_MS } = {}) {
    if (!writeStream || !readStream) {
      throw new Error("CdpPipeClient requires pipe write (fd 3) and read (fd 4) streams.");
    }
    this.writeStream = writeStream;
    this.readStream = readStream;
    this.defaultTimeoutMs = defaultTimeoutMs;
    this.nextId = 0;
    this.closed = false;
    this.pending = new Map(); // id -> { resolve, reject, timer, method }
    this.eventListeners = new Map(); // method -> Set<fn>
    this.anyEventListeners = new Set();
    this.closeListeners = new Set();
    this.chunks = [];
    this.bufferedBytes = 0;

    this._onData = (chunk) => this._handleData(chunk);
    this._onClose = () => this._handleClose("CDP pipe closed.");
    this._onError = (err) =>
      this._handleClose(err instanceof Error ? `CDP pipe error: ${err.message}` : "CDP pipe error.");

    this.readStream.on("data", this._onData);
    this.readStream.on("end", this._onClose);
    this.readStream.on("close", this._onClose);
    this.readStream.on("error", this._onError);
    this.writeStream.on("error", this._onError);
    this.writeStream.on("close", this._onClose);
  }

  get isClosed() {
    return this.closed;
  }

  /**
   * Sends one CDP command (optionally scoped to a flattened target `sessionId`)
   * and resolves with its `result`.
   */
  send(method, params = {}, { sessionId = "", timeoutMs = this.defaultTimeoutMs } = {}) {
    if (this.closed) {
      return Promise.reject(new Error("CDP pipe is closed."));
    }
    if (typeof method !== "string" || !method.trim()) {
      return Promise.reject(new Error("CDP method must be a non-empty string."));
    }
    const id = ++this.nextId;
    const payload = { id, method };
    if (params && typeof params === "object") {
      payload.params = params;
    }
    if (typeof sessionId === "string" && sessionId) {
      payload.sessionId = sessionId;
    }
    const wire = `${JSON.stringify(payload)}\0`;

    return new Promise((resolve, reject) => {
      const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : this.defaultTimeoutMs;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${effectiveTimeout}ms.`));
      }, effectiveTimeout);
      timer.unref?.();

      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.writeStream.write(wire, "utf8", (err) => {
          if (err && this.pending.has(id)) {
            const entry = this.pending.get(id);
            this.pending.delete(id);
            clearTimeout(entry.timer);
            entry.reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  onEvent(method, listener) {
    if (typeof listener !== "function") return () => {};
    if (method === "*") {
      this.anyEventListeners.add(listener);
      return () => this.anyEventListeners.delete(listener);
    }
    let set = this.eventListeners.get(method);
    if (!set) {
      set = new Set();
      this.eventListeners.set(method, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.eventListeners.delete(method);
    };
  }

  onClose(listener) {
    if (typeof listener !== "function") return () => {};
    if (this.closed) {
      listener();
      return () => {};
    }
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  close(reason = "CDP pipe closed.") {
    if (this.closed) return;
    this._handleClose(reason);
    try {
      this.writeStream.end();
    } catch {
      // Ignore write-end errors on shutdown.
    }
    try {
      this.readStream.destroy();
    } catch {
      // Ignore read-destroy errors on shutdown.
    }
  }

  _handleData(rawChunk) {
    if (this.closed) return;
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(String(rawChunk), "utf8");
    if (chunk.length === 0) return;

    let offset = 0;
    while (offset < chunk.length) {
      const nulIdx = chunk.indexOf(0, offset);
      if (nulIdx === -1) {
        const tail = chunk.subarray(offset);
        this.bufferedBytes += tail.length;
        if (this.bufferedBytes > MAX_CDP_BUFFER_BYTES) {
          this._handleClose("CDP pipe frame exceeded maximum size.");
          return;
        }
        this.chunks.push(tail);
        return;
      }
      const part = chunk.subarray(offset, nulIdx);
      let frameBuf;
      if (this.chunks.length === 0) {
        frameBuf = part;
      } else {
        if (part.length > 0) this.chunks.push(part);
        frameBuf = Buffer.concat(this.chunks);
        this.chunks = [];
        this.bufferedBytes = 0;
      }
      offset = nulIdx + 1;
      if (frameBuf.length > 0) {
        this._dispatchMessage(frameBuf.toString("utf8"));
      }
    }
  }

  _dispatchMessage(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;

    if (typeof msg.id === "number") {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        const errMsg = msg.error.message || `CDP ${entry.method} failed`;
        const err = new Error(errMsg);
        if (msg.error.code !== undefined) err.cdpCode = msg.error.code;
        entry.reject(err);
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }

    if (typeof msg.method === "string") {
      const listeners = this.eventListeners.get(msg.method);
      if (listeners) {
        for (const fn of [...listeners]) {
          try {
            fn(msg.params ?? {}, msg.sessionId || "");
          } catch {
            // Event handler errors must not break the pipe reader.
          }
        }
      }
      if (this.anyEventListeners.size > 0) {
        for (const fn of [...this.anyEventListeners]) {
          try {
            fn(msg.method, msg.params ?? {}, msg.sessionId || "");
          } catch {
            // Ignore listener errors.
          }
        }
      }
    }
  }

  _handleClose(reason) {
    if (this.closed) return;
    this.closed = true;
    this.chunks = [];
    this.bufferedBytes = 0;
    this.readStream.removeListener("data", this._onData);
    this.readStream.removeListener("end", this._onClose);
    this.readStream.removeListener("close", this._onClose);
    this.readStream.removeListener("error", this._onError);
    this.writeStream.removeListener("error", this._onError);
    this.writeStream.removeListener("close", this._onClose);

    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
    for (const listener of [...this.closeListeners]) {
      try {
        listener(reason);
      } catch {
        // Ignore close listener errors.
      }
    }
    this.closeListeners.clear();
  }
}

module.exports = {
  CdpPipeClient,
  DEFAULT_CDP_TIMEOUT_MS,
  MAX_CDP_BUFFER_BYTES,
};

// The Electron main bundle is ESM and must not inline CommonJS `ws`; the
// identity layer loads it through this module, which packaging bundles.
const { WebSocket, WebSocketServer } = require("ws");

module.exports = { WebSocket, WebSocketServer };

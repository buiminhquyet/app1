import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";

const port = Number(process.env.PORT || 8080);
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const staticFiles = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "application/javascript; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/viewer.css": ["viewer.css", "text/css; charset=utf-8"],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
  "/sw.js": ["sw.js", "application/javascript; charset=utf-8"]
};
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, service: "quyet-remote" }));
  }
  const target = staticFiles[req.url];
  if (target) {
    const [file, contentType] = target;
    try {
      const body = fs.readFileSync(path.join(publicDir, file));
      res.writeHead(200, {
        "content-type": contentType,
        "cache-control": file === "index.html" ? "no-cache" : "public, max-age=3600",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'self'; connect-src 'self' wss:; img-src 'self' blob: data:; style-src 'self'; script-src 'self'"
      });
      return res.end(body);
    } catch { res.writeHead(500).end("Server asset error"); return; }
  }
  res.writeHead(404).end();
});
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 2 * 1024 * 1024 });
const rooms = new Map();
const attempts = new Map();
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const safeSend = (ws, data, binary = false) => ws?.readyState === WebSocket.OPEN && ws.send(data, { binary });

wss.on("connection", (ws, req) => {
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });
  ws.on("message", (payload, binary) => {
    if (binary) {
      if (ws.role === "host" && ws.room?.controller) {
        if (ws.room.controller.bufferedAmount < 128 * 1024) safeSend(ws.room.controller, payload, true);
        else safeSend(ws, JSON.stringify({ type: "frame_ack" }));
      }
      return;
    }
    let message;
    try { message = JSON.parse(payload.toString()); } catch { return; }
    if (message.type === "register" && message.role === "host") {
      if (!/^\d{6,12}$/.test(message.code) || !/^\d{6,8}$/.test(message.pin)) return ws.close(1008, "invalid credentials");
      const previous = rooms.get(message.code);
      previous?.host?.close(4001, "host replaced");
      const room = { host: ws, controller: null, pinHash: hash(message.pin) };
      rooms.set(message.code, room); ws.role = "host"; ws.code = message.code; ws.room = room;
      return safeSend(ws, JSON.stringify({ type: "registered" }));
    }
    if (message.type === "register" && message.role === "controller") {
      const ip = req.socket.remoteAddress || "unknown";
      const key = `${ip}:${message.code}`;
      const state = attempts.get(key) || { count: 0, until: 0 };
      if (Date.now() < state.until) return ws.close(1008, "try later");
      const room = rooms.get(message.code);
      if (!room || room.pinHash !== hash(String(message.pin || ""))) {
        state.count += 1; if (state.count >= 5) { state.until = Date.now() + 15 * 60_000; state.count = 0; }
        attempts.set(key, state); return ws.close(1008, "unauthorized");
      }
      attempts.delete(key); room.controller?.close(4002, "controller replaced");
      room.controller = ws; ws.role = "controller"; ws.code = message.code; ws.room = room;
      safeSend(ws, JSON.stringify({ type: "connected" }));
      return safeSend(room.host, JSON.stringify({ type: "controller_connected" }));
    }
    if (ws.role === "controller" && ["tap", "swipe", "global", "screen", "frame_ack"].includes(message.type)) {
      safeSend(ws.room?.host, JSON.stringify(message));
    }
    if (ws.role === "host" && ["host_status", "control_result"].includes(message.type)) {
      safeSend(ws.room?.controller, JSON.stringify(message));
    }
  });
  ws.on("close", () => {
    if (ws.role === "host" && rooms.get(ws.code)?.host === ws) rooms.delete(ws.code);
    if (ws.role === "controller" && ws.room?.controller === ws) ws.room.controller = null;
  });
});

setInterval(() => wss.clients.forEach(ws => {
  if (!ws.isAlive) return ws.terminate();
  ws.isAlive = false; ws.ping();
}), 30_000);

server.listen(port, "0.0.0.0", () => console.log(`QUYET Remote signaling listening on ${port}`));

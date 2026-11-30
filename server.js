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
  if ((req.url || "").split("?")[0] === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, service: "quyet-remote" }));
  }
  if ((req.url || "").split("?")[0] === "/ios-profile") {
    const proto = (req.headers["x-forwarded-proto"] || "").split(",")[0].trim() || "https";
    const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost:8080";
    const webUrl = `${proto}://${host}/`;
    const mobileConfig = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>FullScreen</key>
      <true/>
      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>QUYET Remote</string>
      <key>PayloadDescription</key>
      <string>Cài đặt ứng dụng điều khiển từ xa QUYET Remote trên iPhone/iPad</string>
      <key>PayloadDisplayName</key>
      <string>QUYET Remote App</string>
      <key>PayloadIdentifier</key>
      <string>com.quyetdev.remote.webclip</string>
      <key>PayloadType</key>
      <string>com.apple.webClip.managed</string>
      <key>PayloadUUID</key>
      <string>9E1F5F30-4B1E-4E9C-9D8A-1C2D3E4F5A6B</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>Precomposed</key>
      <true/>
      <key>URL</key>
      <string>${webUrl}</string>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Hồ sơ cấu hình cài đặt app điều khiển Android từ xa QUYET Remote</string>
  <key>PayloadDisplayName</key>
  <string>QUYET Remote (iOS App)</string>
  <key>PayloadIdentifier</key>
  <string>com.quyetdev.remote.profile</string>
  <key>PayloadOrganization</key>
  <string>QUYETDEV</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>7B2A8C10-1A2B-4C3D-8E9F-0A1B2C3D4E5F</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>`;
    res.writeHead(200, {
      "content-type": "application/x-apple-aspen-config",
      "content-disposition": 'attachment; filename="QUYET_Remote.mobileconfig"',
      "cache-control": "no-store"
    });
    return res.end(mobileConfig);
  }
  const target = staticFiles[(req.url || "/").split("?")[0]];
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
        "content-security-policy": "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' blob: data:; style-src 'self'; script-src 'self'"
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
const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const clientIp = req => String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "unknown";
const safeSend = (ws, data, binary = false) => ws?.readyState === WebSocket.OPEN && ws.send(data, { binary });

wss.on("connection", (ws, req) => {
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });
  ws.on("error", () => ws.terminate());
  ws.on("message", (payload, binary) => {
    if (binary) {
      if (ws.role === "host" && ws.room?.controller) {
        if (ws.room.controller.bufferedAmount < 256 * 1024) safeSend(ws.room.controller, payload, true);
        else safeSend(ws, JSON.stringify({ type: "frame_ack" }));
      }
      return;
    }
    let message;
    try { message = JSON.parse(payload.toString()); } catch { return; }
    if (message.type === "register" && message.role === "host") {
      if (!/^\d{6,12}$/.test(message.code) || !/^\d{6,8}$/.test(message.pin)) return ws.close(1008, "invalid credentials");
      if (ws.role) return;
      const previous = rooms.get(message.code);
      if (previous?.host?.readyState === WebSocket.OPEN && !sameHash(previous.pinHash, hash(message.pin))) return ws.close(1008, "code in use");
      previous?.host?.close(4001, "host replaced");
      previous?.controller?.close(4003, "host replaced");
      const room = { host: ws, controller: null, pinHash: hash(message.pin) };
      rooms.set(message.code, room); ws.role = "host"; ws.code = message.code; ws.room = room;
      return safeSend(ws, JSON.stringify({ type: "registered" }));
    }
    if (message.type === "register" && message.role === "controller") {
      if (ws.role) return;
      const ip = clientIp(req);
      const key = `${ip}:${message.code}`;
      const state = attempts.get(key) || { count: 0, until: 0 };
      if (Date.now() < state.until) return ws.close(1008, "try later");
      const room = rooms.get(message.code);
      if (!room || !sameHash(room.pinHash, hash(String(message.pin || "")))) {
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
    if (ws.role === "host" && rooms.get(ws.code)?.host === ws) {
      rooms.delete(ws.code);
      ws.room.controller?.close(4004, "host offline");
    }
    if (ws.role === "controller" && ws.room?.controller === ws) {
      ws.room.controller = null;
      safeSend(ws.room.host, JSON.stringify({ type: "controller_disconnected" }));
    }
  });
});

setInterval(() => wss.clients.forEach(ws => {
  if (!ws.isAlive) return ws.terminate();
  ws.isAlive = false; ws.ping();
}), 30_000);

setInterval(() => {
  const now = Date.now();
  for (const [key, state] of attempts) if (state.until < now && state.count === 0) attempts.delete(key);
}, 10 * 60_000);

server.listen(port, "0.0.0.0", () => console.log(`QUYET Remote signaling listening on ${port}`));

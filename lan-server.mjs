// LAN server: serves the built game and relays multiplayer messages.
// Usage:  npm run build  &&  node lan-server.mjs
import http from "node:http";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.PORT) || 3000;
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "dist", "index.html");

const server = http.createServer(async (_req, res) => {
  try {
    const html = await readFile(dist);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  } catch {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("dist/index.html not found. Run: npm run build");
  }
});

const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 64 * 1024 });
const clients = new Map();
let hostId = null;
let next = 1;

const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));

wss.on("connection", (ws) => {
  const id = "p" + next++;
  clients.set(id, ws);
  if (!hostId) hostId = id;
  send(ws, { t: "welcome", id, hostId });
  console.log(`+ ${id} connected (${clients.size} players)`);

  ws.on("message", (data) => {
    let m;
    try {
      m = JSON.parse(data.toString());
    } catch {
      return;
    }
    m.from = id;
    if (m.to) {
      const target = clients.get(m.to);
      if (target) send(target, m);
    } else {
      for (const [cid, c] of clients) if (cid !== id) send(c, m);
    }
  });

  ws.on("close", () => {
    clients.delete(id);
    console.log(`- ${id} left (${clients.size} players)`);
    if (id === hostId) {
      hostId = null;
      for (const c of clients.values()) {
        send(c, { t: "hostLeft" });
        c.close();
      }
      clients.clear();
    } else {
      for (const c of clients.values()) send(c, { t: "left", from: id });
    }
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("\n=== Arena Strike LAN server ===");
  console.log(`Host (this PC):   http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const n of list ?? []) if (n.family === "IPv4" && !n.internal) console.log(`Friends on LAN:   http://${n.address}:${PORT}`);
  console.log("");
});

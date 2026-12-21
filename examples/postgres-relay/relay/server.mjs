// WebSocket -> TCP relay for Postgres (prototype).
//
// Browsers cannot open raw TCP sockets, so code running inside a Sandpack
// sandbox cannot speak the Postgres wire protocol directly. This relay accepts
// a WebSocket connection, opens a TCP connection to an allowlisted Postgres
// host, and pipes bytes both ways: every binary WebSocket message is written to
// the TCP socket verbatim, and every TCP chunk is sent back as a binary message.
//
// The URL shape matches Neon's wsproxy, so @neondatabase/serverless works with
// no changes beyond `neonConfig.wsProxy`:
//
//   ws://<relay>/v1?address=<host>:<port>[&token=<RELAY_TOKEN>]
//
// Configuration (environment variables):
//   PORT             port to listen on (default 8080)
//   HOST             interface to bind (default 127.0.0.1)
//   ALLOWED_TARGETS  comma-separated host:port list the relay may dial
//                    (default "127.0.0.1:5432,localhost:5432")
//   RELAY_TOKEN      if set, clients must pass ?token=<value>
//   ALLOWED_ORIGINS  comma-separated Origin allowlist; "*" allows any (default "*")
//   MAX_CONNECTIONS  concurrent connection cap (default 50)
//   IDLE_TIMEOUT_MS  close connections idle for this long (default 300000)
//   UPSTREAM_TLS     "off" (default), "require" (encrypt, don't verify the
//                    certificate) or "verify-full" (encrypt and verify it).
//                    Hosted Postgres (Neon, Supabase, RDS...) needs TLS. The
//                    relay negotiates it with the database, so the browser
//                    side stays plain Postgres inside a (wss://) WebSocket.
//   UPSTREAM_CA      PEM file of extra CAs to trust with verify-full

import http from "node:http";
import net from "node:net";
import tls from "node:tls";
import { readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "127.0.0.1";
const ALLOWED_TARGETS = new Set(
  (process.env.ALLOWED_TARGETS ?? "127.0.0.1:5432,localhost:5432")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
);
const RELAY_TOKEN = process.env.RELAY_TOKEN || null;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "*")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const MAX_CONNECTIONS = Number(process.env.MAX_CONNECTIONS ?? 50);
const IDLE_TIMEOUT_MS = Number(process.env.IDLE_TIMEOUT_MS ?? 300_000);

const UPSTREAM_TLS = process.env.UPSTREAM_TLS ?? "off";
if (!["off", "require", "verify-full"].includes(UPSTREAM_TLS)) {
  throw new Error(`UPSTREAM_TLS must be off, require or verify-full`);
}
const UPSTREAM_CA = process.env.UPSTREAM_CA
  ? readFileSync(process.env.UPSTREAM_CA)
  : undefined;

let active = 0;

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function tokenMatches(given) {
  if (!RELAY_TOKEN) return true;
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(RELAY_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

function originAllowed(origin) {
  if (ALLOWED_ORIGINS.includes("*")) return true;
  return typeof origin === "string" && ALLOWED_ORIGINS.includes(origin);
}

/** Parses "host:port" (or "[v6]:port") and checks it against the allowlist. */
function parseTarget(address) {
  if (!address) return { error: "missing ?address=host:port" };
  const match = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(address.trim());
  if (!match) return { error: "address must be host:port" };
  const host = match[1].replace(/^\[|\]$/g, "");
  const port = Number(match[2]);
  const key = `${match[1].toLowerCase()}:${port}`;
  if (!ALLOWED_TARGETS.has(key)) return { error: `target ${key} not allowed` };
  return { host, port };
}

function reject(socket, status, message) {
  socket.write(
    `HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\n` +
      "Connection: close\r\nContent-Type: text/plain\r\n\r\n" +
      message
  );
  socket.destroy();
}

const server = http.createServer((req, res) => {
  // Plain HTTP is only used for a health check.
  res.writeHead(req.url === "/healthz" ? 200 : 426, {
    "Content-Type": "text/plain",
  });
  res.end(req.url === "/healthz" ? "ok\n" : "WebSocket upgrade required\n");
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });

// Every check happens before the WebSocket handshake completes, so a rejected
// client never gets an open socket.
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://relay");
  const origin = req.headers.origin;

  if (!originAllowed(origin)) {
    log("reject origin", origin);
    return reject(socket, 403, "origin not allowed");
  }
  if (!tokenMatches(url.searchParams.get("token"))) {
    log("reject bad token from", req.socket.remoteAddress);
    return reject(socket, 401, "bad or missing token");
  }
  const target = parseTarget(url.searchParams.get("address"));
  if (target.error) {
    log("reject", target.error);
    return reject(socket, 403, target.error);
  }
  if (active >= MAX_CONNECTIONS) {
    return reject(socket, 503, "too many connections");
  }

  wss.handleUpgrade(req, socket, head, (ws) => pipe(ws, target, origin));
});

function pipe(ws, { host, port }, origin) {
  active++;
  const id = Math.random().toString(36).slice(2, 8);
  log(`[${id}] open -> ${host}:${port} (origin ${origin ?? "none"}, active ${active})`);

  // Client bytes that arrive before the upstream is ready (the driver may
  // pipeline its startup message) wait here.
  let upstream = null;
  const pending = [];

  ws.on("message", (data, isBinary) => {
    if (!isBinary) {
      // The Postgres protocol is binary only.
      ws.close(1003, "binary frames only");
      return;
    }
    if (upstream) upstream.write(data);
    else pending.push(data);
  });

  const tcp = net.connect({ host, port });
  tcp.setNoDelay(true);
  tcp.setTimeout(IDLE_TIMEOUT_MS);

  const ready = (socket) => {
    upstream = socket;
    upstream.on("data", (chunk) => {
      if (ws.readyState === ws.OPEN) ws.send(chunk, { binary: true });
    });
    for (const data of pending.splice(0)) upstream.write(data);
  };

  if (UPSTREAM_TLS === "off") {
    ready(tcp);
  } else {
    // Postgres TLS starts in-band: send SSLRequest, expect 'S', then
    // run the TLS handshake over the same socket.
    tcp.once("connect", () => {
      const sslRequest = Buffer.alloc(8);
      sslRequest.writeInt32BE(8, 0);
      sslRequest.writeInt32BE(80877103, 4);
      tcp.write(sslRequest);
    });
    tcp.once("data", (reply) => {
      if (reply[0] !== 0x53 /* 'S' */) {
        close("database refused TLS");
        return;
      }
      const secure = tls.connect({
        socket: tcp,
        servername: net.isIP(host) ? undefined : host,
        rejectUnauthorized: UPSTREAM_TLS === "verify-full",
        ca: UPSTREAM_CA,
      });
      secure.once("secureConnect", () => ready(secure));
      secure.on("error", (err) => close(`tls error: ${err.code ?? err.message}`));
    });
  }

  let closed = false;
  const close = (why) => {
    if (closed) return;
    closed = true;
    active--;
    log(`[${id}] close (${why}, active ${active})`);
    upstream?.destroy();
    tcp.destroy();
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
      ws.close(1000);
    }
  };

  tcp.on("timeout", () => close("idle timeout"));
  tcp.on("error", (err) => close(`tcp error: ${err.code ?? err.message}`));
  tcp.on("close", () => close("tcp closed"));
  ws.on("error", (err) => close(`ws error: ${err.message}`));
  ws.on("close", () => close("ws closed"));
}

server.listen(PORT, HOST, () => {
  log(`postgres relay listening on ws://${HOST}:${PORT}/v1`);
  log(`allowed targets: ${[...ALLOWED_TARGETS].join(", ")}`);
  log(`token required: ${RELAY_TOKEN ? "yes" : "no"}`);
  log(`allowed origins: ${ALLOWED_ORIGINS.join(", ")}`);
  log(`upstream TLS: ${UPSTREAM_TLS}`);
});

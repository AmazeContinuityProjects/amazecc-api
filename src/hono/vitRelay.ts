/**
 * The relay behind Private sign-in.
 *
 * A browser can't open a plain connection to VTOP, so it opens a WebSocket here
 * and we pass the bytes on. The encryption runs between the browser and VIT:
 * the browser checks VIT's certificate itself, so all that reaches this file is
 * sealed. We can see which VIT site is contacted, when, and how much is sent.
 *
 *   wss://<api>/api/relay/vtopcc.vit.ac.in:443
 *
 * It only ever connects to the sites listed below, and refuses anything that
 * isn't TLS so a mistake in the website can't send a password through readable.
 * Nothing about a connection is logged. Off unless VIT_RELAY=1.
 */
import type { IncomingMessage, Server } from "node:http";
import net from "node:net";
import { Transform, pipeline, type Duplex } from "node:stream";
import { WebSocketServer, createWebSocketStream } from "ws";
import { checkRateLimit, getClientIp } from "../lib/rateLimit";

const PATH = "/api/relay/";
export const RELAY_HOSTS: ReadonlySet<string> = new Set([
  "vtopcc.vit.ac.in:443",
  "eventhubcc.vit.ac.in:443",
  "lms.vit.ac.in:443",
]);

/** A whole campus can share one address, so these match the normal sign-in's network limit. */
const PER_NETWORK_PER_MINUTE = 60;
const MAX_FRAME_BYTES = 1024 * 1024;
const MAX_CONNECTION_BYTES = 20 * 1024 * 1024;
const IDLE_MS = 30_000;
const MAX_LIFETIME_MS = 3 * 60_000;
const TLS_HANDSHAKE = 0x16;

type Connect = (host: string, port: number) => net.Socket;

/** Counts bytes, and with `tlsOnly` ends the connection unless it opens with a TLS handshake. */
function guard(tlsOnly: boolean): Transform {
  let total = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      if (tlsOnly && total === 0 && chunk.length > 0 && chunk[0] !== TLS_HANDSHAKE) {
        return done(new Error("not TLS"));
      }
      total += chunk.length;
      if (total > MAX_CONNECTION_BYTES) return done(new Error("too much data"));
      done(null, chunk);
    },
  });
}

function refuse(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function clientIp(req: IncomingMessage): string {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  const ip = getClientIp(new Request("http://relay/", { headers }));
  return ip === "unknown" ? (req.socket.remoteAddress ?? ip) : ip;
}

export const relayEnabled = (): boolean => process.env.VIT_RELAY === "1";

export function attachVitRelay(server: Server, connect: Connect = (host, port) => net.connect({ host, port })): void {
  if (!relayEnabled()) return;
  const maxConnections = Number.parseInt(process.env.VIT_RELAY_MAX ?? "", 10) || 100;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false });
  let open = 0;

  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    const target = (req.url ?? "").split("?")[0];
    const site = target.startsWith(PATH) ? target.slice(PATH.length) : "";
    if (!RELAY_HOSTS.has(site)) return refuse(socket, "404 Not Found");
    if (open >= maxConnections) return refuse(socket, "503 Service Unavailable");
    if (!checkRateLimit(`relay:${clientIp(req)}`, PER_NETWORK_PER_MINUTE, 60_000).allowed) {
      return refuse(socket, "429 Too Many Requests");
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      open++;
      const [host, port] = site.split(":");
      const browser = createWebSocketStream(ws);
      const vit = connect(host, Number(port));
      const lifetime = setTimeout(() => vit.destroy(new Error("open too long")), MAX_LIFETIME_MS);
      vit.setTimeout(IDLE_MS, () => vit.destroy(new Error("idle")));
      ws.once("close", () => {
        open--;
        clearTimeout(lifetime);
        vit.destroy();
      });
      // Either side ending, or any error, closes both. Errors carry no detail on purpose.
      const done = () => {
        vit.destroy();
        ws.close();
      };
      pipeline(browser, guard(true), vit, done);
      pipeline(vit, guard(false), browser, done);
    });
  });
}

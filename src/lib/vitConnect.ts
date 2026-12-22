import https from "node:https";
import net from "node:net";
import type { Duplex } from "node:stream";
import tls from "node:tls";

/** Give up on the proxy after this long; a healthy one takes well under 1s. */
const PROXY_TIMEOUT_MS = 4_000;
const DIRECT_TIMEOUT_MS = 15_000;
/** After a proxy failure, go direct for this long before trying it again. */
const PROXY_RETRY_MS = 30_000;

/** Without a listener, a late socket error would crash the process. */
const ignoreLateErrors = () => {};

let proxyDownUntil = 0;
const directFallback = new WeakSet<object>();

/** Open a TLS connection inside an HTTP CONNECT tunnel. */
function connectThroughProxy(proxyUrl: string, options: tls.ConnectionOptions): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const proxy = new URL(proxyUrl);
    const target = `${options.host}:${options.port}`;
    const raw = net.connect({ host: proxy.hostname, port: Number(proxy.port || 80) });
    raw.on("error", ignoreLateErrors);
    let secure: tls.TLSSocket | undefined;

    const fail = (err: Error) => {
      clearTimeout(timer);
      secure?.destroy();
      raw.destroy();
      reject(err);
    };
    const onClose = () => fail(new Error("proxy closed the connection"));
    const timer = setTimeout(() => fail(new Error("proxy timed out")), PROXY_TIMEOUT_MS);

    let head = "";
    const onData = (chunk: Buffer) => {
      head += chunk.toString("latin1");
      if (!head.includes("\r\n\r\n")) {
        if (head.length > 16_384) fail(new Error("proxy sent an oversized reply"));
        return;
      }
      raw.off("data", onData);
      const status = /^HTTP\/1\.[01] (\d{3})/.exec(head)?.[1];
      if (!status?.startsWith("2")) return fail(new Error(`proxy replied ${status ?? "with garbage"}`));

      raw.off("close", onClose);
      raw.off("error", fail);
      const socket = tls.connect({ ...options, socket: raw });
      secure = socket;
      socket.on("error", ignoreLateErrors);
      socket.once("error", fail);
      socket.once("close", onClose);
      socket.once("secureConnect", () => {
        clearTimeout(timer);
        socket.off("error", fail);
        socket.off("close", onClose);
        resolve(socket);
      });
    };
    raw.once("error", fail);
    raw.once("close", onClose);
    raw.on("data", onData);
    raw.once("connect", () => raw.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
  });
}

function connectDirect(options: tls.ConnectionOptions): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(options);
    const timer = setTimeout(() => socket.destroy(new Error("direct connection timed out")), DIRECT_TIMEOUT_MS);
    socket.on("error", ignoreLateErrors);
    socket.once("error", reject);
    socket.once("close", () => clearTimeout(timer));
    socket.once("secureConnect", () => {
      clearTimeout(timer);
      socket.off("error", reject);
      resolve(socket);
    });
  });
}

/**
 * Connect to a VIT host through the proxy, or directly while the proxy is
 * down. The choice is made before any HTTP bytes are sent, so a request is
 * never replayed. Both paths verify VIT's certificate.
 */
export async function connectVit(proxyUrl: string, options: tls.ConnectionOptions): Promise<tls.TLSSocket> {
  if (Date.now() >= proxyDownUntil) {
    try {
      const socket = await connectThroughProxy(proxyUrl, options);
      if (proxyDownUntil !== 0) console.log("[vit] proxy is back; using it again");
      proxyDownUntil = 0;
      return socket;
    } catch (err: unknown) {
      if (proxyDownUntil === 0) {
        console.warn(`[vit] proxy failed (${err instanceof Error ? err.message : String(err)}); connecting directly`);
      }
      proxyDownUntil = Date.now() + PROXY_RETRY_MS;
    }
  }
  const socket = await connectDirect(options);
  directFallback.add(socket);
  return socket;
}

type AgentCallback = (err: Error | null, stream: Duplex) => void;

export class VitProxyAgent extends https.Agent {
  constructor(private readonly proxyUrl: string, options: https.AgentOptions) {
    super(options);
  }

  createConnection(options: https.RequestOptions, callback?: AgentCallback): undefined {
    connectVit(this.proxyUrl, options as tls.ConnectionOptions).then(
      (socket) => callback?.(null, socket),
      (err: Error) => callback?.(err, undefined as unknown as Duplex),
    );
    return undefined;
  }

  // Do not pool direct sockets, so traffic returns to the proxy once it recovers.
  keepSocketAlive(socket: tls.TLSSocket): boolean {
    if (directFallback.has(socket)) return false;
    const base = https.Agent.prototype as unknown as { keepSocketAlive(this: https.Agent, s: tls.TLSSocket): boolean };
    return base.keepSocketAlive.call(this, socket);
  }
}

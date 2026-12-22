import { stream, type ServerBridge } from "almostnode";

const { Buffer, Duplex } = stream;
type Buffer = InstanceType<typeof Buffer>;

/**
 * Preview pages and the host share an origin, so WebSocket traffic between
 * them travels over this BroadcastChannel. The preview client turns
 * `new WebSocket(...)` aimed at a virtual server into these messages.
 */
export const WEBSOCKET_CHANNEL = "sandpack-almostnode-ws";

export type WebSocketToHost =
  | { type: "open"; id: string; port: number; url: string; protocols: string[] }
  | { type: "send"; id: string; data: string | ArrayBuffer }
  | { type: "close"; id: string; code?: number; reason?: string };

export type WebSocketToPreview =
  | { type: "open"; id: string; protocol: string }
  | { type: "message"; id: string; data: string | ArrayBuffer }
  | { type: "close"; id: string; code: number; reason: string };

const OPCODE = {
  continuation: 0x0,
  text: 0x1,
  binary: 0x2,
  close: 0x8,
  ping: 0x9,
  pong: 0xa,
} as const;

/** Client frames must be masked (RFC 6455 section 5.3) */
const encodeClientFrame = (opcode: number, payload: Uint8Array): Buffer => {
  const length = payload.length;
  const lengthBytes = length < 126 ? 0 : length < 65536 ? 2 : 8;
  const frame = Buffer.alloc(2 + lengthBytes + 4 + length);
  frame[0] = 0x80 | opcode;
  if (lengthBytes === 0) {
    frame[1] = 0x80 | length;
  } else if (lengthBytes === 2) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(length, 2);
  } else {
    frame[1] = 0x80 | 127;
    frame.writeUInt32BE(Math.floor(length / 2 ** 32), 2);
    frame.writeUInt32BE(length >>> 0, 6);
  }
  const maskOffset = 2 + lengthBytes;
  const mask = crypto.getRandomValues(new Uint8Array(4));
  frame.set(mask, maskOffset);
  for (let i = 0; i < length; i++) {
    frame[maskOffset + 4 + i] = payload[i] ^ mask[i % 4];
  }
  return frame;
};

interface ServerFrame {
  fin: boolean;
  opcode: number;
  payload: Uint8Array;
  size: number;
}

/** Server frames are unmasked; returns undefined until a whole frame arrived */
const decodeServerFrame = (bytes: Uint8Array): ServerFrame | undefined => {
  if (bytes.length < 2) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let length = bytes[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (bytes.length < 4) return undefined;
    length = view.getUint16(2);
    offset = 4;
  } else if (length === 127) {
    if (bytes.length < 10) return undefined;
    length = view.getUint32(2) * 2 ** 32 + view.getUint32(6);
    offset = 10;
  }
  if (bytes.length < offset + length) return undefined;
  return {
    fin: (bytes[0] & 0x80) !== 0,
    opcode: bytes[0] & 0x0f,
    payload: bytes.subarray(offset, offset + length),
    size: offset + length,
  };
};

/**
 * The socket a Node WebSocket server (Vite bundles `ws`) receives in its
 * `upgrade` event. It reads the server's HTTP 101 response and frames from
 * write(), and feeds it masked client frames as `data` events.
 */
class BridgedSocket extends Duplex {
  readable = true;
  remoteAddress = "127.0.0.1";
  remotePort = 0;
  private pending: Uint8Array = new Uint8Array(0);
  private handshake = "";
  private upgraded = false;
  private fragments: Uint8Array[] = [];
  private fragmentOpcode = 0;
  private closed = false;

  constructor(
    private readonly id: string,
    private readonly post: (message: WebSocketToPreview) => void,
  ) {
    super();
  }

  setTimeout(): this {
    return this;
  }
  setNoDelay(): this {
    return this;
  }
  setKeepAlive(): this {
    return this;
  }
  ref(): this {
    return this;
  }
  /** Writes are forwarded at once, so there is nothing to batch */
  cork(): this {
    return this;
  }
  uncork(): this {
    return this;
  }
  unref(): this {
    return this;
  }

  write(
    chunk: Uint8Array | string,
    encodingOrCallback?: string | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void,
  ): boolean {
    const done =
      typeof encodingOrCallback === "function" ? encodingOrCallback : callback;
    this.receive(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    if (done) queueMicrotask(() => done(null));
    return true;
  }

  end(...args: unknown[]): this {
    const chunk = args.find(
      (arg) => typeof arg === "string" || arg instanceof Uint8Array,
    ) as Buffer | string | undefined;
    if (chunk !== undefined) this.write(chunk);
    this.finish(1006, "");
    return this;
  }

  destroy(): this {
    this.finish(1006, "");
    return this;
  }

  /** A message from the preview page, framed as a masked client frame */
  fromPreview(data: string | ArrayBuffer): void {
    const frame =
      typeof data === "string"
        ? encodeClientFrame(OPCODE.text, Buffer.from(data))
        : encodeClientFrame(OPCODE.binary, new Uint8Array(data));
    this.emit("data", frame);
  }

  closeFromPreview(code = 1000, reason = ""): void {
    const payload = Buffer.alloc(2 + Buffer.byteLength(reason));
    payload.writeUInt16BE(code, 0);
    payload.write(reason, 2);
    this.emit("data", encodeClientFrame(OPCODE.close, payload));
  }

  private finish(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.post({ type: "close", id: this.id, code, reason });
    this.emit("end");
    this.emit("close", false);
  }

  private receive(bytes: Uint8Array): void {
    if (!this.upgraded) {
      this.handshake += new TextDecoder().decode(bytes);
      const end = this.handshake.indexOf("\r\n\r\n");
      if (end === -1) return;
      const head = this.handshake.slice(0, end);
      if (!/^HTTP\/1\.1 101/.test(head)) {
        this.finish(1006, head.split("\r\n")[0]);
        return;
      }
      this.upgraded = true;
      const protocol = /^sec-websocket-protocol:\s*(.*)$/im.exec(head)?.[1];
      this.post({ type: "open", id: this.id, protocol: protocol ?? "" });
      bytes = new TextEncoder().encode(this.handshake.slice(end + 4));
    }

    const joined = new Uint8Array(this.pending.length + bytes.length);
    joined.set(this.pending);
    joined.set(bytes, this.pending.length);
    let rest = joined;
    for (
      let frame = decodeServerFrame(rest);
      frame;
      frame = decodeServerFrame(rest)
    ) {
      this.handleFrame(frame);
      rest = rest.subarray(frame.size);
    }
    this.pending = rest.slice();
  }

  private handleFrame({ fin, opcode, payload }: ServerFrame): void {
    if (opcode === OPCODE.ping) {
      this.emit("data", encodeClientFrame(OPCODE.pong, payload));
      return;
    }
    if (opcode === OPCODE.pong) return;
    if (opcode === OPCODE.close) {
      const code = payload.length >= 2 ? (payload[0] << 8) | payload[1] : 1005;
      this.finish(code, new TextDecoder().decode(payload.subarray(2)));
      return;
    }

    if (opcode !== OPCODE.continuation) this.fragmentOpcode = opcode;
    this.fragments.push(payload.slice());
    if (!fin) return;

    const size = this.fragments.reduce((sum, part) => sum + part.length, 0);
    const message = new Uint8Array(size);
    let offset = 0;
    for (const part of this.fragments) {
      message.set(part, offset);
      offset += part.length;
    }
    this.fragments = [];
    this.post({
      type: "message",
      id: this.id,
      data:
        this.fragmentOpcode === OPCODE.text
          ? new TextDecoder().decode(message)
          : message.buffer,
    });
  }
}

interface UpgradableServer {
  emit(event: "upgrade", ...args: unknown[]): boolean;
}

/** The http servers that Node processes started; the bridge keeps them by port */
const serverOnPort = (
  serverBridge: ServerBridge,
  port: number,
): UpgradableServer | undefined => {
  const servers = (
    serverBridge as unknown as { servers: Map<number, { server: unknown }> }
  ).servers;
  const server = servers.get(port)?.server as
    Partial<UpgradableServer> | undefined;
  return typeof server?.emit === "function"
    ? (server as UpgradableServer)
    : undefined;
};

export const startWebSocketBridge = (serverBridge: ServerBridge): void => {
  const channel = new BroadcastChannel(WEBSOCKET_CHANNEL);
  const post = (message: WebSocketToPreview) => channel.postMessage(message);
  const sockets = new Map<string, BridgedSocket>();

  channel.onmessage = ({ data }: MessageEvent<WebSocketToHost>) => {
    if (data.type === "send") {
      sockets.get(data.id)?.fromPreview(data.data);
      return;
    }
    if (data.type === "close") {
      sockets.get(data.id)?.closeFromPreview(data.code, data.reason);
      sockets.delete(data.id);
      return;
    }

    const server = serverOnPort(serverBridge, data.port);
    if (!server) {
      post({ type: "close", id: data.id, code: 1006, reason: "No server" });
      return;
    }
    const socket = new BridgedSocket(data.id, post);
    sockets.set(data.id, socket);
    const key = Buffer.from(
      crypto.getRandomValues(new Uint8Array(16)),
    ).toString("base64");
    const request = Object.assign(new stream.Readable(), {
      method: "GET",
      url: data.url,
      httpVersion: "1.1",
      httpVersionMajor: 1,
      httpVersionMinor: 1,
      socket,
      connection: socket,
      headers: {
        host: `localhost:${data.port}`,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": key,
        ...(data.protocols.length > 0 && {
          "sec-websocket-protocol": data.protocols.join(", "),
        }),
      },
    });
    server.emit("upgrade", request, socket, Buffer.alloc(0));
  };
};

# Postgres from a Sandpack sandbox (WebSocket relay prototype)

Code in a Sandpack sandbox runs in the browser, and browsers cannot open raw
TCP sockets, so a Postgres client in the sandbox cannot reach a database on its
own. This example adds a small relay that turns a WebSocket into a TCP
connection, the same approach as Neon's
[wsproxy](https://github.com/neondatabase/wsproxy) and
[`@neondatabase/serverless`](https://github.com/neondatabase/serverless) driver:

```
sandbox iframe (browser)            relay (Node)               Postgres
@neondatabase/serverless  ── ws ──▶ relay/server.mjs ── tcp ──▶ :5432
 Postgres wire protocol             pipes bytes both ways
 inside binary WS frames
```

The relay does not parse SQL or the Postgres protocol. It checks the request,
dials the target and copies bytes. Its URL shape matches wsproxy
(`/v1?address=host:port`), so the Neon driver works unchanged; only
`neonConfig.wsProxy` points at it.

> This is a prototype. Read [Security](#security) before exposing a relay
> anywhere other than your own machine.

## Run it

```bash
cd examples/postgres-relay
npm install

# 1. Postgres (or use your own and run db/seed.sql against it)
docker compose up -d

# 2. The relay
RELAY_TOKEN=dev-secret npm run relay

# 3. Check the relay from Node
RELAY_TOKEN=dev-secret npm run smoke

# 4. The Sandpack demo, at http://localhost:5173
VITE_RELAY_TOKEN=dev-secret npm run dev
```

The demo renders a `<Sandpack>` whose `/index.js` connects with
`@neondatabase/serverless`, selects from `todos` and prints the rows in the
preview. It uses this fork's `sandpack-react` build when
`sandpack-react/dist` exists (run `yarn build:react` at the repo root),
otherwise the published package.

Demo environment variables: `VITE_RELAY` (default `localhost:8080/v1`, no
scheme), `VITE_RELAY_TOKEN`, `VITE_DATABASE_URL` (default
`postgres://postgres:postgres@127.0.0.1:5432/postgres`). The host in
`DATABASE_URL` is resolved by the relay, not by the browser.

### Driver settings for non-Neon Postgres

```js
neonConfig.wsProxy = (host, port) => `${RELAY}?address=${host}:${port}&token=${TOKEN}`;
neonConfig.useSecureWebSocket = false; // only for ws://localhost; use wss:// otherwise
neonConfig.pipelineConnect = false;    // plain Postgres uses SCRAM, not cleartext passwords
```

## Hosted Postgres (Supabase, RDS, Railway, Neon...)

Hosted databases require TLS. Run the relay with `UPSTREAM_TLS=verify-full`
and allowlist the database host:

```bash
ALLOWED_TARGETS=db.example.com:5432 UPSTREAM_TLS=verify-full RELAY_TOKEN=... npm run relay
```

The relay sends Postgres's `SSLRequest` and runs the TLS handshake itself, so
the driver keeps its default `forceDisablePgSSL = true` and needs no
browser-side TLS library. Put the relay behind `wss://` so the browser-to-relay
hop is encrypted too. Remove `channel_binding=require` from the connection
string: channel binding ties SCRAM to the client's TLS session, and here TLS
ends at the relay.

Neon databases also expose their own WebSocket endpoint. Setting
`VITE_RELAY=""` makes the demo skip the relay and use it, which is a quick way
to try the sandbox against a real hosted database without running anything.

## Relay configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` / `HOST` | `8080` / `127.0.0.1` | Where the relay listens |
| `ALLOWED_TARGETS` | `127.0.0.1:5432,localhost:5432` | Exact `host:port` pairs the relay may dial |
| `RELAY_TOKEN` | unset | When set, clients must send `?token=` |
| `ALLOWED_ORIGINS` | `*` | `Origin` allowlist for the WebSocket handshake |
| `MAX_CONNECTIONS` | `50` | Concurrent connection cap |
| `IDLE_TIMEOUT_MS` | `300000` | Close idle connections |
| `UPSTREAM_TLS` | `off` | `require` or `verify-full` to use TLS from relay to Postgres |
| `UPSTREAM_CA` | unset | PEM file of extra CAs to trust with `verify-full` |

All checks happen before the WebSocket handshake completes, so a rejected
client never gets an open socket.

## Security

A relay like this is a TCP proxy reachable from any web page, so treat it as
one.

- **Allowlist targets.** Never let the client pick an arbitrary
  `host:port`. Without `ALLOWED_TARGETS` the relay becomes an open proxy into
  whatever network it runs in (internal databases, cloud metadata at
  `169.254.169.254`, Redis, SMTP). Allowlist exact pairs, and resolve the
  hostname once and check the IP too if you allow names (DNS rebinding).
- **Authenticate the relay.** Postgres still checks its own password, but the
  relay should not be usable by anyone who finds the URL. The prototype uses a
  shared token in the query string because browsers cannot set headers on a
  WebSocket. Query strings end up in logs, so for real use prefer a
  short-lived signed token (for example a JWT naming the allowed target and
  expiring in minutes), issued by your backend, or carry it in
  `Sec-WebSocket-Protocol`.
- **Origin checks are weak with the hosted bundler.** The WebSocket is opened
  by the sandbox iframe, so the `Origin` the relay sees is the bundler's, for
  example `https://2-19-8-sandpack.codesandbox.io`, shared by every site that
  embeds Sandpack. An origin allowlist only means something with a self-hosted
  bundler on your own domain. It is not a substitute for a token.
- **Credentials live in the sandbox.** Anything in the sandbox files,
  including the connection string, is visible to whoever views the page and is
  sent along with "Open Sandbox". Use a throwaway database or a
  least-privilege role, ideally one per visitor, with statement timeouts and
  row limits.
- **Encrypt off localhost.** Use `wss://` (TLS in front of the relay) for
  anything but local development, and `UPSTREAM_TLS=verify-full` whenever
  the hop from relay to Postgres leaves the machine. `require` encrypts but
  does not check the certificate.
- **Limit abuse.** Cap connections per token or IP, set idle timeouts and
  maximum frame sizes, and log connects and rejections. The prototype has a
  global cap, an idle timeout and a 16 MiB frame limit only.
- **Mixed content and local network access.** Browsers allow `ws://localhost`
  from the HTTPS bundler page, but current Chrome applies Local Network Access
  checks: a public origin such as `*.codesandbox.io` connecting to `localhost`
  either triggers a permission prompt or, in headless Chrome, fails with
  `net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`. Allow the prompt, launch
  Chrome with `--disable-features=LocalNetworkAccessChecks` for local testing,
  or run the relay on a public `wss://` host, which avoids the check and is
  what a real deployment needs anyway.

## Files

- `relay/server.mjs`: the relay (Node, `ws`)
- `scripts/smoke.mjs`: runs a query through the relay from Node
- `demo/`: Vite app that embeds the Sandpack sandbox
- `db/seed.sql`, `docker-compose.yml`: local Postgres with sample data

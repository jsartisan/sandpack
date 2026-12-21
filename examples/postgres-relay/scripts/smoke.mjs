// Runs a query through the relay from Node, the same way the sandbox does in
// the browser. Usage: node scripts/smoke.mjs (with the relay running).
import { Client, neonConfig } from "@neondatabase/serverless";

const RELAY = process.env.RELAY ?? "localhost:8080/v1";
const TOKEN = process.env.RELAY_TOKEN;
const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/postgres";

neonConfig.wsProxy = (host, port) =>
  `${RELAY}?address=${host}:${port}` + (TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : "");
neonConfig.useSecureWebSocket = false; // plain ws:// to a local relay
neonConfig.pipelineConnect = false; // needed for SCRAM auth (non-Neon Postgres)

const client = new Client(DATABASE_URL);
await client.connect();
const { rows } = await client.query("select id, title, done from todos order by id");
console.table(rows);
const { rows: [v] } = await client.query("select version()");
console.log(v.version);
await client.end();

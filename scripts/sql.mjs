// Roda SQL no banco do Naya (uso interno: dados de demonstração e verificações). Lê a senha do .env.local.
// Uso: node scripts/sql.mjs "select 1"   ou   node scripts/sql.mjs --file arquivo.sql
import fs from "node:fs";
import pg from "pg";

const env = Object.fromEntries(fs.readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const ref = fs.readFileSync(new URL("../supabase/.temp/project-ref", import.meta.url), "utf8").trim();
const pooler = new URL(fs.readFileSync(new URL("../supabase/.temp/pooler-url", import.meta.url), "utf8").trim());
const c = new pg.Client({ host: pooler.hostname, port: 5432, user: `postgres.${ref}`, password: env.SUPABASE_DB_PASSWORD, database: "postgres", ssl: { rejectUnauthorized: false } });
await c.connect();
const sql = process.argv[2] === "--file" ? fs.readFileSync(process.argv[3], "utf8") : process.argv[2];
const r = await c.query(sql);
const last = Array.isArray(r) ? r.at(-1) : r;
if (last.rows?.length) console.table(last.rows);
else console.log(last.command, last.rowCount ?? "");
await c.end();

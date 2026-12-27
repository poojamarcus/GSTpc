// Writes .env.local for the local Supabase stack. Refuses to overwrite a hosted set-up.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

if (existsSync(".env.local") && !readFileSync(".env.local", "utf8").includes("SUPABASE_URL=http://127.0.0.1")) {
  console.error(".env.local points at a hosted project. Move it away first.");
  process.exit(1);
}
const s = JSON.parse(execFileSync("npx", ["supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
writeFileSync(".env.local", `APP_URL=http://127.0.0.1:3000
SUPABASE_URL=${s.API_URL}
SUPABASE_PUBLISHABLE_KEY=${s.PUBLISHABLE_KEY}
SUPABASE_SECRET_KEY=${s.SECRET_KEY}
DATABASE_URL=postgres://app_server:local-only@127.0.0.1:54322/postgres
`);
console.log("Wrote .env.local for the local database.");

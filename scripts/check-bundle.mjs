// Fails if a server-only setting, by name or by value, reached the browser files.
import { existsSync, globSync, readFileSync } from "node:fs";

const names = ["SUPABASE_SECRET_KEY", "DATABASE_URL", "DATABASE_CA_CERT", "SUPABASE_PUBLISHABLE_KEY"];
const values = existsSync(".env.local")
  ? readFileSync(".env.local", "utf8").split("\n").filter((l) => /KEY|DATABASE/.test(l)).map((l) => l.slice(l.indexOf("=") + 1)).filter((v) => v.length > 8)
  : [];
const files = globSync(".next/static/**/*.{js,css,map,json}");
if (!files.length) { console.error("No build found. Run npm run build first."); process.exit(1); }
const bad = files.filter((f) => { const t = readFileSync(f, "utf8"); return [...names, ...values, "sb_secret_", "service_role"].some((x) => t.includes(x)); });
if (bad.length) { console.error("Server secrets found in browser files:", bad); process.exit(1); }
console.log(`Checked ${files.length} browser files: no server secrets.`);

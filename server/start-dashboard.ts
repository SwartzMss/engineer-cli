import { DatabaseSync } from "node:sqlite";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { dashboardConfig } from "./config.js";
import { dashboard } from "./dashboard.js";
import { randomSecret } from "./security.js";

process.umask(0o077);
const config = dashboardConfig(process.env);
const { port, host, origin } = config;
const db = new DatabaseSync(process.env.USAGE_DB ?? "usage.sqlite");
db.exec("PRAGMA busy_timeout=3000");
if (
  !db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='daily_usage'",
    )
    .get()
)
  throw new Error("Start the receiver first and check USAGE_DB.");
const initialized =
  db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='administrator'",
    )
    .get() && db.prepare("SELECT 1 FROM administrator").get();
function bootstrap() {
  const directory = join(homedir(), ".engineer-cli");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, "admin-setup-" + port + ".txt");
  if (!existsSync(path))
    writeFileSync(path, randomSecret() + "\n", { flag: "wx", mode: 0o600 });
  const code = readFileSync(path, "utf8").trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(code))
    throw new Error("Invalid admin setup file");
  console.log("One-time setup code file: " + path);
  return { code, used: () => rmSync(path, { force: true }) };
}
dashboard(db, initialized ? undefined : bootstrap(), config).listen(
  port,
  host,
  () => console.log(origin.href),
);

import { DatabaseSync } from "node:sqlite";
import { dashboardConfig } from "./config.js";
import { dashboard } from "./dashboard.js";

process.umask(0o077);
const config = dashboardConfig(process.env);
const { port, host, origin } = config;
const db = new DatabaseSync(process.env.USAGE_DB ?? "usage.sqlite", {
  readOnly: true,
});
db.exec("PRAGMA busy_timeout=3000");
if (
  !db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='daily_usage'",
    )
    .get()
)
  throw new Error("Start the receiver first and check USAGE_DB.");
dashboard(db, config).listen(port, host, () => console.log(origin.href));

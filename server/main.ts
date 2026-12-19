import { receiver } from "./receiver.js";

process.umask(0o077);
const port = Number(process.env.PORT ?? 8787);
const server = receiver(process.env.USAGE_DB ?? "usage.sqlite", process.env.USAGE_SECRET ?? "");
server.listen(port, "127.0.0.1", () => console.log("Listening at http://127.0.0.1:" + port + "/v1/usage"));

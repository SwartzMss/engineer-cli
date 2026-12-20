import { bindAddress, positive } from "./config.js";
import { receiver } from "./receiver.js";

process.umask(0o077);
const port = positive(process.env.PORT, 8787);
const host = bindAddress(process.env.USAGE_HOST);
const server = receiver(
  process.env.USAGE_DB ?? "usage.sqlite",
  process.env.USAGE_SECRET ?? "",
  {
    registrations: positive(process.env.USAGE_REGISTER_RPM, 60),
    requests: positive(process.env.USAGE_TOKEN_RPM, 30),
  },
);
server.listen(port, host, () =>
  console.log("Receiver listening on", host, port),
);

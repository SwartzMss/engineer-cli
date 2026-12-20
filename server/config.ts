import { isIP } from "node:net";
import { internalHost, receiverUrl } from "../src/api/endpoint.js";

export function positive(
  value: string | undefined,
  fallback: number,
  max = 65535,
) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max)
    throw new Error("Expected a positive integer up to " + max);
  return n;
}

export function bindAddress(value = "127.0.0.1") {
  if (
    !isIP(value) ||
    !(internalHost(value) || value === "0.0.0.0" || value === "::")
  )
    throw new Error(
      "Use a private or loopback bind IP, or an explicit wildcard.",
    );
  return value;
}

export function dashboardConfig(env: NodeJS.ProcessEnv) {
  const host = bindAddress(env.DASHBOARD_HOST);
  const port = positive(env.DASHBOARD_PORT, 8788);
  if ((host === "0.0.0.0" || host === "::") && !env.DASHBOARD_ORIGIN)
    throw new Error("DASHBOARD_ORIGIN is required for wildcard listeners.");
  const origin = new URL(
    env.DASHBOARD_ORIGIN ??
      "http://" + (isIP(host) === 6 ? "[" + host + "]" : host) + ":" + port,
  );
  if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  )
    throw new Error(
      "DASHBOARD_ORIGIN must be an HTTP(S) origin without a path.",
    );
  const value = env.USAGE_PUBLIC_ENDPOINT;
  const endpoint = value ? receiverUrl(value, value) : null;
  const endpointRequiresEnv =
    !!endpoint?.startsWith("http:") &&
    !internalHost(new URL(endpoint).hostname);
  return { host, port, origin, endpoint, endpointRequiresEnv };
}

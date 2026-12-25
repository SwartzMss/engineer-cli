import { isIP } from "node:net";

// HTTP is intentionally limited to loopback, private networks and explicitly
// configured DNS origins. Never send credentials to a redirect destination.
export function internalHost(host: string) {
  const address = host.replace(/^\[|\]$/g, "");
  if (isIP(address) === 4) {
    const [first, second] = address.split(".").map(Number);
    return (
      first === 10 ||
      first === 127 ||
      (first === 172 && second! >= 16 && second! <= 31) ||
      (first === 192 && second === 168)
    );
  }
  if (isIP(address) === 6)
    return address === "::1" || /^f[cd][0-9a-f]{2}:/i.test(address);
  return address === "localhost" || address.endsWith(".internal");
}

function validateEndpoint(
  value: string,
  allowedPaths: readonly string[],
  trusted?: string,
) {
  const url = new URL(value);
  const allowed =
    url.protocol === "https:" ||
    (url.protocol === "http:" &&
      (internalHost(url.hostname) ||
        (!isIP(url.hostname.replace(/^\[|\]$/g, "")) &&
          trusted !== undefined &&
          url.origin === new URL(trusted).origin)));
  if (
    !/^[a-z0-9._:\[\]-]+$/i.test(url.hostname) ||
    !allowed ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !allowedPaths.includes(url.pathname)
  )
    throw new Error("Invalid receiver endpoint");
  return url;
}

export function receiverUrl(value: string, trusted?: string) {
  return validateEndpoint(value, ["/v1/usage"], trusted).href;
}

export function feedbackUrl(value: string, trusted?: string) {
  const url = validateEndpoint(value, ["/v1/usage", "/v1/feedback"], trusted);
  url.pathname = "/v1/feedback";
  return url.href;
}

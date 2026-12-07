// Addresses to paste into the Bar app: the listener's own host, or this machine's addresses when it listens on
// every interface (0.0.0.0 or ::, which can't be pasted).
import { isIPv6 } from "node:net";
import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";

const ANY = new Set(["0.0.0.0", "::"]);

/** A URL for a host and port; IPv6 literals go in brackets. */
export function urlFor(host: string, port: number): string {
  return `http://${isIPv6(host) ? `[${host}]` : host}:${port}`;
}

export function listensEverywhere(host: string): boolean {
  return ANY.has(host);
}

export function isLoopback(host: string): boolean {
  return host === "localhost" || host === "::1" || host.startsWith("127.");
}

/**
 * The addresses a Bar could use to reach the listener, IPv4 first. For a listener on every interface: each external
 * address of this machine (IPv6 too when bound to ::), leaving out link-local IPv6, which needs a zone the Bar can't use.
 */
export function barAddresses(host: string, port: number, interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()): string[] {
  if (!listensEverywhere(host)) return [urlFor(host, port)];
  const all = Object.values(interfaces).flatMap((list) => list ?? []);
  const external = all.filter((i) => !i.internal);
  const v4 = external.filter((i) => i.family === "IPv4").map((i) => i.address);
  const v6 = host === "::" ? external.filter((i) => i.family === "IPv6" && !i.address.toLowerCase().startsWith("fe80")).map((i) => i.address) : [];
  return [...new Set([...v4, ...v6])].map((a) => urlFor(a, port));
}

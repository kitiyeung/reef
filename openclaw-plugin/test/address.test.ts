// Addresses for the Bar app's settings: pasteable URLs, never 0.0.0.0, IPv6 in brackets.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { NetworkInterfaceInfo } from "node:os";
import { barAddresses, isLoopback, urlFor } from "../src/address.js";

const iface = (address: string, family: "IPv4" | "IPv6", internal = false) => ({ address, family, internal }) as NetworkInterfaceInfo;

const MACHINE = {
  lo: [iface("127.0.0.1", "IPv4", true), iface("::1", "IPv6", true)],
  eth0: [iface("192.0.2.7", "IPv4"), iface("2001:db8::7", "IPv6"), iface("fe80::1", "IPv6")],
  wlan0: [iface("198.51.100.9", "IPv4")],
  down: undefined,
};

test("urlFor brackets IPv6 literals only", () => {
  assert.equal(urlFor("192.0.2.7", 18791), "http://192.0.2.7:18791");
  assert.equal(urlFor("2001:db8::7", 18791), "http://[2001:db8::7]:18791");
  assert.equal(urlFor("bar-host.local", 1), "http://bar-host.local:1");
});

test("a listener on every interface lists this machine's external addresses, IPv4 first", () => {
  assert.deepEqual(barAddresses("0.0.0.0", 18791, MACHINE), ["http://192.0.2.7:18791", "http://198.51.100.9:18791"]);
  assert.deepEqual(barAddresses("::", 18791, MACHINE), ["http://192.0.2.7:18791", "http://198.51.100.9:18791", "http://[2001:db8::7]:18791"]);
  assert.deepEqual(barAddresses("0.0.0.0", 1, { lo: MACHINE.lo }), []);
  assert.ok(Array.isArray(barAddresses("0.0.0.0", 1)), "reads the real interfaces by default");
});

test("a listener on one host gives that host", () => {
  assert.deepEqual(barAddresses("192.0.2.7", 18791, MACHINE), ["http://192.0.2.7:18791"]);
  assert.deepEqual(barAddresses("2001:db8::7", 18791, MACHINE), ["http://[2001:db8::7]:18791"]);
});

test("loopback hosts", () => {
  for (const h of ["127.0.0.1", "127.1.2.3", "::1", "localhost"]) assert.ok(isLoopback(h), h);
  assert.ok(!isLoopback("192.0.2.7"));
});

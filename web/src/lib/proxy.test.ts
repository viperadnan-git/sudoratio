import { expect, test } from "bun:test";

import {
  describeProxy,
  formatProxy,
  parseProxy,
  withAddress,
} from "@/lib/proxy";
import { presetPolicySchema } from "@/lib/schemas";

const none = parseProxy(null);

test("a proxy URL survives being taken apart and put back", () => {
  for (const url of [
    "http://host:8080",
    "socks5h://me:p%40s%3As%2F@10.0.0.1:1080",
    "socks5://me@[::1]:1080",
    "socks5h://",
  ]) {
    expect(formatProxy(parseProxy(url))).toBe(url);
  }
  expect(parseProxy("http://me:p%40ss@h:1").password).toBe("p@ss");
  expect(formatProxy(none)).toBeNull();
});

test("SOCKS4 has no login", () => {
  const p = { ...parseProxy("socks5h://me:x@h:1"), scheme: "socks4a" };
  expect(formatProxy(p)).toBe("socks4a://h:1");
});

test("a pasted URL fills every field, an address only its own", () => {
  const p = parseProxy("http://me:x@old:1");
  expect(formatProxy(withAddress(p, "new:2"))).toBe("http://me:x@new:2");
  expect(formatProxy(withAddress(p, " socks5h://a:b@new:2 "))).toBe(
    "socks5h://a:b@new:2",
  );
  expect(formatProxy(withAddress(p, "ss://new:2"))).toBe("http://me:x@new:2");
});

test("no type has to be picked first", () => {
  expect(formatProxy(withAddress(none, "h:1"))).toBe("http://h:1");
  let typed = none;
  for (const c of "socks5h://me:x@h:1") {
    // As the input shows it: what is left in the address, plus the next key.
    typed = withAddress(typed, typed.address + c);
  }
  expect(formatProxy(typed)).toBe("socks5h://me:x@h:1");
});

test("descriptions leave the password out", () => {
  expect(describeProxy("socks5h://me:secret@h:1")).toBe("SOCKS5 h:1 as me");
  expect(describeProxy(null)).toBe("No proxy");
});

test("only complete proxies can be saved", () => {
  const ok = (v: string | null) =>
    presetPolicySchema.shape.proxy.safeParse(v).success;
  for (const v of [null, "http://h", "socks5h://a:b@h:1", "socks4a://[::1]:1"])
    expect(ok(v)).toBe(true);
  for (const v of ["socks5h://", "http://a:b@", "http://h:x", "http://a b:1"])
    expect(ok(v)).toBe(false);
});

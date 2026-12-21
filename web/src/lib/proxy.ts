/** A preset's proxy URL, split into what people fill in. */
export interface Proxy {
  scheme: string;
  address: string;
  user: string;
  password: string;
}

/** The `Local DNS` ones look up tracker names on the server, so they are only offered if set. */
export const PROXY_TYPES = [
  { scheme: "http", label: "HTTP" },
  { scheme: "https", label: "HTTPS" },
  { scheme: "socks5h", label: "SOCKS5" },
  { scheme: "socks5", label: "SOCKS5, local DNS", local: true },
  { scheme: "socks4a", label: "SOCKS4" },
  { scheme: "socks4", label: "SOCKS4, local DNS", local: true },
];

export const hasLogin = (scheme: string) => !scheme.startsWith("socks4");

function decode(s = "") {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function parseProxy(url: string | null): Proxy {
  const m = /^(\w+):\/\/(?:([^:@/]*)(?::([^@/]*))?@)?(.*)$/.exec(url ?? "");
  return {
    scheme: m?.[1].toLowerCase() ?? "",
    address: m?.[4] ?? "",
    user: decode(m?.[2]),
    password: decode(m?.[3]),
  };
}

export function formatProxy(p: Proxy): string | null {
  if (!p.scheme) return null;
  const password = p.password && `:${encodeURIComponent(p.password)}`;
  const login = encodeURIComponent(p.user) + password;
  const at = login && hasLogin(p.scheme) ? `${login}@` : "";
  return `${p.scheme}://${at}${p.address.trim()}`;
}

/** Takes a whole pasted URL apart, or just the address. Without a type it is HTTP, as in curl. */
export function withAddress(p: Proxy, input: string): Proxy {
  const text = input.trim();
  if (!text && !p.scheme) return p;
  const scheme = p.scheme || "http";
  const pasted = parseProxy(
    text.includes("://") ? text : `${scheme}://${text}`,
  );
  const known = PROXY_TYPES.some((t) => t.scheme === pasted.scheme);
  const login = pasted.user || pasted.password ? pasted : p;
  return {
    scheme: known ? pasted.scheme : scheme,
    address: pasted.address,
    user: login.user,
    password: login.password,
  };
}

/** For people to read: never has the password. */
export function describeProxy(url: string | null): string {
  const p = parseProxy(url);
  if (!p.scheme) return "No proxy";
  const type = PROXY_TYPES.find((t) => t.scheme === p.scheme)?.label;
  return `${type ?? p.scheme} ${p.address}${p.user && ` as ${p.user}`}`;
}

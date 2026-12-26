import { expect, test } from "bun:test";

import { parseApiUrl } from "@/lib/api-url";

test("API URLs are reduced to a base the API paths can follow", () => {
  for (const [input, url] of [
    [" http://nas.local:8787/ ", "http://nas.local:8787"],
    ["https://example.com/sudoratio//", "https://example.com/sudoratio"],
    ["http://nas.local:8787/api/v1/", "http://nas.local:8787"],
    ["nas.local:8787", null],
    ["ftp://nas.local", null],
    ["http://user:pass@nas.local", null],
    ["http://nas.local/?a=1", null],
    ["", null],
  ] as const) {
    expect(parseApiUrl(input)).toBe(url);
  }
});

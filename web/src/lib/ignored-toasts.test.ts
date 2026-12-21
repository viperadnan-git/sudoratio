import { expect, test } from "bun:test";

import { IGNORE_MS, parseIgnored } from "@/lib/ignored-toasts";

const now = 1_800_000_000_000;

test("only known toasts that are still ignored are kept", () => {
  const raw = JSON.stringify({
    disk: now + 1,
    update: now + IGNORE_MS + 1000,
    trackers: now,
    removed: now + 1,
  });
  expect(parseIgnored(raw, now)).toEqual({
    disk: now + 1,
    update: now + IGNORE_MS + 1000,
  });
});

test("a time saved by a wrong clock can't hide a toast for longer", () => {
  const raw = JSON.stringify({ disk: now + 2 * IGNORE_MS });
  expect(parseIgnored(raw, now)).toEqual({});
});

test("damaged storage ignores nothing", () => {
  for (const raw of [null, "", "{", "null", "[]", "1", '{"disk":"soon"}'])
    expect(parseIgnored(raw, now)).toEqual({});
});

import { expect, test } from "bun:test";
import { SHORTCUTS } from "./shortcut";

const { matches } = SHORTCUTS.search;

const press = (key: string, mods = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

test("slash works only outside text fields", () => {
  expect(matches(press("/"), false)).toBe(true);
  expect(matches(press("/", { shiftKey: true }), false)).toBe(true);
  expect(matches(press("/"), true)).toBe(false);
  expect(matches(press("/", { ctrlKey: true }), false)).toBe(false);
});

test("ctrl or command with k works everywhere", () => {
  expect(matches(press("k", { ctrlKey: true }), true)).toBe(true);
  expect(matches(press("K", { metaKey: true }), false)).toBe(true);
  expect(matches(press("k"), false)).toBe(false);
  expect(matches(press("K", { ctrlKey: true, shiftKey: true }), false)).toBe(
    false,
  );
});

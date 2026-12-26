import { expect, test } from "bun:test";
import { splitMatches } from "./highlight";

test("matches land on odd entries, in any order and case", () => {
  expect(splitMatches("Ubuntu-24.04-desktop", " DESKTOP  ubuntu")).toEqual([
    "",
    "Ubuntu",
    "-24.04-",
    "desktop",
    "",
  ]);
  expect(splitMatches("ubuntu", "ub ubuntu")).toEqual(["", "ubuntu", ""]);
  expect(splitMatches("ubuntu", "  ")).toEqual(["ubuntu"]);
});

test("symbols are plain text", () => {
  expect(splitMatches("a.b", ".")).toEqual(["a", ".", "b"]);
  for (const c of "\\^$.*+?()[]{}|/-&#~@")
    expect(splitMatches(`x${c}y`, c)).toEqual(["x", c, "y"]);
});

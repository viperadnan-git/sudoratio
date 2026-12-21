import { expect, test } from "bun:test";

import { compareVersions } from "@/lib/clients";

test("sorts versions written without their middle dot", () => {
  const versions = ["4.05", "2.94", "4.1.5", "3.00", "4.1.1", "2.82_14160"];
  expect(versions.sort((a, b) => compareVersions(b, a))).toEqual([
    "4.1.5",
    "4.1.1",
    "4.05",
    "3.00",
    "2.94",
    "2.82_14160",
  ]);
});

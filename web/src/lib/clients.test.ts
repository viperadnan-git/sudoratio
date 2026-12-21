import { expect, test } from "bun:test";

import {
  compareVersions,
  copyOfClient,
  defaultClientSwitch,
  renumber,
} from "@/lib/clients";
import type { ClientProfileSummary, Preset } from "@/lib/types";

test("sorts versions by number", () => {
  const versions = ["4.0.5", "2.94", "4.1.5", "3.00", "4.1.1", "2.82_14160"];
  expect(versions.sort((a, b) => compareVersions(b, a))).toEqual([
    "4.1.5",
    "4.1.1",
    "4.0.5",
    "3.00",
    "2.94",
    "2.82_14160",
  ]);
});

test("a new version gets its number in the User-Agent only", () => {
  const settings = (v: string) =>
    `inherits = "2.2.0"\nuser_agent = "Deluge/${v} libtorrent/2.0.11.0"`;
  expect(renumber(settings("2.2.0"), "2.2.0", "3")).toBe(settings("3"));
  expect(renumber(settings("2.0"), "2.0", "3")).toBe(settings("3"));
  expect(renumber('user_agent = "BiglyBT 4.2.0.0;x"', "4.2.0.0", "5")).toBe(
    'user_agent = "BiglyBT 5;x"',
  );
});

test("a duplicated client gets its own name", () => {
  expect(copyOfClient("a", '# x\nclient = "a"\nname = "A"\n')).toBe(
    '# x\nclient = "a-copy"\nname = "A copy"\n',
  );
});

test("a new default client moves only what follows the default", () => {
  const profile = (id: string, isDefault = false) =>
    ({ id, default: isDefault }) as ClientProfileSummary;
  const profiles = [profile("a@1", true), profile("b@1")];
  const preset = (client: string | null, followers: number, active: number) =>
    ({
      policy: { client_profile_id: client },
      rollup: { follower_count: followers, active_follower_count: active },
    }) as Preset;
  const presets = [
    preset(null, 3, 1),
    preset("b@1", 9, 9),
    preset("x@1", 2, 2),
  ];
  const change = defaultClientSwitch(profiles[1], presets, profiles);
  expect([change?.torrents, change?.active]).toEqual([5, 3]);
  expect(defaultClientSwitch(profiles[0], presets, profiles)).toBeNull();
  expect(defaultClientSwitch(profiles[1], [], profiles)).toBeNull();
});

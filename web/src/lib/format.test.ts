import { describe, expect, test } from "bun:test";

import { fmtEta, secondsLeft } from "@/lib/eta";
import {
  downloadProgress,
  fmtBytes,
  fmtCount,
  fmtDuration,
  fmtRatio,
  fmtSpeed,
} from "@/lib/format";
import { ratioStanding } from "@/lib/ratio";
import type { Torrent } from "@/lib/types";

const torrent = (t: Partial<Torrent>) => ({ size: 1000, ...t }) as Torrent;

test("sizes step by 1024, speeds by 1000", () => {
  expect(fmtBytes(null)).toBe("0 B");
  expect(fmtBytes(1024)).toBe("1 KB");
  expect(fmtBytes(1.5 * 1024 ** 4)).toBe("1.5 TB");
  expect(fmtBytes(250.4 * 1024 ** 2)).toBe("250 MB");
  expect(fmtSpeed(1500)).toBe("1.5 KB/s");
});

test("counts go compact from 10,000", () => {
  expect(fmtCount(null)).toBe("—");
  expect(fmtCount(9999)).toBe("9999");
  expect(fmtCount(128_400)).toBe("128K");
});

test("durations keep the two largest units", () => {
  expect(fmtDuration(0)).toBe("0s");
  expect(fmtDuration(59.2)).toBe("1m");
  expect(fmtDuration(3900)).toBe("1h5m");
  expect(fmtDuration(3 * 86_400 + 59)).toBe("3d");
  expect(fmtDuration(-1)).toBe("—");
});

test("ratios drop their decimals from 100", () => {
  expect(fmtRatio(1300, 1000)).toBe("1.30");
  expect(fmtRatio(888_800, 1000)).toBe("889");
  expect(fmtRatio(5, 0)).toBe("–");
});

test("progress only while downloading", () => {
  const t = { size: 100, left: 25 };
  expect(downloadProgress({ ...t, state: "downloading" })).toBe(0.75);
  expect(downloadProgress({ ...t, state: "seeding" })).toBeNull();
});

describe("ratio standing", () => {
  const standing = (state: Torrent["state"], uploaded: number) =>
    ratioStanding(torrent({ state, uploaded }));
  test("is good from 1, whatever the state", () => {
    expect(standing("seeding", 1000)).toBe("good");
    expect(standing("stopped", 1300)).toBe("good");
  });
  test("is low only once it has had a chance", () => {
    expect(standing("seeding", 999)).toBe("low");
    expect(standing("seeding", 99)).toBe("early");
    expect(standing("downloading", 500)).toBe("early");
    expect(standing("stopped", 500)).toBe("stopped");
  });
});

describe("eta", () => {
  test("of a download", () => {
    const t = torrent({ state: "downloading", left: 500, download_speed: 5 });
    expect(secondsLeft(t, -1)).toBe(100);
    expect(secondsLeft({ ...t, download_speed: 0 }, -1)).toBe(Infinity);
  });
  test("of a ratio target", () => {
    const t = torrent({ state: "seeding", uploaded: 1000, upload_speed: 10 });
    expect(secondsLeft(t, 2)).toBe(100);
    expect(secondsLeft(t, 1)).toBe(0);
    expect(secondsLeft(t, -1)).toBeNull();
    expect(secondsLeft({ ...t, state: "queued" }, 2)).toBeNull();
  });
  test("as text", () => {
    expect(fmtEta(null)).toBe("—");
    expect(fmtEta(Infinity)).toBe("∞");
    expect(fmtEta(90)).toBe("1m30s");
  });
});

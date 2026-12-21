import { expect, test } from "bun:test";

import { previousSuccesses, sinceLast } from "@/lib/announces";
import type { AnnounceTrace } from "@/lib/types";

const announce = (seconds: number, uploaded: number, success = true) =>
  ({
    announced_at: seconds * 1000,
    success,
    request: { params: { uploaded, downloaded: 0, left: 0 } },
  }) as AnnounceTrace;

test("failed announces are skipped, not compared with", () => {
  const first = announce(0, 0);
  const failed = announce(10, 500, false);
  const latest = announce(20, 1000);
  expect(previousSuccesses([latest, failed, first])).toEqual([
    first,
    first,
    undefined,
  ]);
  expect(previousSuccesses([latest, failed])).toEqual([undefined, undefined]);
});

test("change and average speed since the last announce", () => {
  const prev = announce(10, 1000);
  const since = (a: AnnounceTrace, p?: AnnounceTrace) =>
    sinceLast(a, p, "uploaded");
  expect(since(announce(20, 3000), prev)).toEqual({ bytes: 2000, speed: 200 });
  expect(since(announce(20, 1000), prev)).toEqual({ bytes: 0, speed: 0 });
  expect(since(announce(20, 400), prev)).toEqual({ bytes: -600, speed: null });
  expect(since(announce(10, 3000), prev)).toEqual({ bytes: 2000, speed: null });
  expect(since(prev)).toEqual({ bytes: null, speed: null });
  const started = { ...announce(20, 0), event: "started" } as AnnounceTrace;
  expect(since(started, prev)).toEqual({ bytes: null, speed: null });
});

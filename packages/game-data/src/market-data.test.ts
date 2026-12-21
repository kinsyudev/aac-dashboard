import assert from "node:assert/strict";
import test from "node:test";

import type { AuctionHistoryDay } from "./market-data";
import { parseMaxAgeMs } from "./http-cache";
import { latestMarketSnapshot, toMarketHistory } from "./market-data";

function day(
  date: string,
  volume: number,
  dailyAverageCopper: number | null,
  rollingAverageCopper: number | null = dailyAverageCopper,
): AuctionHistoryDay {
  return { day: date, volume, dailyAverageCopper, rollingAverageCopper };
}

const days = Array.from({ length: 14 }, (_, index) =>
  day(
    `2026-12-${String(index + 7).padStart(2, "0")}`,
    10 * (index + 1),
    10_000 * (index + 1),
    25_000,
  ),
);

void test("converts copper to gold strings and maps the latest day", () => {
  const snapshot = latestMarketSnapshot({ itemId: 8343, days });

  assert.ok(snapshot);
  assert.equal(snapshot.itemId, 8343);
  assert.equal(snapshot.fetchedAt, "2026-12-20T00:00:00.000Z");
  assert.equal(snapshot.avg24h, "14");
  assert.equal(snapshot.vol24h, "140");
  assert.equal(snapshot.avg7d, "2.5");
  // 140 + 130 + ... + 80
  assert.equal(snapshot.vol7d, "770");
  assert.equal(snapshot.vol14d, "1050");
});

void test("avg14d is volume weighted and skips days without trades", () => {
  const snapshot = latestMarketSnapshot({
    itemId: 1,
    days: [
      day("2026-12-18", 1, 10_000),
      day("2026-12-19", 0, null),
      day("2026-12-20", 3, 20_000),
    ],
  });

  assert.ok(snapshot);
  assert.equal(snapshot.avg14d, "1.75");
  assert.equal(snapshot.avg24h, "2");
});

void test("a day with no trades is a Missing Price, not zero", () => {
  const snapshot = latestMarketSnapshot({
    itemId: 1,
    days: [day("2026-12-20", 0, null, null)],
  });

  assert.ok(snapshot);
  assert.equal(snapshot.avg24h, null);
  assert.equal(snapshot.avg7d, null);
  assert.equal(snapshot.avg14d, null);
});

void test("history is oldest first and only the latest day carries 14d values", () => {
  const history = toMarketHistory({
    itemId: 1,
    days: [...days].reverse(),
  });

  const first = history[0];
  const seventh = history[6];
  const latest = history.at(-1);
  assert.equal(history.length, 14);
  assert.ok(first && seventh && latest);
  assert.equal(first.fetchedAt, "2026-12-07T00:00:00.000Z");
  assert.equal(first.vol7d, null);
  assert.equal(first.avg14d, null);
  assert.equal(seventh.vol7d, "280");
  assert.notEqual(latest.avg14d, null);
});

void test("empty history has no snapshot", () => {
  assert.equal(latestMarketSnapshot({ itemId: 1, days: [] }), null);
});

void test("reads max-age from Cache-Control", () => {
  assert.equal(parseMaxAgeMs("public, max-age=600, s-maxage=600"), 600_000);
  assert.equal(parseMaxAgeMs(null), 600_000);
  assert.equal(parseMaxAgeMs("no-store"), 0);
});

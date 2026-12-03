import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  CraftEntryLike,
  CraftModeMap,
  OverrideMap,
  PriceMap,
  SubcraftMap,
} from "./simulator-upgrade-pricing.ts";
import { pickCheapestCraft } from "./craft-helpers.ts";
import {
  deepCraftCost,
  getItemPrice,
  isForcedAuctionHouseMaterial,
  pickCheapestCraftForItem,
} from "./simulator-upgrade-pricing.ts";

// The uncached recursion that deepCraftCost used before it was memoized: it walks every recipe path
// from scratch, so it is only usable on tiny graphs. The cached version must return the same costs.
function referenceEntryCost(
  entry: CraftEntryLike,
  itemId: number,
  map: SubcraftMap<CraftEntryLike>,
  prices: PriceMap,
  overrides: OverrideMap,
  modes: CraftModeMap,
  visited: Set<number>,
): number {
  const produced =
    entry.products.find((p) => p.item.id === itemId)?.amount ?? 1;
  let total = 0;
  for (const { item, amount } of entry.materials) {
    const craftable =
      !!map[item.id]?.length &&
      (modes[item.id] ?? "craft") === "craft" &&
      !isForcedAuctionHouseMaterial(item) &&
      !visited.has(item.id);
    total +=
      (craftable
        ? referenceDeepCost(
            item.id,
            map,
            prices,
            overrides,
            modes,
            new Set([...visited, itemId]),
          )
        : getItemPrice(item.id, prices, overrides)) * amount;
  }
  return total / produced;
}

function referenceDeepCost(
  itemId: number,
  map: SubcraftMap<CraftEntryLike>,
  prices: PriceMap,
  overrides: OverrideMap,
  modes: CraftModeMap,
  visited: Set<number>,
): number {
  if (visited.has(itemId)) return getItemPrice(itemId, prices, overrides);
  visited.add(itemId);
  const entries = map[itemId];
  if (!entries?.length) return getItemPrice(itemId, prices, overrides);
  const cost = (entry: CraftEntryLike) =>
    referenceEntryCost(
      entry,
      itemId,
      map,
      prices,
      overrides,
      modes,
      new Set(visited),
    );
  return cost(pickCheapestCraft(entries, itemId, cost));
}

function lcg(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

function entry(
  id: number,
  productId: number,
  produced: number,
  materials: [number, number][],
): CraftEntryLike {
  return {
    craft: { id, name: `craft ${id}`, labor: 10, proficiency: null },
    materials: materials.map(([itemId, amount]) => ({
      item: { id: itemId, name: `item ${itemId}` },
      amount,
    })),
    products: [{ item: { id: productId }, amount: produced }],
  };
}

function price(value: number | null) {
  return {
    avg24h: value == null ? null : String(value),
    avg7d: null,
    avg30d: null,
  };
}

void test("cached craft cost matches the uncached recursion on random cyclic recipe graphs", () => {
  const items = 9;
  for (let seed = 1; seed <= 200; seed++) {
    const random = lcg(seed);
    const map: SubcraftMap<CraftEntryLike> = {};
    const prices: PriceMap = new Map();
    for (let id = 1; id <= items + 4; id++) {
      prices.set(
        id,
        price(random() < 0.15 ? null : Math.floor(random() * 100)),
      );
    }
    for (let id = 1; id <= items; id++) {
      if (random() < 0.25) continue;
      map[id] = Array.from({ length: 1 + Math.floor(random() * 3) }, (_, e) =>
        entry(
          id * 10 + e,
          id,
          1 + Math.floor(random() * 2),
          Array.from({ length: 1 + Math.floor(random() * 3) }, () => [
            1 + Math.floor(random() * (items + 4)),
            1 + Math.floor(random() * 3),
          ]),
        ),
      );
    }
    const modes: CraftModeMap = {};
    for (let id = 1; id <= items; id++) if (random() < 0.2) modes[id] = "buy";

    for (let id = 1; id <= items; id++) {
      assert.equal(
        deepCraftCost(id, map, prices, new Map(), modes),
        referenceDeepCost(id, map, prices, new Map(), modes, new Set()),
        `seed ${seed}, item ${id}`,
      );
      const entries = map[id];
      if (entries) {
        const reference = pickCheapestCraft(entries, id, (candidate) =>
          referenceEntryCost(
            candidate,
            id,
            map,
            prices,
            new Map(),
            modes,
            new Set(),
          ),
        );
        assert.equal(
          pickCheapestCraftForItem(entries, id, map, prices, new Map(), modes),
          reference,
          `seed ${seed}, item ${id}`,
        );
      }
    }
  }
});

void test("craft cost stays fast when many items convert into each other", () => {
  // Gem-style conversion families: every gem can be made from ore or from any other gem. The
  // uncached recursion explored every ordering of the family (about 0.4 s at 9 gems, growing ~9x per extra gem).
  const gems = 12;
  const ore = 1000;
  const map: SubcraftMap<CraftEntryLike> = {};
  const prices: PriceMap = new Map([[ore, price(3)]]);
  for (let gem = 1; gem <= gems; gem++) {
    prices.set(gem, price(10 + gem));
    const recipes = [entry(gem * 100, gem, 1, [[ore, 5]])];
    for (let other = 1; other <= gems; other++) {
      if (other !== gem)
        recipes.push(entry(gem * 100 + other, gem, 1, [[other, 1]]));
    }
    map[gem] = recipes;
  }

  const started = performance.now();
  assert.equal(deepCraftCost(1, map, prices, new Map()), 11);
  assert.ok(performance.now() - started < 2000);
});

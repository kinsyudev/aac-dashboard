import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  CraftEntryLike,
  CraftModeMap,
  OverrideMap,
  PriceMap,
  SubcraftMap,
} from "./simulator-upgrade-pricing.ts";
import {
  pickCheapestCraft,
  shouldExpandBreakdownMaterial,
} from "./craft-helpers.ts";
import {
  getCraftEntryUnitCost,
  isForcedAuctionHouseMaterial,
} from "./simulator-upgrade-pricing.ts";

// Starlight Archeum recipes from the live Sealed Delphinad Ring craft data (crafts.forItem 24023).
const COIN = 500;
const DUST = 16349;
const SHARD = 16352;
const CRYSTAL = 16355;
const ESSENCE = 16358;
const MOTES = 25800;

const names: Record<number, string> = {
  [COIN]: "Coin",
  [DUST]: "Starlight Archeum Dust",
  [SHARD]: "Starlight Archeum Shard",
  [CRYSTAL]: "Starlight Archeum Crystal",
  [ESSENCE]: "Starlight Archeum Essence",
  [MOTES]: "Starlight Archeum Motes",
  31644: "Epherium Earth Ring",
  17775: "Gold Ingot",
  31810: "Prismatic Diamond",
};

function recipe(
  id: number,
  productId: number,
  produced: number,
  materials: [number, number][],
): CraftEntryLike {
  return {
    craft: { id, name: `craft ${id}`, labor: 10, proficiency: null },
    materials: materials.map(([itemId, amount]) => ({
      item: { id: itemId, name: names[itemId] ?? `item ${itemId}` },
      amount,
    })),
    products: [{ item: { id: productId }, amount: produced }],
  };
}

const subcraftMap: SubcraftMap<CraftEntryLike> = {
  [DUST]: [
    recipe(2882, DUST, 4, [
      [SHARD, 1],
      [COIN, 4],
    ]),
    recipe(8000658, DUST, 40, [
      [SHARD, 10],
      [COIN, 40],
    ]),
    recipe(9534, DUST, 40, [
      [SHARD, 10],
      [COIN, 40],
    ]),
    recipe(9524, DUST, 10, [
      [MOTES, 50],
      [COIN, 10],
    ]),
  ],
  [SHARD]: [
    recipe(2883, SHARD, 4, [
      [CRYSTAL, 1],
      [COIN, 4],
    ]),
    recipe(8000667, SHARD, 10, [
      [DUST, 50],
      [COIN, 10],
    ]),
    recipe(8000659, SHARD, 40, [
      [CRYSTAL, 10],
      [COIN, 40],
    ]),
    recipe(9535, SHARD, 40, [
      [CRYSTAL, 10],
      [COIN, 40],
    ]),
    recipe(9525, SHARD, 10, [
      [DUST, 50],
      [COIN, 10],
    ]),
  ],
  [CRYSTAL]: [
    recipe(2884, CRYSTAL, 4, [
      [ESSENCE, 1],
      [COIN, 4],
    ]),
    recipe(8000668, CRYSTAL, 10, [
      [SHARD, 50],
      [COIN, 10],
    ]),
    recipe(8000660, CRYSTAL, 40, [
      [ESSENCE, 10],
      [COIN, 40],
    ]),
    recipe(9536, CRYSTAL, 40, [
      [ESSENCE, 10],
      [COIN, 40],
    ]),
    recipe(9526, CRYSTAL, 10, [
      [SHARD, 50],
      [COIN, 10],
    ]),
  ],
  [ESSENCE]: [
    recipe(8000669, ESSENCE, 10, [
      [CRYSTAL, 50],
      [COIN, 10],
    ]),
    recipe(9527, ESSENCE, 10, [
      [CRYSTAL, 50],
      [COIN, 10],
    ]),
  ],
};

// Sealed Delphinad Ring, recipe 8215 (the cheapest one on the live page).
const ringRecipe = recipe(8215, 24023, 1, [
  [31644, 1],
  [17775, 7],
  [ESSENCE, 5],
  [31810, 1],
  [COIN, 1120000],
]);

function marketPrice(value: number) {
  return { avg24h: String(value), avg7d: null, avg30d: null };
}

// Live market averages on 2026-12-03. Motes is overridden to 1g: with that, the cheapest recipes
// loop (Essence from Crystal, Crystal from Essence), which is what froze the page in the browser.
const priceMap: PriceMap = new Map([
  [DUST, marketPrice(5.354335477)],
  [SHARD, marketPrice(5.771666667)],
  [CRYSTAL, marketPrice(23.33228333)],
  [ESSENCE, marketPrice(104.2033533)],
  [MOTES, marketPrice(0.01075)],
]);
const overrideMap: OverrideMap = new Map([[MOTES, 1]]);
const modes: CraftModeMap = { [ESSENCE]: "craft", [CRYSTAL]: "craft" };

/** Walks the tree the way SimulatorCraftBreakdown renders it and counts the cards. */
function countBreakdownCards(
  entry: CraftEntryLike,
  ancestorItemIds: ReadonlySet<number>,
  guard: boolean,
  limit: number,
): number {
  let cards = 1;
  if (limit <= 1) return cards;
  for (const { item } of entry.materials) {
    const subEntries = subcraftMap[item.id];
    if (
      (modes[item.id] ?? "buy") !== "craft" ||
      !subEntries?.length ||
      isForcedAuctionHouseMaterial(item)
    ) {
      continue;
    }
    if (guard && !shouldExpandBreakdownMaterial(item.id, ancestorItemIds)) {
      continue;
    }
    const subEntry = pickCheapestCraft(subEntries, item.id, (candidate, id) =>
      getCraftEntryUnitCost(
        candidate,
        id,
        subcraftMap,
        priceMap,
        overrideMap,
        modes,
      ),
    );
    cards += countBreakdownCards(
      subEntry,
      new Set([...ancestorItemIds, item.id]),
      guard,
      limit - cards,
    );
    if (cards >= limit) return cards;
  }
  return cards;
}

void test("the Ring's cheapest Archeum recipes loop under these prices", () => {
  const pick = (itemId: number) =>
    pickCheapestCraft(subcraftMap[itemId] ?? [], itemId, (candidate, id) =>
      getCraftEntryUnitCost(
        candidate,
        id,
        subcraftMap,
        priceMap,
        overrideMap,
        modes,
      ),
    ).materials[0]?.item.id;

  assert.equal(pick(ESSENCE), CRYSTAL);
  assert.equal(pick(CRYSTAL), ESSENCE);
});

void test("without the loop guard the breakdown never ends", () => {
  const limit = 2_000;
  assert.equal(
    countBreakdownCards(ringRecipe, new Set([24023]), false, limit) >= limit,
    true,
  );
});

void test("with the loop guard the breakdown stops at the repeated item", () => {
  // Ring -> Essence -> Crystal; Crystal's recipe needs Essence again, which is not expanded.
  assert.equal(
    countBreakdownCards(ringRecipe, new Set([24023]), true, 10_000),
    3,
  );
});

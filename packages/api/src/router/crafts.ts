import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod/v4";

import type { MarketPrice } from "@acme/game-data";
import { getCraft, getCraftIndex, getLatestPrices } from "@acme/game-data";

import type {
  CraftWithMaterialsAndProducts,
  RootItemRow,
  SubcraftEntry,
} from "../lib/recipes";
import {
  collectSubcrafts,
  getRootItem,
  getSupportedCraftEntries,
  getSupportedCraftEntriesProducing,
  hasUnsupportedCraftName,
  toCraftRow,
} from "../lib/recipes";
import { memberProcedure } from "../trpc";

export type {
  CraftWithMaterialsAndProducts,
  SubcraftEntry,
} from "../lib/recipes";
export { hasUnsupportedCraftName } from "../lib/recipes";

type CraftDataForItem = {
  item: RootItemRow;
  crafts: CraftWithMaterialsAndProducts[];
  prices: MarketPrice[];
  subcraftsByItemId: Record<number, SubcraftEntry[]>;
} | null;

async function getCraftDataForItem(itemId: number): Promise<CraftDataForItem> {
  const [item, craftsForItem] = await Promise.all([
    getRootItem(itemId),
    getSupportedCraftEntriesProducing([itemId]),
  ]);

  if (!item) return null;
  if (!craftsForItem.length) {
    return { item, crafts: [], prices: [], subcraftsByItemId: {} };
  }

  const { subcraftsByItemId, allMaterialItemIds } = await collectSubcrafts(
    craftsForItem.flatMap((entry) =>
      entry.materials.map((material) => material.item.id),
    ),
    [itemId],
  );

  const prices = await getLatestPrices([itemId, ...allMaterialItemIds]);
  return {
    item,
    crafts: craftsForItem,
    prices: prices.sort((a, b) => a.itemId - b.itemId),
    subcraftsByItemId,
  };
}

export const craftsRouter = {
  all: memberProcedure.query(async () => {
    const { all } = await getCraftIndex();
    return all
      .filter((craft) => !hasUnsupportedCraftName(craft.name))
      .map(toCraftRow);
  }),

  forItem: memberProcedure
    .input(z.number().int())
    .query(({ input }) => getCraftDataForItem(input)),

  forItems: memberProcedure
    .input(z.array(z.number().int()).max(50))
    .query(async ({ input }) => {
      const itemIds = [...new Set(input)];
      const results = await Promise.all(
        itemIds.map(
          async (itemId) =>
            [itemId, await getCraftDataForItem(itemId)] as const,
        ),
      );
      return Object.fromEntries(results) as Record<number, CraftDataForItem>;
    }),

  forCraft: memberProcedure
    .input(z.number().int())
    .query(async ({ input: craftId }) => {
      const gameCraft = await getCraft(craftId);
      if (!gameCraft || hasUnsupportedCraftName(gameCraft.name)) return null;

      const [entry] = await getSupportedCraftEntries([craftId]);
      if (!entry) return null;

      const item =
        gameCraft.primaryProductId != null
          ? await getRootItem(gameCraft.primaryProductId)
          : null;

      const { subcraftsByItemId, allMaterialItemIds } = await collectSubcrafts(
        entry.materials.map((material) => material.item.id),
        gameCraft.primaryProductId != null ? [gameCraft.primaryProductId] : [],
      );

      const pricedItemIds = [
        ...(gameCraft.primaryProductId != null
          ? [gameCraft.primaryProductId]
          : []),
        ...allMaterialItemIds,
      ];
      const prices = await getLatestPrices(pricedItemIds);

      return {
        craft: entry.craft,
        item,
        materials: entry.materials,
        products: entry.products,
        prices,
        subcraftsByItemId,
      };
    }),
} satisfies TRPCRouterRecord;

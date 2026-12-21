import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod/v4";

import type { ItemSummary } from "@acme/game-data";
import {
  getCraftIndex,
  getItem,
  getItemIndex,
  getLatestMarketData,
  getLatestPrices,
  getMarketHistory,
  normalizeName,
} from "@acme/game-data";

import { likePatternToRegExp } from "../lib/like-pattern";
import {
  getCraftableItemIds,
  getSupportedCraftEntries,
  hasUnsupportedCraftName,
} from "../lib/recipes";
import { memberProcedure } from "../trpc";

function byName(a: { name: string }, b: { name: string }) {
  return a.name.localeCompare(b.name);
}

export const itemsRouter = {
  all: memberProcedure.query(async () => (await getItemIndex()).all),

  pricesBatch: memberProcedure
    .input(z.array(z.number().int()))
    .query(({ input }) => {
      if (input.length === 0) return [];
      return getLatestMarketData(input);
    }),

  craftable: memberProcedure.query(async () => {
    const [itemIndex, craftIndex, craftableIds] = await Promise.all([
      getItemIndex(),
      getCraftIndex(),
      getCraftableItemIds(),
    ]);

    return itemIndex.all.flatMap((item) => {
      if (!craftableIds.has(item.id)) return [];
      const craft = (craftIndex.byPrimaryProductId.get(item.id) ?? []).find(
        (candidate) => !hasUnsupportedCraftName(candidate.name),
      );
      return craft ? [{ ...item, labor: craft.labor }] : [];
    });
  }),

  byName: memberProcedure.input(z.string()).query(async ({ input }) => {
    const [itemIndex, craftIndex] = await Promise.all([
      getItemIndex(),
      getCraftIndex(),
    ]);
    const pattern = likePatternToRegExp(input);

    return itemIndex.all
      .filter((item) => pattern.test(item.name))
      .sort(byName)
      .flatMap((item): (ItemSummary & { labor: number | null })[] => {
        const crafts = craftIndex.byPrimaryProductId.get(item.id) ?? [];
        if (crafts.length === 0) return [{ ...item, labor: null }];
        return crafts.map((craft) => ({ ...item, labor: craft.labor }));
      });
  }),

  byExactNames: memberProcedure
    .input(z.array(z.string().min(1)).max(50))
    .query(async ({ input }) => {
      const names = [...new Set(input.map((name) => name.trim()))].filter(
        Boolean,
      );
      if (names.length === 0) return [];

      const { byName: itemsByName } = await getItemIndex();
      const itemRows = names
        .flatMap((name) =>
          (itemsByName.get(normalizeName(name)) ?? []).filter(
            (item) => item.name === name,
          ),
        )
        .sort(byName);
      const prices = await getLatestPrices(itemRows.map((item) => item.id));
      const priceMap = new Map(prices.map((price) => [price.itemId, price]));

      return itemRows.map((item) => ({
        item,
        price: priceMap.get(item.id) ?? null,
      }));
    }),

  search: memberProcedure.input(z.string().min(2)).query(async ({ input }) => {
    const needle = normalizeName(input);
    const { all } = await getItemIndex();
    const matches: ItemSummary[] = all
      .filter((item) => item.name.toLowerCase().includes(needle))
      .sort(byName)
      .slice(0, 25);
    return matches.map(({ id, name, icon, category }) => ({
      id,
      name,
      icon,
      category,
    }));
  }),

  detail: memberProcedure
    .input(z.number().int())
    .query(async ({ input: itemId }) => {
      const [item, priceHistory] = await Promise.all([
        getItem(itemId),
        getMarketHistory(itemId),
      ]);
      if (!item) return null;

      const [craftedBy, usedIn] = await Promise.all([
        getSupportedCraftEntries(item.producedByCraftIds).then((entries) =>
          entries.filter((entry) => entry.craft.primaryProductId === itemId),
        ),
        getSupportedCraftEntries(item.usedInCraftIds),
      ]);

      const materialItemIds = new Set<number>();
      const relatedItemIds = new Set<number>();
      for (const entry of [...craftedBy, ...usedIn]) {
        for (const material of entry.materials) {
          materialItemIds.add(material.item.id);
          relatedItemIds.add(material.item.id);
        }
        for (const product of entry.products) {
          relatedItemIds.add(product.item.id);
        }
      }

      const [latestPrices, craftableIds] = await Promise.all([
        getLatestPrices([...materialItemIds]),
        getCraftableItemIds(),
      ]);

      return {
        item,
        priceHistory,
        craftedBy,
        usedIn,
        craftableItemIds: [...relatedItemIds].filter((id) =>
          craftableIds.has(id),
        ),
        latestPrices,
      };
    }),
} satisfies TRPCRouterRecord;

import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod/v4";

import { getCraftsProducing, getLatestPrices } from "@acme/game-data";

import type { CraftWithMaterialsAndProducts } from "../lib/recipes";
import {
  groupByPrimaryProduct,
  hasUnsupportedCraftName,
  toCraftEntries,
} from "../lib/recipes";
import { memberProcedure } from "../trpc";

const REWARD_PRICE_ITEM_IDS = [32103, 32106, 26880] as const;

export const tradePacksRouter = {
  dataForItems: memberProcedure
    .input(z.object({ itemIds: z.array(z.number().int()).min(1) }))
    .query(async ({ input }) => {
      const crafts = (await getCraftsProducing(input.itemIds)).filter(
        (craft) => !hasUnsupportedCraftName(craft.name),
      );
      // Trade pack recipes keep every Material (some take Elite Trader
      // Tickets), and the page only needs the Materials.
      const entries: CraftWithMaterialsAndProducts[] = (
        await toCraftEntries(crafts)
      )
        .sort((a, b) => a.craft.id - b.craft.id)
        .map((entry) => ({ ...entry, products: [] }));

      const pricedItemIds = [
        ...new Set([
          ...entries.flatMap((entry) =>
            entry.materials.map((material) => material.item.id),
          ),
          ...REWARD_PRICE_ITEM_IDS,
        ]),
      ];

      return {
        craftsByItemId: groupByPrimaryProduct(entries),
        prices: await getLatestPrices(pricedItemIds),
      };
    }),
} satisfies TRPCRouterRecord;

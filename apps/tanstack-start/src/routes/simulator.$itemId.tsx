import type { QueryClient } from "@tanstack/react-query";
import type { inferProcedureOutput } from "@trpc/server";
import type { FormEvent } from "react";
import { Fragment, Suspense, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { z } from "zod";

import type { AppRouter } from "@acme/api";
import { cn } from "@acme/ui";
import { Button } from "@acme/ui/button";
import { Checkbox } from "@acme/ui/checkbox";
import { Input } from "@acme/ui/input";
import { toast } from "@acme/ui/toast";

import type { RecipeOption } from "~/component/material-recipe-picker";
import type { ProficiencyMap } from "~/lib/proficiency";
import type {
  ResealLoopSimulationResult,
  SalvageLoopSimulationResult,
  SimulationResult,
} from "~/lib/simulator";
import type { SimulatorTarget } from "~/lib/simulator-catalog";
import type { MaterialRecipeChoices } from "~/lib/simulator-recipe-preferences";
import type { CraftModeMap, SimulationChain } from "~/lib/simulator-upgrade";
import { InlineState } from "~/component/inline-state";
import { ItemIcon } from "~/component/item-icon";
import { MaterialRecipePicker } from "~/component/material-recipe-picker";
import { PageHeading, PageShell } from "~/component/page-composition";
import { CraftModeToggle } from "~/component/recipe-breakdown";
import { StatCard } from "~/component/stat-card";
import {
  pickCheapestCraft,
  shouldExpandBreakdownMaterial,
} from "~/lib/craft-helpers";
import { COIN_ITEM_ID } from "~/lib/craft-optimizer";
import { canCraftProcGlowing } from "~/lib/glowing-crafts";
import { resolveDelphinadManaSealName } from "~/lib/mana-seal";
import { buildMetaTags, buildPageTitle, getItemIconUrl } from "~/lib/metadata";
import { getDiscountedLabor } from "~/lib/proficiency";
import { piecesMap } from "~/lib/salvage";
import {
  computeResealLoopSimulation,
  computeSimulation,
  detectPieceAndTier,
} from "~/lib/simulator";
import { getSimulatorTargetByItemId } from "~/lib/simulator-catalog";
import { parsePriceOverrideInput } from "~/lib/simulator-price-override";
import {
  applyMaterialRecipeChoices,
  pickPreferredSimulatorRecipe,
  useMaterialRecipeChoices,
  useSimulatorCraftModePreferences,
  useSimulatorRecipePreferences,
} from "~/lib/simulator-recipe-preferences";
import {
  buildRecommendedModes,
  deepCraftCost,
  getCraftEntryUnitCost,
  getItemPrice,
  getMatchingAyanadName,
  getSimulationChain,
  isForcedAuctionHouseMaterial,
  mergePriceMaps,
  pickCheapestCraftForItem,
  useAyanadUpgradeData,
} from "~/lib/simulator-upgrade";
import { useTRPC } from "~/lib/trpc";
import { useUserData } from "~/lib/useUserData";

export const Route = createFileRoute("/simulator/$itemId")({
  params: {
    parse: (p) => ({ itemId: z.coerce.number().int().parse(p.itemId) }),
    stringify: (p) => ({ itemId: String(p.itemId) }),
  },
  loader: async ({ context, params }) => {
    const { trpc, queryClient } = context;
    const data = await queryClient.fetchQuery(
      trpc.crafts.forItem.queryOptions(params.itemId),
    );
    if (!data) {
      notFound({ throw: true });
      throw new Error("Simulator detail loader reached an impossible state.");
    }

    await queryClient.fetchQuery(trpc.profile.getUserData.queryOptions());

    const equip = detectPieceAndTier(data.item.name);
    const manaSealName = equip
      ? resolveDelphinadManaSealName({
          name: data.item.name,
          category: data.item.category,
          equip,
        })
      : null;
    const ayanadItemName = getMatchingAyanadName(data.item.name);

    await Promise.all([
      prefetchCraftDataByExactName(trpc, queryClient, manaSealName),
      prefetchCraftDataByExactName(trpc, queryClient, ayanadItemName),
    ]);

    return data;
  },
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const item = loaderData.item;
    return {
      meta: buildMetaTags({
        title: buildPageTitle(item.name, "Simulator"),
        description: `Simulate the crafting chain, costs, and profitability for ${item.name}.`,
        image: getItemIconUrl(item.icon),
      }),
    };
  },
  component: SimulatorItemPage,
});

function SimulatorItemPage() {
  return (
    <PageShell>
      <Link
        to="/simulator"
        className="text-muted-foreground mb-6 flex items-center gap-1 text-sm hover:underline"
      >
        ← Back to simulator dashboard
      </Link>
      <Suspense
        fallback={
          <InlineState kind="loading">Loading Simulation...</InlineState>
        }
      >
        <SimulatorDetail />
      </Suspense>
    </PageShell>
  );
}

type ForItemOutput = NonNullable<
  inferProcedureOutput<AppRouter["crafts"]["forItem"]>
>;
type CraftMode = "buy" | "craft";
type CraftEntry = ForItemOutput["crafts"][number];
type PriceMap = Map<
  number,
  { avg24h: string | null; avg7d: string | null; avg14d: string | null }
>;
type OverrideMap = Map<number, number>;
type SubcraftMap = ForItemOutput["subcraftsByItemId"];

interface SimulationBaseData {
  chain: SimulationChain;
  mainCraft: CraftEntry;
  ayanadCraft: CraftEntry | null;
  attemptMaterials: CraftEntry["materials"];
  seedWispsPerAttempt: number;
  seedLabor: number;
  costPerAttempt: number;
  laborPerAttempt: number;
  upgradeMaterials: CraftEntry["materials"];
}

interface ResealStrategyData {
  result: ResealLoopSimulationResult | null;
  sealName: string | null;
  sealItem: ForItemOutput["item"] | null;
  sealCraft: CraftEntry | null;
  sealMaterials: CraftEntry["materials"];
  unsupportedReason: string | null;
}

async function prefetchCraftDataByExactName(
  trpc: ReturnType<typeof useTRPC>,
  queryClient: QueryClient,
  itemName: string | null,
) {
  if (!itemName) return null;

  const items = await queryClient.fetchQuery(
    trpc.items.byName.queryOptions(itemName),
  );
  const exactItem =
    items.find((item: { name: string }) => item.name === itemName) ?? null;

  if (exactItem) {
    await queryClient.fetchQuery(
      trpc.crafts.forItem.queryOptions(exactItem.id),
    );
  }

  return exactItem;
}

function formatGold(value: number): string {
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}g`;
}

function formatCount(value: number): string {
  return value.toLocaleString(undefined, {
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
  });
}

function serializePriceMap(map: PriceMap) {
  return [...map.entries()]
    .sort(([a], [b]) => a - b)
    .map(([itemId, price]) => ({ itemId, ...price }));
}

function serializeOverrideMap(map: OverrideMap) {
  return [...map.entries()]
    .sort(([a], [b]) => a - b)
    .map(([itemId, price]) => ({ itemId, price }));
}

function serializeCraftEntry(entry: CraftEntry | null) {
  if (!entry) return null;
  return {
    craft: {
      id: entry.craft.id,
      name: entry.craft.name,
      labor: entry.craft.labor,
      proficiency: entry.craft.proficiency,
    },
    products: entry.products.map(({ item, amount }) => ({
      itemId: item.id,
      name: item.name,
      amount,
    })),
    materials: entry.materials.map(({ item, amount }) => ({
      itemId: item.id,
      name: item.name,
      amount,
    })),
  };
}

const MAX_LABOR_VALUE_STEPS = 10;

function isManaWisp(name: string): boolean {
  return name.toLowerCase().includes("mana wisp");
}

function deepCraftLabor(
  itemId: number,
  subcraftMap: SubcraftMap,
  priceMap: PriceMap,
  overrideMap: OverrideMap,
  proficiencyMap: ProficiencyMap,
  modes: CraftModeMap = {},
  visited = new Set<number>(),
): number {
  if (visited.has(itemId)) return 0;
  visited.add(itemId);

  const entries = subcraftMap[itemId];
  if (!entries?.length) return 0;

  const entry = pickCheapestCraft(entries, itemId, (candidate, productItemId) =>
    getCraftEntryUnitCost(
      candidate,
      productItemId,
      subcraftMap,
      priceMap,
      overrideMap,
      modes,
      new Set(visited),
    ),
  );
  const produced =
    entry.products.find((p) => p.item.id === itemId)?.amount ?? 1;

  let labor = getDiscountedLabor(
    entry.craft.labor,
    entry.craft.proficiency,
    proficiencyMap,
  );

  for (const { item, amount } of entry.materials) {
    const subEntries = subcraftMap[item.id];
    const mode = modes[item.id] ?? "craft";
    if (
      subEntries?.length &&
      mode === "craft" &&
      !isForcedAuctionHouseMaterial(item)
    ) {
      labor +=
        deepCraftLabor(
          item.id,
          subcraftMap,
          priceMap,
          overrideMap,
          proficiencyMap,
          modes,
          new Set(visited),
        ) * amount;
    }
  }

  return labor / produced;
}

function findWispInChain(
  data: ForItemOutput,
  priceMap: PriceMap,
  overrideMap: OverrideMap,
): { id: number; name: string; price: number } | null {
  const subcraftMap = data.subcraftsByItemId;
  const allMaterials: { id: number; name: string }[] = [];

  for (const craft of data.crafts) {
    for (const mat of craft.materials) {
      allMaterials.push({ id: mat.item.id, name: mat.item.name });
    }
  }
  for (const entries of Object.values(subcraftMap)) {
    for (const entry of entries) {
      for (const mat of entry.materials) {
        allMaterials.push({ id: mat.item.id, name: mat.item.name });
      }
    }
  }

  const wisp = allMaterials.find((m) =>
    m.name.toLowerCase().includes("mana wisp"),
  );
  if (!wisp) return null;

  return {
    id: wisp.id,
    name: wisp.name,
    price: getItemPrice(wisp.id, priceMap, overrideMap),
  };
}

function getChosenMaterialUnitCost(
  item: { id: number; name: string },
  subcraftMap: SubcraftMap,
  priceMap: PriceMap,
  overrideMap: OverrideMap,
  modes: CraftModeMap,
): number {
  const isCraftable = !!subcraftMap[item.id]?.length;
  const mode = modes[item.id] ?? "buy";
  if (isCraftable && mode === "craft" && !isForcedAuctionHouseMaterial(item)) {
    return deepCraftCost(item.id, subcraftMap, priceMap, overrideMap, modes);
  }
  return getItemPrice(item.id, priceMap, overrideMap);
}

function getChosenMaterialLabor(
  item: { id: number; name: string },
  subcraftMap: SubcraftMap,
  priceMap: PriceMap,
  overrideMap: OverrideMap,
  proficiencyMap: ProficiencyMap,
  modes: CraftModeMap,
): number {
  const isCraftable = !!subcraftMap[item.id]?.length;
  const mode = modes[item.id] ?? "buy";
  if (isCraftable && mode === "craft" && !isForcedAuctionHouseMaterial(item)) {
    return deepCraftLabor(
      item.id,
      subcraftMap,
      priceMap,
      overrideMap,
      proficiencyMap,
      modes,
    );
  }
  return 0;
}

function isConsumedUpgradeGearMaterial(
  material: { name: string; category?: string | null },
  source: { category: string },
  equip: NonNullable<ReturnType<typeof detectPieceAndTier>>,
): boolean {
  const lower = material.name.toLowerCase();
  if (!lower.includes("delphinad") && !lower.includes("ayanad")) return false;
  if (lower.includes("scroll")) return false;

  if (
    material.category != null &&
    material.category.toLowerCase() === source.category.toLowerCase()
  ) {
    return true;
  }

  if (equip.category === "armor" && equip.piece) {
    return piecesMap[equip.piece].some((token) => lower.includes(token));
  }

  return equip.pieceToken != null && lower.includes(equip.pieceToken);
}

function getSelectedCraftUnitLabor(
  entry: CraftEntry,
  itemId: number,
  subcraftMap: SubcraftMap,
  priceMap: PriceMap,
  overrideMap: OverrideMap,
  proficiencyMap: ProficiencyMap,
  modes: CraftModeMap,
): number {
  const produced =
    entry.products.find((product) => product.item.id === itemId)?.amount ?? 1;

  const batchLabor =
    getDiscountedLabor(
      entry.craft.labor,
      entry.craft.proficiency,
      proficiencyMap,
    ) +
    entry.materials.reduce(
      (sum, { item, amount }) =>
        sum +
        getChosenMaterialLabor(
          item,
          subcraftMap,
          priceMap,
          overrideMap,
          proficiencyMap,
          modes,
        ) *
          amount,
      0,
    );

  return batchLabor / produced;
}

function countManaWispsForItem(
  itemId: number,
  subcraftMap: SubcraftMap,
  priceMap: PriceMap,
  overrideMap: OverrideMap,
  modes: CraftModeMap,
  visited = new Set<number>(),
): number {
  if (visited.has(itemId)) return 0;
  visited.add(itemId);

  const subEntries = subcraftMap[itemId];
  if (!subEntries?.length) return 0;

  const entry = pickCheapestCraft(
    subEntries,
    itemId,
    (candidate, productItemId) =>
      getCraftEntryUnitCost(
        candidate,
        productItemId,
        subcraftMap,
        priceMap,
        overrideMap,
        modes,
        new Set(visited),
      ),
  );
  const produced =
    entry.products.find((p) => p.item.id === itemId)?.amount ?? 1;

  let total = 0;
  for (const { item, amount } of entry.materials) {
    if (isManaWisp(item.name)) {
      total += amount;
      continue;
    }
    if ((modes[item.id] ?? "craft") === "craft") {
      total +=
        countManaWispsForItem(
          item.id,
          subcraftMap,
          priceMap,
          overrideMap,
          modes,
          new Set(visited),
        ) * amount;
    }
  }

  return total / produced;
}

function serializeCraftModes(modes: CraftModeMap): string | undefined {
  const craftIds = Object.entries(modes)
    .filter(([, mode]) => mode === "craft")
    .map(([id]) => Number(id))
    .sort((a, b) => a - b);
  return craftIds.length ? craftIds.join(",") : undefined;
}

function SimulatorDetail() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const loaderData = Route.useLoaderData();
  const { choices: materialRecipes, setMaterialRecipe } =
    useMaterialRecipeChoices();
  // Recipes picked by hand for materials narrow the recipe lists, so every cost below follows them.
  const data = useMemo(
    () => ({
      ...loaderData,
      subcraftsByItemId: applyMaterialRecipeChoices(
        loaderData.subcraftsByItemId,
        materialRecipes,
      ),
    }),
    [loaderData, materialRecipes],
  );
  const { proficiencyMap, overrideMap } = useUserData();
  const simulatorTarget = useMemo(
    () => getSimulatorTargetByItemId(data.item.id),
    [data.item.id],
  );
  const { preferences, setRecipePreference } = useSimulatorRecipePreferences();
  const { modes, setCraftModePreference } = useSimulatorCraftModePreferences(
    simulatorTarget?.wispKey ?? "cloth",
  );
  const [collapsedCraftIds, setCollapsedCraftIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [glowingProcEnabled, setGlowingProcEnabled] = useState(false);
  const [debugCopyState, setDebugCopyState] = useState<string | null>(null);
  const [wispPriceInput, setWispPriceInput] = useState<{
    itemId: number;
    value: string;
  } | null>(null);

  const priceMap: PriceMap = useMemo(
    () => new Map(data.prices.map((p) => [p.itemId, p])),
    [data],
  );
  const equip = useMemo(() => detectPieceAndTier(data.item.name), [data]);
  const setPriceOverride = useMutation(
    trpc.profile.setPriceOverride.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries(
          trpc.profile.getUserData.pathFilter(),
        );
        toast.success("Price override saved.");
      },
      onError: () => toast.error("Failed to save price override."),
    }),
  );

  const wisp = useMemo(
    () => findWispInChain(data, priceMap, overrideMap),
    [data, priceMap, overrideMap],
  );
  const currentWispPriceInput =
    wispPriceInput && wispPriceInput.itemId === wisp?.id
      ? wispPriceInput.value
      : wisp && wisp.price > 0
        ? String(wisp.price)
        : "";
  const manaSealName = useMemo(
    () =>
      equip
        ? resolveDelphinadManaSealName({
            name: data.item.name,
            category: data.item.category,
            equip,
          })
        : null,
    [data.item.category, data.item.name, equip],
  );
  const manaSealItemQuery = useQuery({
    ...trpc.items.byName.queryOptions(manaSealName ?? ""),
    enabled: !!manaSealName,
  });
  const manaSealItem = useMemo(
    () =>
      manaSealItemQuery.data?.find((item) => item.name === manaSealName) ??
      null,
    [manaSealItemQuery.data, manaSealName],
  );
  const manaSealCraftQuery = useQuery({
    ...trpc.crafts.forItem.queryOptions(manaSealItem?.id ?? -1),
    enabled: manaSealItem?.id != null,
  });
  const manaSealCraftData = useMemo(
    () =>
      manaSealCraftQuery.data
        ? {
            ...manaSealCraftQuery.data,
            subcraftsByItemId: applyMaterialRecipeChoices(
              manaSealCraftQuery.data.subcraftsByItemId,
              materialRecipes,
            ),
          }
        : undefined,
    [manaSealCraftQuery.data, materialRecipes],
  );
  const manaSealPriceMap: PriceMap = useMemo(
    () => new Map(manaSealCraftData?.prices.map((p) => [p.itemId, p])),
    [manaSealCraftData],
  );
  const { ayanadItem, ayanadCraftData: rawAyanadCraftData } =
    useAyanadUpgradeData(data.item.name);
  const ayanadCraftData = useMemo(
    () =>
      rawAyanadCraftData
        ? {
            ...rawAyanadCraftData,
            subcraftsByItemId: applyMaterialRecipeChoices(
              rawAyanadCraftData.subcraftsByItemId,
              materialRecipes,
            ),
          }
        : null,
    [rawAyanadCraftData, materialRecipes],
  );
  const ayanadPriceMap: PriceMap = useMemo(
    () => new Map(ayanadCraftData?.prices.map((p) => [p.itemId, p])),
    [ayanadCraftData],
  );
  const upgradePriceMap = useMemo(
    () => mergePriceMaps(priceMap, ayanadPriceMap),
    [ayanadPriceMap, priceMap],
  );

  const selectedRecipeForModes = useMemo(() => {
    if (!simulatorTarget || !data.crafts.length) return null;
    return pickPreferredSimulatorRecipe(
      data.crafts,
      simulatorTarget.wispKey,
      preferences,
      (entry) =>
        getCraftEntryUnitCost(
          entry,
          data.item.id,
          data.subcraftsByItemId,
          priceMap,
          overrideMap,
          modes,
        ),
    );
  }, [data, modes, overrideMap, preferences, priceMap, simulatorTarget]);
  const preferredMainCraft = selectedRecipeForModes?.selected ?? null;

  const ayanadCraft = useMemo(() => {
    if (!ayanadCraftData?.crafts.length || ayanadItem == null || !equip) {
      return null;
    }
    const subcraftMap = ayanadCraftData.subcraftsByItemId;
    const upgradeCrafts = ayanadCraftData.crafts.filter((entry) =>
      entry.materials.some(({ item }) =>
        isConsumedUpgradeGearMaterial(item, data.item, equip),
      ),
    );
    return pickCheapestCraftForItem(
      upgradeCrafts.length ? upgradeCrafts : ayanadCraftData.crafts,
      ayanadItem.id,
      subcraftMap,
      upgradePriceMap,
      overrideMap,
      modes,
    );
  }, [
    ayanadCraftData,
    ayanadItem,
    data.item,
    equip,
    modes,
    overrideMap,
    upgradePriceMap,
  ]);
  const ayanadSubcraftMap = ayanadCraftData?.subcraftsByItemId;
  const manaSealCraft = useMemo(() => {
    if (!manaSealCraftData?.crafts.length || manaSealItem == null) {
      return null;
    }
    return pickCheapestCraftForItem(
      manaSealCraftData.crafts,
      manaSealItem.id,
      manaSealCraftData.subcraftsByItemId,
      manaSealPriceMap,
      overrideMap,
      modes,
    );
  }, [manaSealCraftData, manaSealItem, manaSealPriceMap, modes, overrideMap]);

  // Gold per labor that buy-vs-craft picks trade against. It follows the best strategy's own silver per
  // labor (Dinkelbach iteration, settled over a few renders), so the defaults maximize silver per labor.
  const [laborValue, setLaborValue] = useState({
    itemId: data.item.id,
    gold: 0,
    steps: 0,
  });
  const laborValueGold =
    laborValue.itemId === data.item.id ? laborValue.gold : 0;

  const recommendedModes = useMemo(() => {
    if (!preferredMainCraft || !equip) return {};
    const materials = [
      ...preferredMainCraft.materials,
      ...(manaSealCraft?.materials ?? []),
      ...(ayanadCraft?.materials.filter(
        ({ item }) => !isConsumedUpgradeGearMaterial(item, data.item, equip),
      ) ?? []),
    ];
    const subcraftMap = {
      ...data.subcraftsByItemId,
      ...(manaSealCraftData?.subcraftsByItemId ?? {}),
      ...(ayanadCraftData?.subcraftsByItemId ?? {}),
    };
    const prices = new Map([
      ...priceMap,
      ...manaSealPriceMap,
      ...ayanadPriceMap,
    ]);
    return buildRecommendedModes(materials, subcraftMap, prices, overrideMap, {
      laborValueGold,
      getCraftLabor: (craft) =>
        getDiscountedLabor(craft.labor, craft.proficiency, proficiencyMap),
    });
  }, [
    ayanadCraft,
    ayanadCraftData,
    ayanadPriceMap,
    data,
    equip,
    laborValueGold,
    preferredMainCraft,
    proficiencyMap,
    manaSealCraft,
    manaSealCraftData,
    manaSealPriceMap,
    priceMap,
    overrideMap,
  ]);
  const effectiveModes = useMemo(
    () => ({ ...recommendedModes, ...modes }),
    [recommendedModes, modes],
  );
  const selectedRecipe = useMemo(() => {
    if (!simulatorTarget || !data.crafts.length) return null;
    return pickPreferredSimulatorRecipe(
      data.crafts,
      simulatorTarget.wispKey,
      preferences,
      (entry) =>
        getCraftEntryUnitCost(
          entry,
          data.item.id,
          data.subcraftsByItemId,
          priceMap,
          overrideMap,
          effectiveModes,
        ),
    );
  }, [
    data,
    effectiveModes,
    overrideMap,
    preferences,
    priceMap,
    simulatorTarget,
  ]);
  const mainCraft = selectedRecipe?.selected ?? null;

  // Only the Equipment Designer's Workbench recipe can come out Glowing; forge recipes never do.
  const glowingProcApplies =
    glowingProcEnabled &&
    mainCraft != null &&
    canCraftProcGlowing(mainCraft.craft.id);
  const glowingRecipeAvailable = data.crafts.some((entry) =>
    canCraftProcGlowing(entry.craft.id),
  );

  const simulationData = useMemo(() => {
    if (!equip || !mainCraft || !wisp) return null;

    const subcraftMap = data.subcraftsByItemId;
    const itemName = data.item.name.toLowerCase();

    if (equip.tier !== "delphinad" || !itemName.includes("sealed delphinad")) {
      return null;
    }

    const chain = getSimulationChain(mainCraft, subcraftMap);
    const attemptMaterials = mainCraft.materials.filter(
      ({ item }) => item.id !== chain.keyMaterialId,
    );
    const costPerAttempt = attemptMaterials.reduce(
      (sum, { item, amount }) =>
        sum +
        getChosenMaterialUnitCost(
          item,
          subcraftMap,
          priceMap,
          overrideMap,
          effectiveModes,
        ) *
          amount,
      0,
    );
    const upgradeMaterials = ayanadCraft
      ? ayanadCraft.materials.filter(
          ({ item }) => !isConsumedUpgradeGearMaterial(item, data.item, equip),
        )
      : [];
    const sealedUpgradeCost = upgradeMaterials.reduce(
      (sum, { item, amount }) =>
        sum +
        getChosenMaterialUnitCost(
          item,
          ayanadSubcraftMap ?? subcraftMap,
          upgradePriceMap,
          overrideMap,
          effectiveModes,
        ) *
          amount,
      0,
    );
    const sealedUpgradeLabor =
      (ayanadCraft
        ? getDiscountedLabor(
            ayanadCraft.craft.labor,
            ayanadCraft.craft.proficiency,
            proficiencyMap,
          )
        : 0) +
      upgradeMaterials.reduce(
        (sum, { item, amount }) =>
          sum +
          getChosenMaterialLabor(
            item,
            ayanadSubcraftMap ?? subcraftMap,
            upgradePriceMap,
            overrideMap,
            proficiencyMap,
            effectiveModes,
          ) *
            amount,
        0,
      );
    const seedWispsPerAttempt = chain.keyMaterialId
      ? countManaWispsForItem(
          chain.keyMaterialId,
          subcraftMap,
          priceMap,
          overrideMap,
          effectiveModes,
        )
      : 0;
    const seedLabor = chain.keyMaterialId
      ? deepCraftLabor(
          chain.keyMaterialId,
          subcraftMap,
          priceMap,
          overrideMap,
          proficiencyMap,
          effectiveModes,
        )
      : 0;
    const sealedCraftLabor =
      getDiscountedLabor(
        mainCraft.craft.labor,
        mainCraft.craft.proficiency,
        proficiencyMap,
      ) +
      attemptMaterials.reduce(
        (sum, { item, amount }) =>
          sum +
          getChosenMaterialLabor(
            item,
            subcraftMap,
            priceMap,
            overrideMap,
            proficiencyMap,
            effectiveModes,
          ) *
            amount,
        0,
      );
    const laborPerAttempt = seedLabor + sealedCraftLabor;

    const salvageResult = computeSimulation({
      costPerAttempt,
      sealedUpgradeCost,
      rngTier: equip.tier,
      equip,
      wispPrice: wisp.price,
      laborPerAttempt,
      sealedUpgradeLabor,
      seedWispsPerAttempt,
      glowingProcEnabled: glowingProcApplies,
    });

    let reseal: ResealStrategyData = {
      result: null,
      sealName: manaSealName,
      sealItem: manaSealItem,
      sealCraft: manaSealCraft,
      sealMaterials: [],
      unsupportedReason: null,
    };

    if (!manaSealName) {
      reseal = {
        ...reseal,
        unsupportedReason: "No Delphinad mana seal mapping for this item.",
      };
    } else if (!manaSealItem) {
      reseal = {
        ...reseal,
        unsupportedReason: `Could not find ${manaSealName}.`,
      };
    } else if (!manaSealCraft) {
      reseal = {
        ...reseal,
        unsupportedReason: `No craft data found for ${manaSealName}.`,
      };
    } else {
      const sealSubcraftMap = manaSealCraftData?.subcraftsByItemId ?? {};
      const manaSealCost = getCraftEntryUnitCost(
        manaSealCraft,
        manaSealItem.id,
        sealSubcraftMap,
        manaSealPriceMap,
        overrideMap,
        effectiveModes,
      );
      const manaSealLabor = getSelectedCraftUnitLabor(
        manaSealCraft,
        manaSealItem.id,
        sealSubcraftMap,
        manaSealPriceMap,
        overrideMap,
        proficiencyMap,
        effectiveModes,
      );

      reseal = {
        result:
          manaSealCost > 0
            ? computeResealLoopSimulation({
                rngTier: equip.tier,
                equip,
                wispPrice: wisp.price,
                initialSeedCost: seedWispsPerAttempt * wisp.price,
                initialSealedCraftCost: costPerAttempt,
                initialSeedLabor: seedLabor,
                initialSealedCraftLabor: sealedCraftLabor,
                manaSealCost,
                manaSealLabor,
                sealedUpgradeCost,
                sealedUpgradeLabor,
                glowingProcEnabled: glowingProcApplies,
              })
            : null,
        sealName: manaSealName,
        sealItem: manaSealItem,
        sealCraft: manaSealCraft,
        sealMaterials: manaSealCraft.materials,
        unsupportedReason:
          manaSealCost > 0
            ? null
            : `No usable ingredient price data for ${manaSealName}.`,
      };
    }

    const base: SimulationBaseData = {
      chain,
      mainCraft,
      ayanadCraft,
      attemptMaterials,
      seedWispsPerAttempt,
      seedLabor,
      costPerAttempt,
      laborPerAttempt,
      upgradeMaterials,
    };

    return {
      base,
      salvage: salvageResult,
      reseal,
    };
  }, [
    data,
    equip,
    mainCraft,
    effectiveModes,
    overrideMap,
    priceMap,
    proficiencyMap,
    wisp,
    glowingProcApplies,
    ayanadCraft,
    ayanadSubcraftMap,
    upgradePriceMap,
    manaSealCraft,
    manaSealCraftData,
    manaSealItem,
    manaSealName,
    manaSealPriceMap,
  ]);

  const bestSilverPerLabor = simulationData
    ? Math.max(
        simulationData.salvage.silverPerLaborSalvage,
        simulationData.reseal.result?.silverPerLaborSalvage ??
          Number.NEGATIVE_INFINITY,
      )
    : 0;
  const nextLaborValueGold = Math.max(0, bestSilverPerLabor / 100);
  const laborValueSettled =
    Math.abs(nextLaborValueGold - laborValueGold) <=
    1e-4 * Math.max(1, nextLaborValueGold);
  if (laborValue.itemId !== data.item.id) {
    setLaborValue({ itemId: data.item.id, gold: 0, steps: 0 });
  } else if (!laborValueSettled && laborValue.steps < MAX_LABOR_VALUE_STEPS) {
    setLaborValue({
      itemId: data.item.id,
      gold: nextLaborValueGold,
      steps: laborValue.steps + 1,
    });
  } else if (laborValueSettled && laborValue.steps > 0) {
    setLaborValue({ ...laborValue, steps: 0 });
  }

  if (!simulatorTarget) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeading title="Unsupported simulator Item" />
        <InlineState kind="unavailable">
          The simulator dashboard currently supports the nine representative
          Sealed Delphinad wisp crafts only.
        </InlineState>
        <Link
          to="/simulator"
          className="text-primary mt-4 inline-flex text-sm hover:underline"
        >
          Back to simulator dashboard
        </Link>
      </div>
    );
  }

  if (!equip) {
    return (
      <p className="text-muted-foreground text-sm">
        Could not detect tier/piece for this item.
      </p>
    );
  }

  const { item } = data;
  const exportModes = serializeCraftModes(effectiveModes);
  const isDevelopment = import.meta.env.DEV;
  const copyDebugState = () => {
    const reseal = simulationData?.reseal.result;
    const debugState = {
      capturedAt: new Date().toISOString(),
      item: {
        id: item.id,
        name: item.name,
        category: item.category,
      },
      detectedEquip: equip,
      selectedStrategy: reseal ? "reseal" : "salvage",
      wisp,
      modes: {
        manual: modes,
        recommended: recommendedModes,
        effective: effectiveModes,
        export: exportModes,
      },
      prices: {
        base: serializePriceMap(priceMap),
        manaSeal: serializePriceMap(manaSealPriceMap),
        overrides: serializeOverrideMap(overrideMap),
      },
      selectedCrafts: {
        mainCraft: serializeCraftEntry(mainCraft),
        ayanadCraft: serializeCraftEntry(ayanadCraft),
        manaSealCraft: serializeCraftEntry(manaSealCraft),
      },
      simulationBase: simulationData
        ? {
            chain: simulationData.base.chain,
            seedWispsPerAttempt: simulationData.base.seedWispsPerAttempt,
            seedLabor: simulationData.base.seedLabor,
            costPerAttempt: simulationData.base.costPerAttempt,
            laborPerAttempt: simulationData.base.laborPerAttempt,
            attemptMaterials: simulationData.base.attemptMaterials.map(
              ({ item, amount }) => ({
                itemId: item.id,
                name: item.name,
                amount,
                mode: effectiveModes[item.id] ?? "buy",
                unitCost: getChosenMaterialUnitCost(
                  item,
                  data.subcraftsByItemId,
                  priceMap,
                  overrideMap,
                  effectiveModes,
                ),
                unitLabor: getChosenMaterialLabor(
                  item,
                  data.subcraftsByItemId,
                  priceMap,
                  overrideMap,
                  proficiencyMap,
                  effectiveModes,
                ),
              }),
            ),
            upgradeMaterials: simulationData.base.upgradeMaterials.map(
              ({ item, amount }) => ({
                itemId: item.id,
                name: item.name,
                amount,
                mode: effectiveModes[item.id] ?? "buy",
                unitCost: getChosenMaterialUnitCost(
                  item,
                  ayanadSubcraftMap ?? data.subcraftsByItemId,
                  upgradePriceMap,
                  overrideMap,
                  effectiveModes,
                ),
                unitLabor: getChosenMaterialLabor(
                  item,
                  ayanadSubcraftMap ?? data.subcraftsByItemId,
                  upgradePriceMap,
                  overrideMap,
                  proficiencyMap,
                  effectiveModes,
                ),
              }),
            ),
          }
        : null,
      glowingProcEnabled: glowingProcApplies,
      salvage: simulationData?.salvage ?? null,
      reseal: {
        result: reseal ?? null,
        sealName: simulationData?.reseal.sealName ?? manaSealName,
        unsupportedReason: simulationData?.reseal.unsupportedReason ?? null,
        sealItem: simulationData?.reseal.sealItem
          ? {
              id: simulationData.reseal.sealItem.id,
              name: simulationData.reseal.sealItem.name,
            }
          : null,
        sanity: reseal
          ? {
              expectedTotalCost:
                reseal.initialSetupCost +
                reseal.totalManaSealRetryCost +
                reseal.sealedUpgradeCost,
              totalEvSalvage: reseal.profitSalvage,
              evPerAttemptSalvage: reseal.expectedValueSalvage,
              silverPerLaborSalvage: reseal.silverPerLaborSalvage,
            }
          : null,
      },
    };
    const text = JSON.stringify(debugState, null, 2);
    console.info("Simulator debug state", debugState);

    const clearDebugCopyState = () =>
      window.setTimeout(() => setDebugCopyState(null), 2000);
    void navigator.clipboard.writeText(text).then(
      () => {
        setDebugCopyState("Copied");
        clearDebugCopyState();
      },
      () => {
        setDebugCopyState("Logged to console");
        clearDebugCopyState();
      },
    );
  };
  const saveWispPriceOverride = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!wisp) return;

    const parsed = parsePriceOverrideInput(currentWispPriceInput);
    if (parsed == null) return;

    setPriceOverride.mutate({ itemId: wisp.id, price: parsed });
  };

  const sealedUpgradeCostDetail = simulationData
    ? simulationData.base.upgradeMaterials
        .filter(({ item }) => isForcedAuctionHouseMaterial(item))
        .map(({ item, amount }) => {
          const lineTotal =
            getChosenMaterialUnitCost(
              item,
              ayanadSubcraftMap ?? data.subcraftsByItemId,
              upgradePriceMap,
              overrideMap,
              effectiveModes,
            ) * amount;
          const label =
            amount === 1 ? item.name : `${formatCount(amount)} × ${item.name}`;
          return `${label}: ${gold(lineTotal)}`;
        })
        .join(" + ") || null
    : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeading
        title={item.name}
        subtitle={`${equip.category} · ${equip.tier}${equip.piece ? ` · ${equip.piece}` : ""}`}
        identity={
          item.icon ? (
            <ItemIcon icon={item.icon} name={item.name} size="lg" />
          ) : undefined
        }
        actions={
          <>
            {simulationData && mainCraft && (
              <>
                <Link
                  to="/shoplist"
                  search={{
                    craft: mainCraft.craft.id,
                    qty: 1,
                    simItem: item.id,
                    attempts: simulationData.salvage.variants,
                    strategy: "salvage",
                    sub: exportModes,
                  }}
                  className="text-muted-foreground text-xs hover:underline"
                >
                  Export salvage shoplist →
                </Link>
                {simulationData.reseal.result ? (
                  <Link
                    to="/shoplist"
                    search={{
                      craft: mainCraft.craft.id,
                      qty: 1,
                      simItem: item.id,
                      attempts: simulationData.reseal.result.variants - 1,
                      strategy: "reseal",
                      sub: exportModes,
                    }}
                    className="text-muted-foreground text-xs hover:underline"
                  >
                    Export reseal shoplist →
                  </Link>
                ) : null}
              </>
            )}
            <Link
              to="/craft/$itemId"
              params={{ itemId: item.id }}
              className="text-muted-foreground text-xs hover:underline"
            >
              View craft →
            </Link>
            {isDevelopment ? (
              <button
                type="button"
                onClick={copyDebugState}
                className="text-muted-foreground text-xs hover:underline"
              >
                {debugCopyState ?? "Dump debug state"}
              </button>
            ) : null}
          </>
        }
      />

      {wisp && (
        <form
          onSubmit={saveWispPriceOverride}
          className="flex flex-col gap-3 rounded-md border p-3 text-sm sm:flex-row sm:items-end sm:justify-between"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">Wisp type:</span>
            <span className="font-medium">{wisp.name}</span>
            <span className="text-muted-foreground">·</span>
            <span className="font-medium tabular-nums">
              {wisp.price > 0
                ? `${wisp.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}g`
                : "no price data"}
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">
                Custom price (g)
              </span>
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="e.g. 1.5"
                value={currentWispPriceInput}
                onChange={(event) =>
                  setWispPriceInput({
                    itemId: wisp.id,
                    value: event.target.value,
                  })
                }
                className="w-full sm:w-36"
              />
            </label>
            <Button
              type="submit"
              disabled={parsePriceOverrideInput(currentWispPriceInput) == null}
              loading={setPriceOverride.isPending}
              loadingText="Saving..."
            >
              Save
            </Button>
          </div>
        </form>
      )}

      {simulationData ? (
        <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
          <Checkbox
            checked={glowingProcEnabled}
            onCheckedChange={(checked) =>
              setGlowingProcEnabled(checked === true)
            }
            aria-label="Glowing proc"
            className="mt-0.5"
          />
          <span className="flex min-w-0 flex-col gap-1">
            <span className="text-sm font-medium">Glowing proc</span>
            <span className="text-muted-foreground text-xs">
              Adds an independent 1/20 chance that the sealed Delphinad craft
              comes out Glowing (any variant upgradable). Only the Equipment
              Designer&apos;s Workbench recipe can proc it. Shoplist exports
              keep the existing full attempt counts.
            </span>
            {glowingProcEnabled && !glowingProcApplies ? (
              <span className="text-xs text-amber-600 dark:text-amber-400">
                {glowingRecipeAvailable
                  ? "The selected recipe can't proc Glowing, so it is not applied. Pick the workbench recipe below to use it."
                  : "No recipe for this item can proc Glowing, so it is not applied."}
              </span>
            ) : null}
          </span>
        </label>
      ) : null}

      {data.crafts.length > 0 && (
        <div className="flex flex-col gap-4">
          <h2 className="text-[14px] font-semibold tracking-tight">
            Craft breakdown
          </h2>
          {selectedRecipe ? (
            <RecipePicker
              crafts={data.crafts}
              itemId={data.item.id}
              priceMap={priceMap}
              overrideMap={overrideMap}
              subcraftMap={data.subcraftsByItemId}
              modes={effectiveModes}
              preferences={preferences}
              selectedRecipe={selectedRecipe}
              simulatorTarget={simulatorTarget}
              onSelectRecipe={setRecipePreference}
            />
          ) : null}
          {mainCraft ? (
            <SimulatorCraftBreakdown
              key={mainCraft.craft.id}
              entry={mainCraft}
              itemId={item.id}
              ancestorItemIds={new Set([item.id])}
              priceMap={priceMap}
              overrideMap={overrideMap}
              proficiencyMap={proficiencyMap}
              subcraftMap={data.subcraftsByItemId}
              recipeOptionsMap={loaderData.subcraftsByItemId}
              materialRecipes={materialRecipes}
              setMaterialRecipe={setMaterialRecipe}
              modes={effectiveModes}
              setModes={setCraftModePreference}
              onSavePriceOverride={(itemId, price) =>
                setPriceOverride.mutate({ itemId, price })
              }
              collapsedCraftIds={collapsedCraftIds}
              toggleCollapsed={(craftId) =>
                setCollapsedCraftIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(craftId)) next.delete(craftId);
                  else next.add(craftId);
                  return next;
                })
              }
            />
          ) : null}
        </div>
      )}

      {simulationData ? (
        <SimulationResults
          salvage={simulationData.salvage}
          reseal={simulationData.reseal}
          sealedUpgradeCostDetail={sealedUpgradeCostDetail}
        />
      ) : (
        <p className="text-muted-foreground text-sm">
          {!wisp
            ? "Could not detect mana wisp type from craft chain."
            : equip.tier !== "delphinad" ||
                !data.item.name.toLowerCase().includes("sealed delphinad")
              ? "Simulator currently only supports Sealed Delphinad items."
              : wisp.price === 0
                ? "No market price found for " +
                  wisp.name +
                  ". Set a price override in your profile."
                : "Could not compute simulation — craft chain may not match expected pattern."}
        </p>
      )}
    </div>
  );
}

interface BreakdownContext {
  priceMap: PriceMap;
  overrideMap: OverrideMap;
  proficiencyMap: ProficiencyMap;
  subcraftMap: SubcraftMap;
  /** Every recipe of each material, before recipes picked by hand narrow subcraftMap. */
  recipeOptionsMap: SubcraftMap;
  materialRecipes: MaterialRecipeChoices;
  setMaterialRecipe: (itemId: number, craftId: number | null) => void;
  modes: CraftModeMap;
  setModes: (itemId: number, mode: CraftMode) => void;
  onSavePriceOverride: (itemId: number, price: number) => void;
  collapsedCraftIds: Set<number>;
  toggleCollapsed: (craftId: number) => void;
}

/** Fixed column widths so every level of the tree lines up. */
const BREAKDOWN_COLUMNS = {
  mode: "w-[92px]",
  labor: "w-14",
  unit: "w-20",
  total: "w-24",
  diff: "w-20",
} as const;

function SimulatorCraftBreakdown({
  entry,
  itemId,
  ancestorItemIds,
  ...context
}: BreakdownContext & {
  entry: CraftEntry;
  itemId: number;
  /** Items already expanded above this card, so a recipe loop is shown once instead of forever. */
  ancestorItemIds: ReadonlySet<number>;
}) {
  const { craft, materials } = entry;
  const isCollapsed = context.collapsedCraftIds.has(craft.id);
  const total = materials.reduce(
    (sum, { item, amount }) =>
      sum +
      getChosenMaterialUnitCost(
        item,
        context.subcraftMap,
        context.priceMap,
        context.overrideMap,
        context.modes,
      ) *
        amount,
    0,
  );
  const hasPrices = context.priceMap.size > 0 || context.overrideMap.size > 0;

  return (
    <div className="bg-card overflow-hidden rounded-lg border">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2">
        <button
          type="button"
          onClick={() => context.toggleCollapsed(craft.id)}
          className="text-muted-foreground hover:text-foreground -ml-1 flex size-5 items-center justify-center rounded"
          aria-label={isCollapsed ? "Expand craft" : "Collapse craft"}
          aria-expanded={!isCollapsed}
        >
          <ChevronRight
            className={cn(
              "size-3.5 transition-transform duration-100",
              !isCollapsed && "rotate-90",
            )}
          />
        </button>
        <p className="min-w-0 truncate text-[13px] font-semibold">
          {craft.name}
        </p>
        <CraftMeta craft={craft} proficiencyMap={context.proficiencyMap} />
        <div className="ml-auto flex items-center gap-3 text-[12.5px] tabular-nums">
          {hasPrices ? (
            <span>
              <span className="text-muted-foreground mr-1.5 text-[11.5px]">
                Materials
              </span>
              <span className="font-medium">{formatGold(total)}</span>
            </span>
          ) : null}
          <Link
            to="/craft/$itemId"
            params={{ itemId }}
            className="text-muted-foreground hover:text-foreground text-[11.5px]"
          >
            Full craft →
          </Link>
        </div>
      </div>

      {!isCollapsed ? (
        <div className="overflow-x-auto">
          <div className="min-w-[680px] px-1.5 py-1">
            <div className="text-muted-foreground flex h-7 items-center gap-2 px-1.5 text-[11px] font-medium">
              <span className="flex-1">Material</span>
              <span className={cn(BREAKDOWN_COLUMNS.mode, "text-right")}>
                Source
              </span>
              <span
                className={cn(BREAKDOWN_COLUMNS.labor, "text-right")}
                title="Labor to craft this material"
              >
                Labor
              </span>
              <span className={cn(BREAKDOWN_COLUMNS.unit, "text-right")}>
                Unit
              </span>
              <span className={cn(BREAKDOWN_COLUMNS.total, "text-right")}>
                Total
              </span>
              <span
                className={cn(BREAKDOWN_COLUMNS.diff, "text-right")}
                title="Green: crafting saves gold over buying. Red: crafting costs more."
              >
                Craft vs buy
              </span>
            </div>
            <ul role="tree" aria-label={`Materials for ${craft.name}`}>
              <BreakdownRows
                entry={entry}
                depth={0}
                ancestorItemIds={ancestorItemIds}
                {...context}
              />
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CraftMeta({
  craft,
  proficiencyMap,
}: {
  craft: CraftEntry["craft"];
  proficiencyMap: ProficiencyMap;
}) {
  const labor =
    craft.labor > 0
      ? getDiscountedLabor(craft.labor, craft.proficiency, proficiencyMap)
      : 0;
  if (!craft.proficiency && labor <= 0) return null;
  return (
    <span className="text-muted-foreground shrink-0 text-[11.5px]">
      {[craft.proficiency, labor > 0 ? `${formatCount(labor)} labor` : null]
        .filter(Boolean)
        .join(" · ")}
    </span>
  );
}

function BreakdownRows({
  entry,
  depth,
  ancestorItemIds,
  ...context
}: BreakdownContext & {
  entry: CraftEntry;
  depth: number;
  ancestorItemIds: ReadonlySet<number>;
}) {
  const {
    priceMap,
    overrideMap,
    proficiencyMap,
    subcraftMap,
    recipeOptionsMap,
    materialRecipes,
    setMaterialRecipe,
    modes,
    setModes,
    onSavePriceOverride,
    collapsedCraftIds,
    toggleCollapsed,
  } = context;

  return (
    <>
      {entry.materials.map(({ item, amount }) => {
        const isCoin = item.id === COIN_ITEM_ID;
        const isCraftable = !!subcraftMap[item.id]?.length;
        const forceBuy = isForcedAuctionHouseMaterial(item);
        const canCraft = isCraftable && !forceBuy;
        const mode = modes[item.id] ?? "buy";
        const crafting = mode === "craft" && canCraft;
        const isCustom = overrideMap.get(item.id) != null;
        const buyUnit = getItemPrice(item.id, priceMap, overrideMap);
        const craftUnit = canCraft
          ? deepCraftCost(item.id, subcraftMap, priceMap, overrideMap, modes)
          : 0;
        const unit = crafting ? craftUnit : buyUnit;
        const hasPrice = isCustom || !!priceMap.get(item.id) || isCoin;
        const showValue = hasPrice || crafting;
        // A Gold fee too small to show (under 0.01g) is still counted in the
        // totals; listing it as "0g" on every level only adds noise.
        if (isCoin && unit * amount < 0.005) return null;
        const totalDiff =
          canCraft && hasPrice ? (buyUnit - craftUnit) * amount : null;
        const subEntries = subcraftMap[item.id];
        const subEntry =
          canCraft && subEntries?.length
            ? pickCheapestCraft(subEntries, item.id, (candidate, productId) =>
                getCraftEntryUnitCost(
                  candidate,
                  productId,
                  subcraftMap,
                  priceMap,
                  overrideMap,
                  modes,
                ),
              )
            : null;
        const subLabor =
          crafting && subEntry
            ? getChosenMaterialLabor(
                item,
                subcraftMap,
                priceMap,
                overrideMap,
                proficiencyMap,
                modes,
              )
            : 0;
        const expandable =
          crafting &&
          subEntry != null &&
          shouldExpandBreakdownMaterial(item.id, ancestorItemIds);
        const loops =
          crafting &&
          subEntry != null &&
          !shouldExpandBreakdownMaterial(item.id, ancestorItemIds);
        const expanded =
          expandable && !collapsedCraftIds.has(subEntry.craft.id);

        return (
          <Fragment key={item.id}>
            <li
              role="treeitem"
              aria-level={depth + 1}
              aria-expanded={expandable ? expanded : undefined}
              className={cn(
                "hover:bg-accent/50 flex h-8 items-center gap-2 rounded-md px-1.5 text-[12.5px] transition-colors duration-75",
                isCoin && "text-muted-foreground",
              )}
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <TreeIndent depth={depth} />
                <span className="flex size-4 shrink-0 items-center justify-center">
                  {expandable ? (
                    <button
                      type="button"
                      onClick={() => toggleCollapsed(subEntry.craft.id)}
                      className="text-muted-foreground hover:text-foreground flex size-4 items-center justify-center rounded"
                      aria-label={
                        expanded
                          ? `Collapse ${item.name} recipe`
                          : `Expand ${item.name} recipe`
                      }
                    >
                      <ChevronRight
                        className={cn(
                          "size-3.5 transition-transform duration-100",
                          expanded && "rotate-90",
                        )}
                      />
                    </button>
                  ) : null}
                </span>
                <span className="[&>*]:size-4">
                  <ItemIcon icon={item.icon} name={item.name} size="sm" />
                </span>
                <span className="min-w-0 truncate">
                  {isCoin ? "Gold fee" : item.name}
                  {!isCoin && amount > 1 ? (
                    <span className="text-muted-foreground ml-1 text-[11.5px] tabular-nums">
                      ×{formatCount(amount)}
                    </span>
                  ) : null}
                </span>
                {crafting &&
                subEntry &&
                (recipeOptionsMap[item.id]?.length ?? 0) > 1 ? (
                  <MaterialRecipePicker
                    itemName={item.name}
                    options={buildRecipeOptions(
                      item.id,
                      recipeOptionsMap[item.id] ?? [],
                      context,
                    )}
                    activeCraftId={subEntry.craft.id}
                    manual={materialRecipes[item.id] === subEntry.craft.id}
                    onSelect={(craftId) => setMaterialRecipe(item.id, craftId)}
                  />
                ) : null}
                {crafting && subEntry ? (
                  <CraftMeta
                    craft={subEntry.craft}
                    proficiencyMap={proficiencyMap}
                  />
                ) : null}
              </span>

              <span className={cn(BREAKDOWN_COLUMNS.mode, "flex justify-end")}>
                {canCraft ? (
                  <CraftModeToggle
                    mode={mode}
                    itemName={item.name}
                    onBuy={() => setModes(item.id, "buy")}
                    onCraft={() => setModes(item.id, "craft")}
                  />
                ) : null}
              </span>
              <span
                className={cn(
                  BREAKDOWN_COLUMNS.labor,
                  "text-right text-[11.5px] text-amber-600 tabular-nums dark:text-amber-400",
                )}
              >
                {subLabor > 0 ? `${formatCount(subLabor)}L` : null}
              </span>
              <span className={cn(BREAKDOWN_COLUMNS.unit, "flex justify-end")}>
                {isCoin ? null : showValue ? (
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    aria-label={`${item.name} unit price`}
                    title={
                      isCustom ? "Your Price Override" : "Market Data price"
                    }
                    key={`${item.id}-${unit.toFixed(2)}`}
                    defaultValue={unit > 0 ? unit.toFixed(2) : ""}
                    onBlur={(event) => {
                      const parsed = Number.parseFloat(
                        event.currentTarget.value,
                      );
                      if (
                        Number.isFinite(parsed) &&
                        parsed > 0 &&
                        parsed !== buyUnit
                      ) {
                        onSavePriceOverride(item.id, parsed);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.currentTarget.blur();
                    }}
                    className={cn(
                      "hover:border-input focus:border-ring focus:bg-background h-6 w-full rounded-[5px] border border-transparent bg-transparent px-1.5 text-right text-[12px] tabular-nums outline-none",
                      isCustom && !crafting && "text-primary",
                    )}
                  />
                ) : (
                  <span className="text-muted-foreground text-[11.5px]">
                    No price
                  </span>
                )}
              </span>
              <span
                className={cn(
                  BREAKDOWN_COLUMNS.total,
                  "text-right font-medium tabular-nums",
                )}
              >
                {showValue ? formatGold(unit * amount) : null}
              </span>
              <span
                className={cn(
                  BREAKDOWN_COLUMNS.diff,
                  "text-right text-[11.5px] font-medium tabular-nums",
                  totalDiff != null && totalDiff > 0
                    ? "text-green-600 dark:text-green-400"
                    : totalDiff != null && totalDiff < 0
                      ? "text-red-500"
                      : "text-muted-foreground",
                )}
              >
                {totalDiff == null
                  ? null
                  : totalDiff > 0
                    ? `↓ ${formatGold(totalDiff)}`
                    : totalDiff < 0
                      ? `↑ ${formatGold(Math.abs(totalDiff))}`
                      : "="}
              </span>
            </li>

            {expanded ? (
              <BreakdownRows
                entry={subEntry}
                depth={depth + 1}
                ancestorItemIds={new Set([...ancestorItemIds, item.id])}
                {...context}
              />
            ) : null}
            {loops ? (
              <li className="text-muted-foreground flex h-7 items-center gap-1.5 px-1.5 text-[11.5px]">
                <TreeIndent depth={depth + 1} />
                Recipe loops back to {item.name}, which is already crafted
                above.
              </li>
            ) : null}
          </Fragment>
        );
      })}
    </>
  );
}

/** Every recipe of a material with its cost under the current choices, cheapest first. */
function buildRecipeOptions(
  itemId: number,
  entries: CraftEntry[],
  context: BreakdownContext,
): RecipeOption[] {
  const { subcraftMap, priceMap, overrideMap, proficiencyMap, modes } = context;
  return (
    entries
      .map((entry) => ({
        craftId: entry.craft.id,
        name: entry.craft.name,
        proficiency: entry.craft.proficiency,
        labor:
          entry.craft.labor > 0
            ? getDiscountedLabor(
                entry.craft.labor,
                entry.craft.proficiency,
                proficiencyMap,
              )
            : 0,
        produced:
          entry.products.find((product) => product.item.id === itemId)
            ?.amount ?? 1,
        unitCost: getCraftEntryUnitCost(
          entry,
          itemId,
          subcraftMap,
          priceMap,
          overrideMap,
          modes,
        ),
        ingredients: entry.materials.map(({ item, amount }) => ({
          item,
          amount,
          // Same rule getCraftEntryUnitCost uses, so the preview adds up to the recipe's cost.
          unitCost:
            subcraftMap[item.id]?.length &&
            (modes[item.id] ?? "craft") === "craft" &&
            !isForcedAuctionHouseMaterial(item) &&
            item.id !== itemId
              ? deepCraftCost(
                  item.id,
                  subcraftMap,
                  priceMap,
                  overrideMap,
                  modes,
                  new Set([itemId]),
                )
              : getItemPrice(item.id, priceMap, overrideMap),
        })),
      }))
      // Ties break on the smaller batch, as pickCheapestCraft does, so "Cheapest" matches Auto.
      .sort((a, b) => a.unitCost - b.unitCost || a.produced - b.produced)
  );
}

/** Vertical guide lines, one per tree level, like an outline view. */
function TreeIndent({ depth }: { depth: number }) {
  if (depth <= 0) return null;
  return (
    <span className="flex h-8 shrink-0 self-stretch" aria-hidden="true">
      {Array.from({ length: depth }, (_, index) => (
        <span key={index} className="border-border ml-2 w-3 border-l" />
      ))}
    </span>
  );
}

function RecipePicker({
  crafts,
  itemId,
  priceMap,
  overrideMap,
  subcraftMap,
  modes,
  preferences,
  selectedRecipe,
  simulatorTarget,
  onSelectRecipe,
}: {
  crafts: CraftEntry[];
  itemId: number;
  priceMap: PriceMap;
  overrideMap: OverrideMap;
  subcraftMap: SubcraftMap;
  modes: CraftModeMap;
  preferences: Record<string, number | undefined>;
  selectedRecipe: NonNullable<
    ReturnType<typeof pickPreferredSimulatorRecipe<CraftEntry>>
  >;
  simulatorTarget: SimulatorTarget;
  onSelectRecipe: (
    wispKey: SimulatorTarget["wispKey"],
    craftId: number,
  ) => void;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {crafts.map((entry, index) => {
        const cost = getCraftEntryUnitCost(
          entry,
          itemId,
          subcraftMap,
          priceMap,
          overrideMap,
          modes,
        );
        const isSelected = entry.craft.id === selectedRecipe.selected.craft.id;
        const isCheapest = entry.craft.id === selectedRecipe.cheapest.craft.id;
        const isSaved = entry.craft.id === preferences[simulatorTarget.wispKey];

        return (
          <button
            key={entry.craft.id}
            type="button"
            onClick={() =>
              onSelectRecipe(simulatorTarget.wispKey, entry.craft.id)
            }
            className={`rounded-md border p-3 text-left transition-colors ${
              isSelected ? "border-primary bg-primary/5" : "hover:bg-muted/40"
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium">Recipe {index + 1}</p>
                <p className="text-muted-foreground text-xs">
                  {entry.craft.name}
                </p>
              </div>
              <p className="text-sm font-semibold tabular-nums">{gold(cost)}</p>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {isCheapest ? (
                <span className="rounded bg-green-500/10 px-1.5 py-0.5 text-[11px] font-medium text-green-700 dark:text-green-400">
                  Cheapest
                </span>
              ) : null}
              {isSaved ? (
                <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-400">
                  Saved
                </span>
              ) : null}
              {isSelected ? (
                <span className="bg-primary/10 text-primary rounded px-1.5 py-0.5 text-[11px] font-medium">
                  Selected
                </span>
              ) : null}
            </div>
          </button>
        );
      })}
    </div>
  );
}

function gold(value: number): string {
  return formatGold(value);
}

function pct(value: number): string {
  return (value * 100).toFixed(1) + "%";
}

function resultVariant(value: number) {
  return value > 0 ? "positive" : value < 0 ? "negative" : "neutral";
}

function StrategySummaryCard({
  title,
  result,
  best = false,
}: {
  title: string;
  result: SimulationResult;
  best?: boolean;
}) {
  const hasInitialOnlyGlowingProc =
    result.strategy === "reseal" && result.glowingProcChance > 0;
  const successLabel = hasInitialOnlyGlowingProc
    ? `${pct(result.successRate)} initial`
    : result.glowingProcChance > 0
      ? `${pct(result.successRate)} success`
      : `1/${result.variants} (${pct(result.successRate)})`;

  return (
    <div
      className={`bg-card rounded-lg border p-3.5 ${best ? "border-primary/50" : ""}`}
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-semibold">
          {title}
          {best ? (
            <span className="text-primary ml-2 text-xs font-medium">
              Best silver/labor
            </span>
          ) : null}
        </h3>
        <span className="text-muted-foreground text-[12px]">
          {successLabel}
        </span>
      </div>
      {result.glowingProcChance > 0 ? (
        <p className="text-muted-foreground mb-3 text-xs">
          {hasInitialOnlyGlowingProc
            ? `Initial craft includes the ${pct(result.glowingProcChance)} Glowing proc; reseals are 1/${result.variants} (${pct(1 / result.variants)}).`
            : `Includes ${pct(result.glowingProcChance)} Glowing proc chance.`}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t pt-3 lg:grid-cols-3 [&>*]:border-0 [&>*]:bg-transparent [&>*]:p-0">
        <StatCard
          label="EV / attempt"
          value={gold(result.expectedValueSalvage)}
          variant={resultVariant(result.expectedValueSalvage)}
        />
        <StatCard
          label="Silver/labor"
          value={result.silverPerLaborSalvage.toFixed(2)}
          variant={resultVariant(result.silverPerLaborSalvage)}
        />
        <StatCard
          label="Total labor"
          value={result.totalLabor.toLocaleString()}
        />
      </div>
    </div>
  );
}

function SalvageLoopDetails({
  result,
  sealedUpgradeCostDetail,
}: {
  result: SalvageLoopSimulationResult;
  sealedUpgradeCostDetail: string | null;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      <StatCard label="Initial Seed" value={gold(result.initialSeedCost)} />
      <StatCard
        label="Delphinad Craft Cost"
        value={gold(result.costPerAttempt)}
        detail={`Expected: ${gold(result.expectedAttemptsCost)}`}
      />
      <StatCard
        label="Ayanad Craft Cost"
        value={gold(result.sealedUpgradeCost)}
        detail={sealedUpgradeCostDetail}
      />
      <StatCard
        label="EV per attempt"
        value={gold(result.expectedValueSalvage)}
        variant={resultVariant(result.expectedValueSalvage)}
      />
      <StatCard
        label="Silver per labor"
        value={result.silverPerLaborSalvage.toFixed(2)}
        variant={resultVariant(result.silverPerLaborSalvage)}
      />
    </div>
  );
}

function ResealLoopDetails({
  result,
  sealedUpgradeCostDetail,
}: {
  result: ResealLoopSimulationResult;
  sealedUpgradeCostDetail: string | null;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      <StatCard label="Initial Seed" value={gold(result.initialSeedCost)} />
      <StatCard
        label="Delphinad Craft Cost"
        value={gold(result.initialSealedCraftCost)}
        detail={`Retries: ${gold(result.totalManaSealRetryCost)}`}
      />
      <StatCard
        label="Ayanad Craft Cost"
        value={gold(result.sealedUpgradeCost)}
        detail={sealedUpgradeCostDetail}
      />
      <StatCard
        label="EV per attempt"
        value={gold(result.expectedValueSalvage)}
        variant={resultVariant(result.expectedValueSalvage)}
      />
      <StatCard
        label="Silver per labor"
        value={result.silverPerLaborSalvage.toFixed(2)}
        variant={resultVariant(result.silverPerLaborSalvage)}
      />
    </div>
  );
}

function SimulationResults({
  salvage,
  reseal,
  sealedUpgradeCostDetail,
}: {
  salvage: SalvageLoopSimulationResult;
  reseal: ResealStrategyData;
  sealedUpgradeCostDetail: string | null;
}) {
  const bestStrategy =
    reseal.result &&
    reseal.result.silverPerLaborSalvage > salvage.silverPerLaborSalvage
      ? "reseal"
      : "salvage";
  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">
        Strategies are ranked by silver per labor, and the default buy or craft
        choice for each material is the one that maximizes it: a material is
        crafted only when the gold saved beats the labor at the best
        strategy&apos;s own silver per labor.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <StrategySummaryCard
          title="Salvage Loop"
          result={salvage}
          best={bestStrategy === "salvage"}
        />
        {reseal.result ? (
          <StrategySummaryCard
            title="Reseal Loop"
            result={reseal.result}
            best={bestStrategy === "reseal"}
          />
        ) : (
          <div className="rounded-md border border-dashed p-4">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 className="font-semibold">Reseal Loop</h3>
              <span className="text-muted-foreground text-sm">Unsupported</span>
            </div>
            <p className="text-muted-foreground text-sm">
              {reseal.unsupportedReason ??
                "Could not compute the reseal strategy for this item."}
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-[14px] font-semibold tracking-tight">
          Salvage Loop details
        </h2>
        <SalvageLoopDetails
          result={salvage}
          sealedUpgradeCostDetail={sealedUpgradeCostDetail}
        />
      </div>

      {reseal.result && reseal.sealName ? (
        <div className="flex flex-col gap-3">
          <h2 className="text-[14px] font-semibold tracking-tight">
            Reseal Loop details
          </h2>
          <ResealLoopDetails
            result={reseal.result}
            sealedUpgradeCostDetail={sealedUpgradeCostDetail}
          />
        </div>
      ) : null}
    </div>
  );
}

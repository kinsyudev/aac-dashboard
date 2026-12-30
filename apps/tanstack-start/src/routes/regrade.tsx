import type { inferProcedureOutput } from "@trpc/server";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import type { AppRouter } from "@acme/api";
import { Badge } from "@acme/ui/badge";
import { Button } from "@acme/ui/button";
import { Input } from "@acme/ui/input";
import { Label } from "@acme/ui/label";
import { Select } from "@acme/ui/select";
import { toast } from "@acme/ui/toast";
import { InfoTooltip } from "@acme/ui/tooltip";

import type { ProficiencyMap } from "~/lib/proficiency";
import type {
  ConsumableLaborMap,
  ConsumablePriceMap,
  GradeSaleValueMap,
  MagnificentUpgradeTier,
  RegradeActionChoice,
  RegradeSearchState,
  SupportedRegradeItem,
} from "~/lib/regrade";
import { ItemIcon } from "~/component/item-icon";
import { PageHeading, PageShell } from "~/component/page-composition";
import {
  CraftModeToggle,
  RecipeCardShell,
  RecipeHeader,
  RecipeItemRow,
  RecipeLegend,
} from "~/component/recipe-breakdown";
import { authGateQueryOptions } from "~/lib/auth-gate";
import { canCraftProcGlowing } from "~/lib/glowing-crafts";
import { resolveTieredManaSealName } from "~/lib/mana-seal";
import { buildMetaTags, buildPageTitle } from "~/lib/metadata";
import { getDiscountedLabor } from "~/lib/proficiency";
import {
  getApplicableCharms,
  getEffectiveSelectedRegradeTarget,
  getMagnificentGearTypes,
  getMagnificentVariantNames,
  getObsidianT2Name,
  getObsidianT3Name,
  getObtainableRegradeCharms,
  getRegradeTapProjection,
  getResplendentScrollRightClickRecipe,
  getSupportedRegradeItems,
  MANA_SEAL_USE_LABOR,
  parseRegradeSearch,
  RECRAFT_START_GRADE,
  regradeData,
  serializeRegradeSearch,
  solveExpectedRegradeToTarget,
} from "~/lib/regrade";
import { variantsByTier } from "~/lib/salvage";
import {
  detectPieceAndTier,
  getEffectiveCraftSuccessRate,
  getExpectedResealRetries,
  GLOWING_PROC_RATE,
} from "~/lib/simulator";
import { parsePriceOverrideInput } from "~/lib/simulator-price-override";
import {
  deepCraftCost,
  getCraftEntryUnitCost,
  getItemPrice,
  getMarketPrice,
  isForcedAuctionHouseMaterial,
  pickCheapestCraftForItem,
} from "~/lib/simulator-upgrade";
import { useTRPC } from "~/lib/trpc";
import { useUserData } from "~/lib/useUserData";

const TARGET_GRADES = [3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

type ForItemOutput = NonNullable<
  inferProcedureOutput<AppRouter["crafts"]["forItem"]>
>;
type PriceMap = Map<
  number,
  { avg24h: string | null; avg7d: string | null; avg14d: string | null }
>;
type OverrideMap = Map<number, number>;
type CraftMode = "buy" | "craft";
type CraftModeMap = Partial<Record<number, CraftMode>>;
type ItemSearchRow = inferProcedureOutput<AppRouter["items"]["byName"]>[number];
type SubcraftMap = ForItemOutput["subcraftsByItemId"];
type CraftItem = ForItemOutput["item"];
type PriceRow = ForItemOutput["prices"][number];

const REGRADE_CRAFT_MODE_STORAGE_KEY = "regrade:craft-modes:v1";
const RESPLENDENT_RIGHT_CLICK_CRAFT_ID_OFFSET = 9_000_000_000;
const RESPLENDENT_RIGHT_CLICK_CRAFT_PRICE_IDS = [28300, 28308, 31930] as const;
const REGRADE_SCROLL_CRAFT_ITEM_IDS = [
  ...new Set(
    regradeData.scrolls.flatMap((scroll) => {
      const recipe = getResplendentScrollRightClickRecipe(scroll);
      return recipe ? [recipe.normalScroll.id] : [scroll.id];
    }),
  ),
];

interface RecraftSummary {
  craft: ForItemOutput["crafts"][number];
  costGold: number;
  labor: number;
}

interface UpgradeStageSummary {
  itemId: number;
  itemName: string;
  consumedItemId: number;
  consumedItemName: string;
  consumedItemCategory: string;
  craft: ForItemOutput["crafts"][number];
  costGold: number;
  labor: number;
}

interface RerollCostSummary {
  tier: "epherium" | "delphinad" | "ayanad";
  itemId: number;
  itemName: string;
  sealName: string;
  craft: ForItemOutput["crafts"][number];
  costGold: number;
  labor: number;
  expectedFailedRerolls: number;
  successRate: number;
  resealSuccessRate: number;
}

interface UpgradeCostSummary {
  costGold: number;
  labor: number;
  stages: UpgradeStageSummary[];
  ayanadTargetName: string | null;
  rerolls: RerollCostSummary[];
  ayanadRerollCostGold: number;
  ayanadRerollLabor: number;
}

export const Route = createFileRoute("/regrade")({
  validateSearch: (search) =>
    serializeRegradeSearch(parseRegradeSearch(search)),
  head: () => ({
    meta: buildMetaTags({
      title: buildPageTitle("Regrade"),
      description:
        "Calculate regrade cost, expected value, and silver per labor for selected gear.",
    }),
  }),
  loader: async ({ context }) => {
    await context.queryClient.fetchQuery(
      context.trpc.auth.requireAdmin.queryOptions(
        undefined,
        authGateQueryOptions,
      ),
    );
    await context.queryClient.fetchQuery(
      context.trpc.profile.getUserData.queryOptions(),
    );
  },
  component: RegradePage,
});

function RegradePage() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate({ from: "/regrade" });
  const search = Route.useSearch();
  const regradeSearch = useMemo(() => parseRegradeSearch(search), [search]);
  const { overrideMap, proficiencyMap } = useUserData();
  const supportedItems = useMemo(() => getSupportedRegradeItems(), []);
  const obsidianItems = useMemo(
    () => supportedItems.filter((item) => item.family === "obsidian-t1"),
    [supportedItems],
  );
  const magnificentGearTypes = useMemo(() => getMagnificentGearTypes(), []);
  const selectedFamily = regradeSearch.family;
  const selectedMagnificentPiece =
    regradeSearch.piece ?? magnificentGearTypes[0]?.piece ?? null;
  const selectedObsidianItemId =
    regradeSearch.obsidianItemId ??
    obsidianItems.find((item) => item.name === "Obsidian Shield")?.id ??
    obsidianItems[0]?.id ??
    null;
  const selectedResultGrade = regradeSearch.selectedTargetGrade;
  const glowingProcEnabled = regradeSearch.glowingProcEnabled;
  const ayanadTargetMode = regradeSearch.ayanadTargetMode;
  const ayanadTargetItemId = regradeSearch.ayanadTargetItemId;
  const craftModeScope = [
    selectedFamily,
    selectedMagnificentPiece ?? selectedObsidianItemId ?? "none",
    ayanadTargetMode,
    ayanadTargetItemId ?? "any",
  ].join(":");
  const { modes: manualCraftModes, setCraftModePreference } =
    useRegradeCraftModePreferences(craftModeScope);
  const [collapsedCraftIds, setCollapsedCraftIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [projectionTargetCountInput, setProjectionTargetCountInput] =
    useState("1");
  const [projectionStepKey, setProjectionStepKey] = useState<string | null>(
    null,
  );
  const [projectionTargetGrade, setProjectionTargetGrade] = useState<
    number | null
  >(null);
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

  const toggleCollapsedCraft = useCallback((craftId: number) => {
    setCollapsedCraftIds((current) => {
      const next = new Set(current);
      if (next.has(craftId)) {
        next.delete(craftId);
      } else {
        next.add(craftId);
      }
      return next;
    });
  }, []);

  const updateRegradeSearch = useCallback(
    (patch: Partial<RegradeSearchState>) => {
      void navigate({
        replace: true,
        search: (previous) =>
          serializeRegradeSearch({
            ...parseRegradeSearch(previous),
            ...patch,
          }),
      });
    },
    [navigate],
  );

  const commitSaleValues = useCallback(
    (saleValuesByGradeInput: Record<number, string>) => {
      updateRegradeSearch({ saleValuesByGradeInput });
    },
    [updateRegradeSearch],
  );
  const commitSelectedSaleGrades = useCallback(
    (selectedSaleGrades: number[]) => {
      updateRegradeSearch({ selectedSaleGrades });
    },
    [updateRegradeSearch],
  );

  const selectedMagnificentType =
    magnificentGearTypes.find(
      (type) => type.piece === selectedMagnificentPiece,
    ) ??
    magnificentGearTypes[0] ??
    null;
  const selectedObsidianItem =
    obsidianItems.find((item) => item.id === selectedObsidianItemId) ??
    obsidianItems[0] ??
    null;
  const selectedItem = useMemo<SupportedRegradeItem | null>(() => {
    if (selectedFamily !== "magnificent") return selectedObsidianItem;
    if (!selectedMagnificentType) return null;
    return {
      ...selectedMagnificentType.representativeItem,
      family: "magnificent",
    };
  }, [selectedFamily, selectedMagnificentType, selectedObsidianItem]);
  const selectedDisplayName =
    selectedFamily === "magnificent"
      ? (selectedMagnificentType?.displayName ?? "Magnificent")
      : (selectedItem?.name ?? "Obsidian");

  const consumableItemIds = useMemo(
    () => [
      ...regradeData.scrolls.map((scroll) => scroll.id),
      ...getObtainableRegradeCharms().map((charm) => charm.id),
      ...RESPLENDENT_RIGHT_CLICK_CRAFT_PRICE_IDS,
    ],
    [],
  );
  const { data: consumablePrices = [] } = useQuery(
    trpc.items.pricesBatch.queryOptions(consumableItemIds),
  );

  const saleValuesByGrade = useMemo<GradeSaleValueMap>(() => {
    const selectedSaleGrades = new Set(regradeSearch.selectedSaleGrades);
    return new Map(
      Object.entries(regradeSearch.saleValuesByGradeInput).flatMap(
        ([grade, raw]) => {
          if (!selectedSaleGrades.has(Number(grade))) return [];
          const value = Number.parseFloat(raw);
          return Number.isFinite(value) && value > 0
            ? [[Number(grade), value] as const]
            : [];
        },
      ),
    );
  }, [regradeSearch.saleValuesByGradeInput, regradeSearch.selectedSaleGrades]);

  const exactUpgradeNames = useMemo(() => {
    if (!selectedItem) return [] as string[];
    if (selectedItem.family === "obsidian-t1") {
      return [
        getObsidianT2Name(selectedItem.name),
        getObsidianT3Name(selectedItem.name),
      ].filter((name): name is string => !!name);
    }
    if (!selectedMagnificentType) return [];
    return [
      selectedMagnificentType.sealedUpgradeNames.epherium,
      selectedMagnificentType.sealedUpgradeNames.delphinad,
      selectedMagnificentType.sealedUpgradeNames.ayanad,
      ...getMagnificentVariantNames(
        selectedMagnificentType.piece,
        "Magnificent",
      ),
      ...getMagnificentVariantNames(selectedMagnificentType.piece, "Epherium"),
      ...getMagnificentVariantNames(selectedMagnificentType.piece, "Delphinad"),
    ];
  }, [selectedItem, selectedMagnificentType]);

  const exactUpgradeQuery = useQuery({
    ...trpc.items.byExactNames.queryOptions(exactUpgradeNames),
    enabled: exactUpgradeNames.length > 0,
  });
  const exactUpgradeRows = useMemo(
    () => exactUpgradeQuery.data ?? [],
    [exactUpgradeQuery.data],
  );
  const exactUpgradeMap = useMemo(() => {
    return new Map(exactUpgradeRows.map((row) => [row.item.name, row.item]));
  }, [exactUpgradeRows]);

  const ayanadSearchPattern =
    selectedItem?.family === "magnificent" && selectedMagnificentType
      ? `Ayanad%${selectedMagnificentType.piece}`
      : "";
  const ayanadSearchQuery = useQuery({
    ...trpc.items.byName.queryOptions(ayanadSearchPattern),
    enabled: !!ayanadSearchPattern,
  });
  const ayanadSearchResults = useMemo(
    () => ayanadSearchQuery.data ?? [],
    [ayanadSearchQuery.data],
  );
  const ayanadCandidates = useMemo(() => {
    if (!selectedItem || !selectedMagnificentType) return [] as ItemSearchRow[];
    const suffix = ` ${selectedMagnificentType.piece}`.toLowerCase();
    return ayanadSearchResults.filter(
      (item) =>
        item.name.startsWith("Ayanad ") &&
        item.name.toLowerCase().endsWith(suffix),
    );
  }, [ayanadSearchResults, selectedMagnificentType, selectedItem]);

  const effectiveAyanadTargetItemId =
    selectedItem?.family === "magnificent" &&
    ayanadCandidates.some((item) => item.id === ayanadTargetItemId)
      ? ayanadTargetItemId
      : (ayanadCandidates[0]?.id ?? null);

  const upgradeQueryItems = useMemo(() => {
    if (selectedItem?.family === "magnificent" && selectedMagnificentType) {
      return dedupeItemsById(
        [
          selectedMagnificentType.sealedUpgradeNames.epherium,
          selectedMagnificentType.sealedUpgradeNames.delphinad,
          selectedMagnificentType.sealedUpgradeNames.ayanad,
        ].flatMap((name) => {
          const item = exactUpgradeMap.get(name);
          return item ? [item] : [];
        }),
      );
    }
    return dedupeItemsById([...exactUpgradeMap.values()]);
  }, [exactUpgradeMap, selectedItem, selectedMagnificentType]);
  const ayanadTargetItem =
    ayanadCandidates.find((item) => item.id === effectiveAyanadTargetItemId) ??
    null;
  const ayanadSealName = useMemo(() => {
    if (!ayanadTargetItem) return null;
    const equip = detectPieceAndTier(ayanadTargetItem.name) ?? {
      tier: "ayanad" as const,
      category:
        selectedItem?.type === "accessory"
          ? "jewelry"
          : selectedItem?.type === "armor"
            ? "armor"
            : "weapon",
      piece: null,
      pieceToken: null,
    };
    return resolveTieredManaSealName("ayanad", {
      name: ayanadTargetItem.name,
      category: ayanadTargetItem.category,
      equip,
    });
  }, [ayanadTargetItem, selectedItem?.type]);
  const ayanadSealQuery = useQuery({
    ...trpc.items.byExactNames.queryOptions(
      ayanadSealName ? [ayanadSealName] : [],
    ),
    enabled: !!ayanadSealName,
  });
  const ayanadSealRows = ayanadSealQuery.data ?? [];
  const ayanadSealItem = ayanadSealRows[0]?.item ?? null;
  // Epherium and Delphinad seals: both intermediate variants may need rerolling.
  const delphinadSealNames = useMemo(() => {
    if (!selectedMagnificentType) return [] as string[];
    return [
      ...new Set(
        INTERMEDIATE_REROLL_TIERS.flatMap((tier) =>
          getMagnificentVariantNames(
            selectedMagnificentType.piece,
            INTERMEDIATE_REROLL_TIER_NAMES[tier],
          ).flatMap((name) => {
            const item = exactUpgradeMap.get(name);
            if (!item) return [];
            const equip = detectPieceAndTier(item.name);
            if (!equip) return [];
            const sealName = resolveTieredManaSealName(tier, {
              name: item.name,
              category: item.category,
              equip,
            });
            return sealName ? [sealName] : [];
          }),
        ),
      ),
    ];
  }, [exactUpgradeMap, selectedMagnificentType]);
  const delphinadSealQuery = useQuery({
    ...trpc.items.byExactNames.queryOptions(delphinadSealNames),
    enabled: delphinadSealNames.length > 0,
  });
  const delphinadSealRows = useMemo(
    () => delphinadSealQuery.data ?? [],
    [delphinadSealQuery.data],
  );
  const delphinadSealItemsByName = useMemo(() => {
    return new Map(delphinadSealRows.map((row) => [row.item.name, row.item]));
  }, [delphinadSealRows]);
  const craftedConsumableItemIds = useMemo(
    () =>
      consumableItemIds.filter((itemId) => {
        if (REGRADE_SCROLL_CRAFT_ITEM_IDS.includes(itemId)) return false;
        const scroll = regradeData.scrolls.find(
          (scroll) => scroll.id === itemId,
        );
        if (scroll && getResplendentScrollRightClickRecipe(scroll))
          return false;
        return (manualCraftModes[itemId] ?? "buy") === "craft";
      }),
    [consumableItemIds, manualCraftModes],
  );
  const craftDataItemIds = useMemo(
    () => [
      ...new Set(
        [
          ...REGRADE_SCROLL_CRAFT_ITEM_IDS,
          ...craftedConsumableItemIds,
          selectedItem?.id,
          ...upgradeQueryItems.map((item) => item.id),
          ayanadSealItem?.id,
          ...delphinadSealRows.map((row) => row.item.id),
        ].filter((id): id is number => Number.isInteger(id)),
      ),
    ],
    [
      ayanadSealItem,
      craftedConsumableItemIds,
      delphinadSealRows,
      selectedItem,
      upgradeQueryItems,
    ],
  );
  const craftDataDependenciesReady =
    !exactUpgradeQuery.isFetching &&
    !ayanadSearchQuery.isFetching &&
    !ayanadSealQuery.isFetching &&
    !delphinadSealQuery.isFetching;
  const { data: craftDataByItemIdOutput = {} } = useQuery({
    ...trpc.crafts.forItems.queryOptions(craftDataItemIds),
    enabled: craftDataItemIds.length > 0 && craftDataDependenciesReady,
    staleTime: 5 * 60 * 1000,
  });
  const craftDataByItemId = useMemo(() => {
    const data = craftDataByItemIdOutput;
    return new Map(
      Object.entries(data).flatMap(([itemId, craftData]) =>
        craftData ? [[Number(itemId), craftData] as const] : [],
      ),
    );
  }, [craftDataByItemIdOutput]);
  const baseCraftData =
    selectedItem != null
      ? (craftDataByItemId.get(selectedItem.id) ?? null)
      : null;
  const ayanadSealCraftData =
    ayanadSealItem != null
      ? (craftDataByItemId.get(ayanadSealItem.id) ?? null)
      : null;
  const upgradeCraftDataByItemId = craftDataByItemId;
  const delphinadSealCraftDataByItemId = craftDataByItemId;
  const consumableCraftDataByItemId = useMemo(() => {
    const next = new Map(craftDataByItemId);
    for (const scroll of regradeData.scrolls) {
      const recipe = getResplendentScrollRightClickRecipe(scroll);
      if (!recipe) continue;
      next.set(
        scroll.id,
        buildResplendentScrollRightClickCraftData(
          scroll,
          recipe,
          craftDataByItemId.get(recipe.normalScroll.id) ?? null,
          consumablePrices,
          overrideMap,
          manualCraftModes,
        ),
      );
    }
    return next;
  }, [craftDataByItemId, consumablePrices, manualCraftModes, overrideMap]);

  const consumablePriceMap = useMemo<ConsumablePriceMap>(() => {
    return new Map(
      consumablePrices.flatMap((price) => {
        const override = overrideMap.get(price.itemId);
        const buyPrice = override ?? getMarketPrice(price);
        const craftData = consumableCraftDataByItemId.get(price.itemId);
        const resolved =
          (manualCraftModes[price.itemId] ?? "buy") === "craft" && craftData
            ? getConsumableCraftUnitCost(
                price.itemId,
                craftData,
                overrideMap,
                manualCraftModes,
              )
            : buyPrice;
        return resolved > 0 ? [[price.itemId, resolved] as const] : [];
      }),
    );
  }, [
    consumableCraftDataByItemId,
    consumablePrices,
    manualCraftModes,
    overrideMap,
  ]);
  const consumableLaborMap = useMemo<ConsumableLaborMap>(() => {
    return new Map(
      consumableItemIds.flatMap((itemId) => {
        const craftData = consumableCraftDataByItemId.get(itemId);
        if ((manualCraftModes[itemId] ?? "buy") !== "craft" || !craftData) {
          return [];
        }
        const labor = getConsumableCraftUnitLabor(
          itemId,
          craftData,
          overrideMap,
          proficiencyMap,
          manualCraftModes,
        );
        return labor > 0 ? [[itemId, labor] as const] : [];
      }),
    );
  }, [
    consumableCraftDataByItemId,
    consumableItemIds,
    manualCraftModes,
    overrideMap,
    proficiencyMap,
  ]);

  const baseRecraft = useMemo<RecraftSummary | null>(() => {
    if (!selectedItem || !baseCraftData?.crafts.length) return null;

    const priceMap = buildPriceMap(baseCraftData.prices);
    const defaultBuyModes = getDefaultBuyCraftModes(
      baseCraftData.subcraftsByItemId,
      manualCraftModes,
    );
    // Unseal/reveal crafts list no materials; they'd price the recraft at 0.
    const recipes = baseCraftData.crafts.filter(
      (entry) => entry.materials.length > 0,
    );
    if (!recipes.length) return null;
    const craft = pickCheapestCraftForItem(
      recipes,
      selectedItem.id,
      baseCraftData.subcraftsByItemId,
      priceMap,
      overrideMap,
      defaultBuyModes,
    );
    const modes = getEffectiveCraftModes(
      craft.materials,
      baseCraftData.subcraftsByItemId,
      priceMap,
      overrideMap,
      defaultBuyModes,
    );
    const costGold = getCraftEntryUnitCost(
      craft,
      selectedItem.id,
      baseCraftData.subcraftsByItemId,
      priceMap,
      overrideMap,
      modes,
    );
    if (!Number.isFinite(costGold)) return null;

    return {
      craft,
      costGold,
      labor: getSelectedCraftUnitLabor(
        craft,
        selectedItem.id,
        baseCraftData.subcraftsByItemId,
        priceMap,
        overrideMap,
        proficiencyMap,
        modes,
      ),
    };
  }, [
    baseCraftData,
    manualCraftModes,
    overrideMap,
    proficiencyMap,
    selectedItem,
  ]);

  const upgradeCost = useMemo<UpgradeCostSummary | null>(() => {
    if (!selectedItem) return null;

    if (selectedItem.family === "obsidian-t1") {
      const t2 = getObsidianT2Name(selectedItem.name);
      const t3 = getObsidianT3Name(selectedItem.name);
      if (!t2 || !t3) return null;
      const t2Item = exactUpgradeMap.get(t2);
      const t3Item = exactUpgradeMap.get(t3);
      if (!t2Item || !t3Item) return null;

      const stage1 = resolveUpgradeStage({
        craftData: upgradeCraftDataByItemId.get(t2Item.id) ?? null,
        targetItemId: t2Item.id,
        targetItemName: t2Item.name,
        consumedItemId: selectedItem.id,
        manualCraftModes,
        overrideMap,
        proficiencyMap,
      });
      if (!stage1) return null;

      const stage2 = resolveUpgradeStage({
        craftData: upgradeCraftDataByItemId.get(t3Item.id) ?? null,
        targetItemId: t3Item.id,
        targetItemName: t3Item.name,
        consumedItemId: t2Item.id,
        manualCraftModes,
        overrideMap,
        proficiencyMap,
      });
      if (!stage2) return null;

      return {
        costGold: stage1.costGold + stage2.costGold,
        labor: stage1.labor + stage2.labor,
        stages: [stage1, stage2],
        ayanadTargetName: null,
        rerolls: [],
        ayanadRerollCostGold: 0,
        ayanadRerollLabor: 0,
      };
    }

    if (!selectedMagnificentType) return null;
    const sealedNames = selectedMagnificentType.sealedUpgradeNames;
    const epheriumItem = exactUpgradeMap.get(sealedNames.epherium);
    const delphinadItem = exactUpgradeMap.get(sealedNames.delphinad);
    const ayanadItem = exactUpgradeMap.get(sealedNames.ayanad);
    if (!epheriumItem || !delphinadItem || !ayanadItem) return null;

    const magnificentConsumedIds = getExistingItemIds(
      getMagnificentVariantNames(selectedMagnificentType.piece, "Magnificent"),
      exactUpgradeMap,
    );
    const epheriumConsumedIds = getExistingItemIds(
      getMagnificentVariantNames(selectedMagnificentType.piece, "Epherium"),
      exactUpgradeMap,
    );
    const delphinadConsumedIds = getExistingItemIds(
      getMagnificentVariantNames(selectedMagnificentType.piece, "Delphinad"),
      exactUpgradeMap,
    );

    const stage1 = resolveUpgradeStage({
      craftData: upgradeCraftDataByItemId.get(epheriumItem.id) ?? null,
      targetItemId: epheriumItem.id,
      targetItemName: epheriumItem.name,
      consumedItemIds: magnificentConsumedIds,
      manualCraftModes,
      overrideMap,
      proficiencyMap,
    });
    if (!stage1) return null;

    const stage2 = resolveUpgradeStage({
      craftData: upgradeCraftDataByItemId.get(delphinadItem.id) ?? null,
      targetItemId: delphinadItem.id,
      targetItemName: delphinadItem.name,
      consumedItemIds: epheriumConsumedIds,
      manualCraftModes,
      overrideMap,
      proficiencyMap,
    });
    if (!stage2) return null;

    const finalStage = resolveUpgradeStage({
      craftData: upgradeCraftDataByItemId.get(ayanadItem.id) ?? null,
      targetItemId: ayanadItem.id,
      targetItemName: ayanadItem.name,
      consumedItemIds: delphinadConsumedIds,
      manualCraftModes,
      overrideMap,
      proficiencyMap,
    });
    if (!finalStage) return null;

    // Each sealed upgrade unseals into a random variant, but the next upgrade takes one specific
    // variant, so both intermediate tiers need expected reseals. Glowing only helps when that
    // tier's sealed craft is a workbench recipe.
    const epheriumReroll = resolveIntermediateRerollCost({
      tier: "epherium",
      itemName: stage2.consumedItemName,
      itemCategory: stage2.consumedItemCategory,
      sealItemsByName: delphinadSealItemsByName,
      sealCraftDataByItemId: delphinadSealCraftDataByItemId,
      glowingProcEnabled:
        glowingProcEnabled && canCraftProcGlowing(stage1.craft.craft.id),
      manualCraftModes,
      overrideMap,
      proficiencyMap,
    });
    if (!epheriumReroll) return null;
    const delphinadReroll = resolveIntermediateRerollCost({
      tier: "delphinad",
      itemName: finalStage.consumedItemName,
      itemCategory: finalStage.consumedItemCategory,
      sealItemsByName: delphinadSealItemsByName,
      sealCraftDataByItemId: delphinadSealCraftDataByItemId,
      glowingProcEnabled:
        glowingProcEnabled && canCraftProcGlowing(stage2.craft.craft.id),
      manualCraftModes,
      overrideMap,
      proficiencyMap,
    });
    if (!delphinadReroll) return null;

    let ayanadRerollCostGold = 0;
    let ayanadRerollLabor = 0;
    const rerolls: RerollCostSummary[] = [epheriumReroll, delphinadReroll];
    if (ayanadTargetMode === "specific") {
      const sealSummary = resolveAyanadSealSummary({
        craftData: ayanadSealCraftData,
        itemId: ayanadSealItem?.id ?? null,
        manualCraftModes,
        overrideMap,
        proficiencyMap,
      });
      if (!sealSummary) return null;
      // There is no Glowing Sealed Ayanad, so the Ayanad craft never procs.
      const successRate = getEffectiveCraftSuccessRate(
        variantsByTier.ayanad,
        0,
      );
      const expectedFailedRerolls = getExpectedResealRetries(
        variantsByTier.ayanad,
        successRate,
      );
      ayanadRerollCostGold = sealSummary.costGold * expectedFailedRerolls;
      ayanadRerollLabor =
        (sealSummary.labor + MANA_SEAL_USE_LABOR) * expectedFailedRerolls;
      if (ayanadSealName && ayanadSealItem) {
        rerolls.push({
          tier: "ayanad",
          itemId: ayanadSealItem.id,
          itemName: ayanadSealItem.name,
          sealName: ayanadSealName,
          craft: sealSummary.craft,
          costGold: ayanadRerollCostGold,
          labor: ayanadRerollLabor,
          expectedFailedRerolls,
          successRate,
          resealSuccessRate: 1 / variantsByTier.ayanad,
        });
      }
    }

    return {
      costGold:
        stage1.costGold +
        stage2.costGold +
        finalStage.costGold +
        epheriumReroll.costGold +
        delphinadReroll.costGold +
        ayanadRerollCostGold,
      labor:
        stage1.labor +
        stage2.labor +
        finalStage.labor +
        epheriumReroll.labor +
        delphinadReroll.labor +
        ayanadRerollLabor,
      stages: [stage1, stage2, finalStage],
      ayanadTargetName:
        ayanadTargetMode === "specific" && ayanadTargetItem
          ? ayanadTargetItem.name
          : finalStage.itemName,
      rerolls,
      ayanadRerollCostGold,
      ayanadRerollLabor,
    };
  }, [
    ayanadSealCraftData,
    ayanadSealItem,
    ayanadSealName,
    ayanadTargetItem,
    ayanadTargetMode,
    delphinadSealCraftDataByItemId,
    delphinadSealItemsByName,
    exactUpgradeMap,
    glowingProcEnabled,
    manualCraftModes,
    overrideMap,
    proficiencyMap,
    selectedMagnificentType,
    selectedItem,
    upgradeCraftDataByItemId,
  ]);

  const regradeResults = useMemo(() => {
    if (!selectedItem || !baseRecraft || !upgradeCost) return [];
    return TARGET_GRADES.map((targetGrade) =>
      solveExpectedRegradeToTarget({
        item: selectedItem,
        targetGrade,
        baseRecraftCostGold: baseRecraft.costGold,
        baseRecraftLabor: baseRecraft.labor,
        upgradeCostGold: upgradeCost.costGold,
        upgradeLabor: upgradeCost.labor,
        saleValuesByGrade,
        consumablePrices: consumablePriceMap,
        consumableLabor: consumableLaborMap,
        candidateCharmIds: getObtainableRegradeCharms().map(
          (charm) => charm.id,
        ),
      }),
    );
  }, [
    baseRecraft,
    consumableLaborMap,
    consumablePriceMap,
    saleValuesByGrade,
    selectedItem,
    upgradeCost,
  ]);
  const saleValuedRegradeResults = useMemo(
    () =>
      regradeResults.filter((result) =>
        saleValuesByGrade.has(result.targetGrade),
      ),
    [regradeResults, saleValuesByGrade],
  );

  const effectiveSelectedResultGrade = getEffectiveSelectedRegradeTarget(
    regradeResults,
    selectedResultGrade,
    saleValuedRegradeResults,
  );
  const selectedResult =
    regradeResults.find(
      (result) => result.targetGrade === effectiveSelectedResultGrade,
    ) ??
    regradeResults[0] ??
    null;
  const projectionSteps = selectedResult?.selectedSteps ?? [];
  const defaultProjectionStep = projectionSteps.at(-1) ?? null;
  const effectiveProjectionStepKey =
    projectionStepKey &&
    projectionSteps.some(
      (step) => getProjectionStepKey(step) === projectionStepKey,
    )
      ? projectionStepKey
      : defaultProjectionStep
        ? getProjectionStepKey(defaultProjectionStep)
        : null;
  const projectionStep =
    projectionSteps.find(
      (step) => getProjectionStepKey(step) === effectiveProjectionStepKey,
    ) ??
    defaultProjectionStep ??
    null;
  const projectionStepIndex = projectionStep
    ? projectionSteps.findIndex(
        (step) =>
          getProjectionStepKey(step) === getProjectionStepKey(projectionStep),
      )
    : -1;
  const projectionContinuationSteps =
    projectionStepIndex >= 0 ? projectionSteps.slice(projectionStepIndex) : [];
  const projectionTargetGrades = projectionStep
    ? [...new Set([projectionStep.normalToGrade, projectionStep.greatToGrade])]
        .filter((grade) => Number.isFinite(grade))
        .sort((a, b) => a - b)
    : [];
  const defaultProjectionTargetGrade =
    selectedResult &&
    projectionTargetGrades.includes(selectedResult.targetGrade)
      ? selectedResult.targetGrade
      : (projectionTargetGrades[0] ?? null);
  const effectiveProjectionTargetGrade =
    projectionTargetGrade != null &&
    projectionTargetGrades.includes(projectionTargetGrade)
      ? projectionTargetGrade
      : defaultProjectionTargetGrade;
  const projectionTargetCount = Math.max(
    0,
    Number.parseFloat(projectionTargetCountInput) || 0,
  );
  const tapProjection =
    projectionStep && effectiveProjectionTargetGrade != null
      ? getRegradeTapProjection(
          projectionStep,
          effectiveProjectionTargetGrade,
          projectionTargetCount,
          projectionContinuationSteps,
        )
      : null;

  return (
    <PageShell layout="wide">
      <PageHeading
        title="Regrade"
        subtitle="Compare expected Regrading cost, upgrade cost, Expected Value, and Silver / Labor for Obsidian T1 and Magnificent gear."
        badges={
          <>
            <Badge variant="secondary">
              {supportedItems.length.toLocaleString()} bases
            </Badge>
            <Badge variant="outline">
              {consumablePriceMap.size.toLocaleString()} priced consumables
            </Badge>
          </>
        }
      />

      <RegradeCostOverview
        overrideMap={overrideMap}
        proficiencyMap={proficiencyMap}
      />

      <div
        id="regrade-detail"
        className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]"
      >
        <aside className="space-y-3">
          <div className="flex gap-2">
            <Button
              type="button"
              className="flex-1"
              variant={selectedFamily === "magnificent" ? "active" : "outline"}
              onClick={() => updateRegradeSearch({ family: "magnificent" })}
            >
              Magnificent
            </Button>
            <Button
              type="button"
              className="flex-1"
              variant={selectedFamily === "obsidian-t1" ? "active" : "outline"}
              onClick={() => updateRegradeSearch({ family: "obsidian-t1" })}
            >
              Obsidian T1
            </Button>
          </div>

          {selectedFamily === "magnificent" ? (
            <div className="space-y-2">
              <Label htmlFor="regrade-magnificent-piece">Gear type</Label>
              <Select
                id="regrade-magnificent-piece"
                className="bg-background w-full rounded-md border px-3 py-2 text-sm"
                value={selectedMagnificentType?.piece ?? ""}
                onChange={(event) =>
                  updateRegradeSearch({ piece: event.target.value })
                }
              >
                {magnificentGearTypes.map((type) => (
                  <option key={type.piece} value={type.piece}>
                    {type.piece}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <div className="max-h-[560px] overflow-auto rounded-md border">
              {obsidianItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    updateRegradeSearch({ obsidianItemId: item.id })
                  }
                  className={`flex w-full items-center gap-3 border-b px-3 py-2 text-left text-sm last:border-b-0 ${
                    selectedItem?.id === item.id
                      ? "bg-muted"
                      : "hover:bg-muted/60"
                  }`}
                >
                  <ItemIcon icon={item.icon} name={item.name} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                </button>
              ))}
            </div>
          )}

          {selectedItem && baseRecraft && upgradeCost && baseCraftData ? (
            <RegradeMaterialsSection
              selectedItem={selectedItem}
              selectedTargetGrade={selectedResult?.targetGrade ?? null}
              baseRecraft={baseRecraft}
              baseCraftData={baseCraftData}
              upgradeCost={upgradeCost}
              selectedSteps={selectedResult?.selectedSteps ?? []}
              consumablePriceMap={consumablePriceMap}
              consumableLaborMap={consumableLaborMap}
              consumableCraftDataByItemId={consumableCraftDataByItemId}
              upgradeCraftDataByItemId={upgradeCraftDataByItemId}
              delphinadSealCraftDataByItemId={delphinadSealCraftDataByItemId}
              ayanadSealCraftData={ayanadSealCraftData}
              overrideMap={overrideMap}
              proficiencyMap={proficiencyMap}
              manualCraftModes={manualCraftModes}
              setCraftMode={setCraftModePreference}
              onSavePriceOverride={(itemId, price) =>
                setPriceOverride.mutate({ itemId, price })
              }
              collapsedCraftIds={collapsedCraftIds}
              toggleCollapsed={toggleCollapsedCraft}
            />
          ) : null}
        </aside>

        <section className="rounded-md border p-4">
          {selectedItem ? (
            <>
              <div className="flex items-center gap-3">
                <ItemIcon
                  icon={selectedItem.icon}
                  name={selectedDisplayName}
                  size="lg"
                />
                <div>
                  <h2 className="text-[14px] font-semibold tracking-tight">
                    {selectedDisplayName}
                  </h2>
                  <p className="text-muted-foreground text-sm">
                    {selectedItem.type} · level {selectedItem.level} · slot{" "}
                    {selectedItem.slot}
                  </p>
                </div>
              </div>

              {selectedItem.family === "magnificent" ? (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant={
                      ayanadTargetMode === "specific" ? "active" : "outline"
                    }
                    onClick={() =>
                      updateRegradeSearch({ ayanadTargetMode: "specific" })
                    }
                  >
                    Specific Ayanad
                  </Button>
                  <Button
                    type="button"
                    variant={ayanadTargetMode === "any" ? "active" : "outline"}
                    onClick={() =>
                      updateRegradeSearch({ ayanadTargetMode: "any" })
                    }
                  >
                    Any Ayanad
                  </Button>
                  <InfoTooltip text="Specific Ayanad values a named Ayanad variant and adds expected Ayanad mana-seal failures. Any Ayanad stops at Sealed Ayanad, but the chain still includes the expected Epherium and Delphinad rerolls needed to reach the one variant each upgrade accepts." />
                  {ayanadTargetMode === "specific" ? (
                    <Select
                      className="bg-background rounded-md border px-3 py-2 text-sm"
                      value={effectiveAyanadTargetItemId ?? ""}
                      onChange={(event) =>
                        updateRegradeSearch({
                          ayanadTargetItemId:
                            Number(event.target.value) || null,
                        })
                      }
                    >
                      <option value="">Select target Ayanad</option>
                      {ayanadCandidates.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </Select>
                  ) : null}
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={glowingProcEnabled}
                      onChange={(event) =>
                        updateRegradeSearch({
                          glowingProcEnabled: event.target.checked,
                        })
                      }
                    />
                    Glowing proc
                    <InfoTooltip text="Adds the 1/20 Glowing chance to the Sealed Epherium and Sealed Delphinad crafts, which cuts the expected reseals at that tier. Only Equipment Designer's Workbench recipes can glow, and there is no Glowing Sealed Ayanad, so forge recipes and the Ayanad stage are unaffected." />
                  </label>
                </div>
              ) : null}

              <SaleValueInputs
                values={regradeSearch.saleValuesByGradeInput}
                selectedGrades={regradeSearch.selectedSaleGrades}
                onCommit={commitSaleValues}
                onSelectedGradesChange={commitSelectedSaleGrades}
              />

              {!baseRecraft || !upgradeCost ? (
                <p className="text-muted-foreground mt-4 text-sm">
                  Missing craft or price data for this upgrade path.
                </p>
              ) : (
                <>
                  {selectedItem.family === "magnificent" &&
                  selectedMagnificentType ? (
                    <div className="mt-6 rounded-md border p-3 text-sm">
                      <div className="text-muted-foreground flex items-center gap-1.5 text-[11.5px]">
                        <span>Resolved chain</span>
                        <InfoTooltip text="The abstract Magnificent gear type is resolved to the sealed upgrade chain used for costing. Intermediate revealed variants are selected from the craft recipes that produce the next sealed tier." />
                      </div>
                      <div className="mt-1 font-medium">
                        {selectedMagnificentType.displayName} -{" "}
                        {selectedMagnificentType.sealedUpgradeNames.epherium} -{" "}
                        {selectedMagnificentType.sealedUpgradeNames.delphinad} -{" "}
                        {selectedMagnificentType.sealedUpgradeNames.ayanad}
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-6 grid gap-3 md:grid-cols-3">
                    <SummaryCard
                      label="Base recraft"
                      value={formatGold(baseRecraft.costGold)}
                      detail={`${baseRecraft.labor.toFixed(1)} labor`}
                      helpText="Cost to craft the selected base item again after a destructive regrade failure. This uses the cheapest known craft materials and your labor discounts."
                    />
                    <SummaryCard
                      label="Upgrade chain"
                      value={formatGold(upgradeCost.costGold)}
                      detail={`${upgradeCost.labor.toFixed(1)} labor`}
                      helpText="One-time cost added when a regrade lands on the target grade: base-to-upgrade crafts plus required variant rerolls. For Magnificent gear this includes sealed Epherium, sealed Delphinad, sealed Ayanad, and Delphinad/Ayanad mana-seal reroll costs when applicable."
                    />
                    <SummaryCard
                      label="Ayanad target"
                      value={upgradeCost.ayanadTargetName ?? "n/a"}
                      detail={
                        upgradeCost.rerolls.length
                          ? `${upgradeCost.rerolls.length} reroll stage${upgradeCost.rerolls.length === 1 ? "" : "s"} included`
                          : "No reroll cost"
                      }
                      helpText="The Ayanad result being valued. Any Ayanad stops at the sealed Ayanad item. Specific Ayanad also adds expected Ayanad mana-seal failures. The chain always includes the expected Epherium and Delphinad variant rerolls, since Sealed Delphinad and Sealed Ayanad each accept one specific variant."
                    />
                  </div>

                  <UpgradeCostBreakdown upgradeCost={upgradeCost} />

                  <div
                    className="mt-6 overflow-x-auto rounded-md border"
                    role="region"
                    aria-label="Regrade Expected Value comparison"
                    tabIndex={0}
                  >
                    <table className="w-full text-[12.5px] tabular-nums">
                      <thead className="bg-muted/40 text-muted-foreground text-[11.5px]">
                        <tr className="text-left">
                          <TableHeader
                            label="Target"
                            helpText="Highest grade the strategy regrades toward; landing here or above always stops. Selected sale tiers below the target are optional stops: the solver sells there whenever that beats regrading on, so a higher target never does worse than a lower one. Rows without sale values still show expected cost."
                          />
                          <TableHeader
                            label="Expected cost"
                            helpText="Expected gold spent from Grand to this target, including regrade scrolls, charms, fees, destructive base recrafts, and the upgrade-chain cost once the target grade is reached."
                          />
                          <TableHeader
                            label="Expected revenue"
                            helpText="Expected sale value after reaching the target. Great successes can overshoot into higher selected sale tiers, so this can differ from the exact target tier sale value."
                          />
                          <TableHeader
                            label="EV"
                            helpText="Expected value: expected revenue minus expected cost. Positive means the modeled strategy is profitable before any market risk or sale fees not entered here."
                          />
                          <TableHeader
                            label="Labor"
                            helpText="Expected labor consumed by regrade retries, destructive recrafts, upgrade crafts, and included mana-seal rerolls."
                          />
                          <TableHeader
                            label="Attempts"
                            helpText="Expected number of regrade taps for this strategy. This excludes base recrafts, upgrade crafts, and mana-seal rerolls."
                          />
                          <TableHeader
                            label="Silver/labor"
                            helpText="EV converted to silver and divided by expected labor. This is EV * 100 / labor."
                          />
                        </tr>
                      </thead>
                      <tbody>
                        {regradeResults.map((result) => {
                          return (
                            <tr
                              key={result.targetGrade}
                              className={`border-t ${
                                selectedResult?.targetGrade ===
                                result.targetGrade
                                  ? "bg-muted/40"
                                  : ""
                              }`}
                            >
                              <td className="px-3 py-2">
                                <button
                                  type="button"
                                  className="font-medium hover:underline"
                                  onClick={() =>
                                    updateRegradeSearch({
                                      selectedTargetGrade: result.targetGrade,
                                    })
                                  }
                                >
                                  {regradeData.grades[result.targetGrade]
                                    ?.name ?? `Grade ${result.targetGrade}`}
                                </button>
                              </td>
                              <td className="px-3 py-2">
                                {formatGold(result.expectedCostGold)}
                              </td>
                              <td className="px-3 py-2">
                                {formatGold(result.expectedRevenueGold)}
                              </td>
                              <td className="px-3 py-2">
                                {formatGold(result.expectedProfitGold)}
                              </td>
                              <td className="px-3 py-2">
                                {result.expectedLabor.toFixed(1)}
                              </td>
                              <td className="px-3 py-2">
                                {result.expectedAttempts.toFixed(1)}
                              </td>
                              <td className="px-3 py-2">
                                {result.silverPerLabor.toFixed(2)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {selectedResult?.skippedReasons.length ? (
                    <div className="mt-4 rounded-md border border-dashed p-3">
                      <h3 className="text-sm font-medium">Skipped options</h3>
                      <ul className="text-muted-foreground mt-2 space-y-1 text-sm">
                        {selectedResult.skippedReasons.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {selectedResult?.revenueBreakdown.length ? (
                    <div className="mt-4 rounded-md border p-4">
                      <div className="flex items-center gap-1.5">
                        <h3 className="text-sm font-medium">
                          Outcome breakdown
                        </h3>
                        <InfoTooltip text="Each row shows both what happens when that outcome occurs and how much it contributes to the strategy's overall Expected Value." />
                      </div>
                      <div
                        className="mt-3 overflow-x-auto"
                        role="region"
                        aria-label="Regrade action path"
                        tabIndex={0}
                      >
                        <table className="w-full text-[12.5px] tabular-nums">
                          <thead className="text-muted-foreground text-left">
                            <tr>
                              <OutcomeTableHeader
                                label="Grade"
                                helpText="Final Grade at which the strategy stops. This can be the target Grade or a higher Grade reached through great success."
                              />
                              <OutcomeTableHeader
                                label="Probability"
                                helpText="Chance that the complete repeated strategy ends at this Grade. All outcome probabilities add up to 100%."
                              />
                              <OutcomeTableHeader
                                label="Sale value"
                                helpText="Gross Currency received if this outcome occurs. This is the value entered for the Grade, or zero when the Grade is not selected for sale."
                              />
                              <OutcomeTableHeader
                                label="Cost if outcome"
                                helpText="Average Currency spent when the strategy ends at this Grade. Calculated as this outcome's probability-weighted cost contribution divided by its probability."
                                align="right"
                              />
                              <OutcomeTableHeader
                                label="Profit if outcome"
                                helpText="Result when this outcome occurs: Sale value minus Cost if outcome. This is not probability-weighted."
                                align="right"
                              />
                              <OutcomeTableHeader
                                label="EV contribution"
                                helpText="How much this outcome contributes to overall Expected Value: Probability multiplied by Profit if outcome. All contributions add up to total EV."
                                align="right"
                                last
                              />
                            </tr>
                          </thead>
                          <tbody>
                            {selectedResult.revenueBreakdown.map((entry) => {
                              const costIfOutcome =
                                entry.probability > 0
                                  ? entry.expectedCostGold / entry.probability
                                  : 0;
                              const profitIfOutcome =
                                entry.saleValueGold - costIfOutcome;

                              return (
                                <tr key={entry.grade} className="border-t">
                                  <td className="py-1.5 pr-3">
                                    {regradeData.grades[entry.grade]?.name ??
                                      `Grade ${entry.grade}`}
                                  </td>
                                  <td className="py-1.5 pr-3">
                                    {formatPercent(entry.probability)}
                                  </td>
                                  <td className="py-1.5 pr-3">
                                    {formatGold(entry.saleValueGold)}
                                  </td>
                                  <td className="py-1.5 pr-3 text-right">
                                    {formatGold(costIfOutcome)}
                                  </td>
                                  <td className="py-1.5 pr-3 text-right">
                                    {formatGold(profitIfOutcome)}
                                  </td>
                                  <td className="py-1.5 text-right">
                                    {formatGold(entry.expectedProfitGold)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                          <tfoot>
                            <tr className="border-t font-medium">
                              <td className="py-1.5 pr-3">Total</td>
                              <td className="py-1.5 pr-3">
                                {formatPercent(
                                  selectedResult.revenueBreakdown.reduce(
                                    (sum, entry) => sum + entry.probability,
                                    0,
                                  ),
                                )}
                              </td>
                              <td className="py-1.5 pr-3 text-center">—</td>
                              <td className="py-1.5 pr-3 text-right">
                                {formatGold(selectedResult.expectedCostGold)}
                              </td>
                              <td className="py-1.5 pr-3 text-center">—</td>
                              <td className="py-1.5 text-right">
                                {formatGold(selectedResult.expectedProfitGold)}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  ) : null}

                  {selectedResult ? (
                    <div className="mt-4 rounded-md border p-4">
                      <div className="flex items-center gap-1.5">
                        <h3 className="text-sm font-medium">Selected steps</h3>
                        <InfoTooltip text="Best action selected at each grade along the normal-success path for the clicked target. EV shown on each step is the solved expected value from that grade onward, including retries, downgrades, breaks, recrafts, and sale outcomes." />
                      </div>
                      <div className="mt-3 space-y-2">
                        {selectedResult.selectedSteps.map((step) => (
                          <div
                            key={`${step.fromGrade}-${step.scroll.id}-${step.charm?.id ?? "none"}`}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"
                          >
                            <div>
                              <div className="font-medium">
                                {regradeData.grades[step.fromGrade]?.name ??
                                  `Grade ${step.fromGrade}`}
                              </div>
                              <div className="text-muted-foreground">
                                {step.scroll.name}
                                {step.charm ? ` + ${step.charm.name}` : ""}
                              </div>
                              <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                                <span>
                                  Regrade{" "}
                                  {formatPercent(step.successProbability)}
                                </span>
                                {step.greatProbability > 0 ? (
                                  <span>
                                    Lucky {formatPercent(step.greatProbability)}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            <div className="text-right">
                              <div>{formatGold(step.attemptCostGold)}</div>
                              <div className="text-muted-foreground">
                                EV {formatGold(step.expectedValueGold)}
                              </div>
                              {step.attemptLabor > 0 ? (
                                <div className="text-muted-foreground">
                                  {step.attemptLabor.toLocaleString(undefined, {
                                    maximumFractionDigits: 1,
                                  })}{" "}
                                  craft labor
                                </div>
                              ) : null}
                            </div>
                          </div>
                        ))}
                        {selectedResult.stopGrades.length ? (
                          <div className="text-muted-foreground rounded-md border border-dashed px-3 py-2 text-sm">
                            Sell instead of regrading on at{" "}
                            {selectedResult.stopGrades
                              .map(
                                (grade) =>
                                  regradeData.grades[grade]?.name ??
                                  `Grade ${grade}`,
                              )
                              .join(", ")}
                            .
                          </div>
                        ) : null}
                      </div>
                      {projectionStep && tapProjection ? (
                        <div className="mt-4 rounded-md border p-3">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-1.5">
                              <h4 className="text-sm font-medium">
                                Target projection
                              </h4>
                              <InfoTooltip text="Expected taps needed to get the requested number of pieces at the selected target grade or better from this one regrade step. Normal and lucky outcomes are shown separately so overshoot byproducts are visible. This does not include recovery after failures, recrafts, or earlier chain steps." />
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <label className="flex items-center gap-2 text-sm">
                                <span className="text-muted-foreground">
                                  Step
                                </span>
                                <Select
                                  className="bg-background h-8 rounded-md border px-2 text-sm"
                                  value={effectiveProjectionStepKey ?? ""}
                                  onChange={(event) =>
                                    setProjectionStepKey(event.target.value)
                                  }
                                >
                                  {projectionSteps.map((step) => (
                                    <option
                                      key={getProjectionStepKey(step)}
                                      value={getProjectionStepKey(step)}
                                    >
                                      {formatProjectionStepLabel(step)}
                                    </option>
                                  ))}
                                </Select>
                              </label>
                              <label className="flex items-center gap-2 text-sm">
                                <span className="text-muted-foreground">
                                  Target
                                </span>
                                <Select
                                  className="bg-background h-8 rounded-md border px-2 text-sm"
                                  value={effectiveProjectionTargetGrade ?? ""}
                                  onChange={(event) =>
                                    setProjectionTargetGrade(
                                      Number.parseInt(event.target.value, 10),
                                    )
                                  }
                                >
                                  {projectionTargetGrades.map((grade) => (
                                    <option key={grade} value={grade}>
                                      {regradeData.grades[grade]?.name ??
                                        `Grade ${grade}`}
                                    </option>
                                  ))}
                                </Select>
                              </label>
                              <label className="flex items-center gap-2 text-sm">
                                <span className="text-muted-foreground">
                                  Wanted
                                </span>
                                <Input
                                  className="h-8 w-20"
                                  inputMode="decimal"
                                  value={projectionTargetCountInput}
                                  onChange={(event) =>
                                    setProjectionTargetCountInput(
                                      event.target.value,
                                    )
                                  }
                                />
                              </label>
                            </div>
                          </div>
                          <div className="text-muted-foreground mt-1 text-xs">
                            Final step:{" "}
                            {regradeData.grades[projectionStep.fromGrade]
                              ?.name ??
                              `Grade ${projectionStep.fromGrade}`}{" "}
                            to{" "}
                            {regradeData.grades[projectionStep.normalToGrade]
                              ?.name ?? `Grade ${projectionStep.normalToGrade}`}
                            {projectionStep.greatProbability > 0 ? (
                              <>
                                {" "}
                                / lucky to{" "}
                                {regradeData.grades[projectionStep.greatToGrade]
                                  ?.name ??
                                  `Grade ${projectionStep.greatToGrade}`}
                              </>
                            ) : null}
                          </div>
                          <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                            <ProjectionStat
                              label="Starting taps"
                              value={tapProjection.requiredStartingTaps}
                            />
                            <ProjectionStat
                              label="Total taps"
                              value={tapProjection.requiredTaps}
                            />
                            <ProjectionStat
                              label={`Target+ (${
                                regradeData.grades[tapProjection.targetGrade]
                                  ?.name ?? `Grade ${tapProjection.targetGrade}`
                              })`}
                              value={tapProjection.expectedTargetOrBetter}
                            />
                            <ProjectionStat
                              label="Normal successes"
                              value={tapProjection.expectedNormalHits}
                            />
                            <ProjectionStat
                              label="Lucky successes"
                              value={tapProjection.expectedLuckyHits}
                            />
                            <ProjectionStat
                              label="Failed taps"
                              value={tapProjection.expectedFailures}
                            />
                          </div>
                          <div className="mt-3 grid gap-3 md:grid-cols-2">
                            <ProjectionBreakdown
                              title="Tap stages"
                              entries={tapProjection.tapBreakdown.map(
                                (entry) => ({
                                  key: entry.fromGrade,
                                  label:
                                    regradeData.grades[entry.fromGrade]?.name ??
                                    `Grade ${entry.fromGrade}`,
                                  value: entry.expectedTaps,
                                }),
                              )}
                            />
                            <ProjectionBreakdown
                              title="Final outcomes"
                              entries={tapProjection.gradeOutcomes.map(
                                (entry) => ({
                                  key: entry.grade,
                                  label: `${
                                    regradeData.grades[entry.grade]?.name ??
                                    `Grade ${entry.grade}`
                                  }${
                                    entry.grade > tapProjection.targetGrade
                                      ? " byproduct"
                                      : ""
                                  }`,
                                  value: entry.expectedCount,
                                }),
                              )}
                            />
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </>
              )}
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              No supported regrade item found.
            </p>
          )}
        </section>
      </div>
    </PageShell>
  );
}

function SummaryCard({
  label,
  value,
  detail,
  helpText,
}: {
  label: string;
  value: string;
  detail?: string;
  helpText?: string;
}) {
  return (
    <div className="rounded-md border p-4">
      <div className="text-muted-foreground flex items-center gap-1.5 text-[11.5px]">
        <span>{label}</span>
        {helpText ? <InfoTooltip text={helpText} /> : null}
      </div>
      <div className="mt-0.5 text-[15px] font-medium tabular-nums">{value}</div>
      {detail ? (
        <div className="text-muted-foreground mt-1 text-sm">{detail}</div>
      ) : null}
    </div>
  );
}

function ProjectionStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-muted/30 rounded-md px-3 py-2">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="mt-0.5 font-medium">
        {value.toLocaleString(undefined, { maximumFractionDigits: 2 })}
      </div>
    </div>
  );
}

function ProjectionBreakdown({
  title,
  entries,
}: {
  title: string;
  entries: { key: number; label: string; value: number }[];
}) {
  const visibleEntries = entries.filter((entry) => entry.value > 0.000001);

  return (
    <div className="rounded-md border px-3 py-2">
      <div className="text-muted-foreground text-[11.5px]">{title}</div>
      <div className="mt-2 space-y-1 text-sm">
        {visibleEntries.length ? (
          visibleEntries.map((entry) => (
            <div
              key={entry.key}
              className="flex items-center justify-between gap-3"
            >
              <span>{entry.label}</span>
              <span className="font-medium">
                {entry.value.toLocaleString(undefined, {
                  maximumFractionDigits: 2,
                })}
              </span>
            </div>
          ))
        ) : (
          <div className="text-muted-foreground">No expected outcomes.</div>
        )}
      </div>
    </div>
  );
}

function getProjectionStepKey(step: RegradeActionChoice): string {
  return [
    step.fromGrade,
    step.normalToGrade,
    step.greatToGrade,
    step.scroll.id,
    step.charm?.id ?? "none",
  ].join(":");
}

function formatProjectionStepLabel(step: RegradeActionChoice): string {
  const fromGrade =
    regradeData.grades[step.fromGrade]?.name ?? `Grade ${step.fromGrade}`;
  const normalGrade =
    regradeData.grades[step.normalToGrade]?.name ??
    `Grade ${step.normalToGrade}`;
  const luckyGrade =
    regradeData.grades[step.greatToGrade]?.name ?? `Grade ${step.greatToGrade}`;
  return step.greatProbability > 0
    ? `${fromGrade} -> ${normalGrade} / ${luckyGrade}`
    : `${fromGrade} -> ${normalGrade}`;
}

function UpgradeCostBreakdown({
  upgradeCost,
}: {
  upgradeCost: UpgradeCostSummary;
}) {
  const stageCostGold = upgradeCost.stages.reduce(
    (sum, stage) => sum + stage.costGold,
    0,
  );
  const stageLabor = upgradeCost.stages.reduce(
    (sum, stage) => sum + stage.labor,
    0,
  );
  const rerollCostGold = sumRerollCost(upgradeCost.rerolls);
  const rerollLabor = upgradeCost.rerolls.reduce(
    (sum, reroll) => sum + reroll.labor,
    0,
  );

  return (
    <div className="mt-4 rounded-md border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-medium">Upgrade cost breakdown</h3>
          <InfoTooltip text="Fixed cost added when the regrade target is reached. Craft stages are deterministic recipe costs. Reroll stages are expected mana-seal failures needed to hit the required variant." />
        </div>
        <div className="text-muted-foreground text-sm">
          {formatGold(upgradeCost.costGold)} · {upgradeCost.labor.toFixed(1)}{" "}
          labor
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <div className="text-muted-foreground text-[11.5px]">
            Craft stages
          </div>
          <div className="mt-2 divide-y rounded-md border">
            {upgradeCost.stages.map((stage) => (
              <div
                key={stage.itemId}
                className="flex flex-wrap items-start justify-between gap-3 px-3 py-2 text-sm"
              >
                <div>
                  <div className="font-medium">{stage.itemName}</div>
                  <div className="text-muted-foreground">
                    consumes {stage.consumedItemName}
                  </div>
                </div>
                <div className="text-right">
                  <div>{formatGold(stage.costGold)}</div>
                  <div className="text-muted-foreground">
                    {stage.labor.toFixed(1)} labor
                  </div>
                </div>
              </div>
            ))}
            <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm font-medium">
              <span>Craft subtotal</span>
              <span>
                {formatGold(stageCostGold)} · {stageLabor.toFixed(1)} labor
              </span>
            </div>
          </div>
        </div>

        <div>
          <div className="text-muted-foreground text-[11.5px]">
            Reroll stages
          </div>
          <div className="mt-2 divide-y rounded-md border">
            {upgradeCost.rerolls.length ? (
              upgradeCost.rerolls.map((reroll) => (
                <div key={reroll.tier} className="px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="font-medium">
                        {formatTierName(reroll.tier)} rerolls
                      </div>
                      <div className="text-muted-foreground">
                        {reroll.sealName}
                      </div>
                    </div>
                    <div className="text-right">
                      <div>{formatGold(reroll.costGold)}</div>
                      <div className="text-muted-foreground">
                        {reroll.labor.toFixed(1)} labor
                      </div>
                    </div>
                  </div>
                  <div className="text-muted-foreground mt-2 grid gap-1 text-xs sm:grid-cols-3">
                    <div>
                      Expected rerolls:{" "}
                      {reroll.expectedFailedRerolls.toLocaleString(undefined, {
                        maximumFractionDigits: 2,
                      })}
                    </div>
                    <div>
                      Initial craft chance: {formatPercent(reroll.successRate)}
                    </div>
                    <div>
                      Reseal chance: {formatPercent(reroll.resealSuccessRate)}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-muted-foreground px-3 py-2 text-sm">
                No rerolls included.
              </div>
            )}
            <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm font-medium">
              <span>Reroll subtotal</span>
              <span>
                {formatGold(rerollCostGold)} · {rerollLabor.toFixed(1)} labor
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function TableHeader({ label, helpText }: { label: string; helpText: string }) {
  return (
    <th className="px-3 py-1.5 font-medium">
      <span className="flex items-center gap-1.5">
        {label}
        <InfoTooltip text={helpText} side="bottom" />
      </span>
    </th>
  );
}

function OutcomeTableHeader({
  label,
  helpText,
  align = "left",
  last = false,
}: {
  label: string;
  helpText: string;
  align?: "left" | "right";
  last?: boolean;
}) {
  return (
    <th
      scope="col"
      className={`py-1 font-medium ${last ? "" : "pr-3"} ${align === "right" ? "text-right" : "text-left"}`}
    >
      <span
        className={`flex items-center gap-1.5 ${align === "right" ? "justify-end" : ""}`}
      >
        {label}
        <InfoTooltip text={helpText} side="bottom" />
      </span>
    </th>
  );
}
function SaleValueInputs({
  values,
  selectedGrades,
  onCommit,
  onSelectedGradesChange,
}: {
  values: Record<number, string>;
  selectedGrades: number[];
  onCommit: (values: Record<number, string>) => void;
  onSelectedGradesChange: (grades: number[]) => void;
}) {
  const valuesKey = useMemo(() => JSON.stringify(values), [values]);
  const [draftState, setDraftState] = useState(() => ({
    values,
    valuesKey,
  }));
  if (draftState.valuesKey !== valuesKey) {
    setDraftState({ values, valuesKey });
  }
  const draftValues =
    draftState.valuesKey === valuesKey ? draftState.values : values;
  const draftValuesKey = useMemo(
    () => JSON.stringify(draftValues),
    [draftValues],
  );
  const selectedGradeSet = useMemo(
    () => new Set(selectedGrades),
    [selectedGrades],
  );

  useEffect(() => {
    if (draftValuesKey === valuesKey) return;
    const timeoutId = window.setTimeout(() => {
      onCommit(draftValues);
    }, 300);

    return () => window.clearTimeout(timeoutId);
  }, [draftValues, draftValuesKey, onCommit, valuesKey]);

  function updateDraftValue(grade: number, value: string) {
    setDraftState((current) => ({
      valuesKey: current.valuesKey,
      values: {
        ...current.values,
        [grade]: value,
      },
    }));
  }

  function toggleSelectedGrade(grade: number) {
    const nextGrades = selectedGradeSet.has(grade)
      ? selectedGrades.filter((selectedGrade) => selectedGrade !== grade)
      : [...selectedGrades, grade].sort((a, b) => a - b);

    if (nextGrades.length === 0) return;
    onSelectedGradesChange(nextGrades);
  }

  return (
    <div className="mt-6 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-muted-foreground flex items-center gap-1.5 text-sm">
          <span>Sell tiers</span>
          <InfoTooltip text="Only selected tiers are treated as sale outcomes in the EV calculation. Values for hidden tiers are kept so toggling them back on restores the input." />
        </div>
        {TARGET_GRADES.map((grade) => (
          <Button
            key={grade}
            type="button"
            size="sm"
            variant={selectedGradeSet.has(grade) ? "active" : "outline"}
            onClick={() => toggleSelectedGrade(grade)}
          >
            {regradeData.grades[grade]?.name ?? `Grade ${grade}`}
          </Button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TARGET_GRADES.filter((grade) => selectedGradeSet.has(grade)).map(
          (grade) => (
            <label key={grade} className="space-y-1 text-sm">
              <span className="text-muted-foreground flex items-center gap-1.5">
                <span>
                  {regradeData.grades[grade]?.name ?? `Grade ${grade}`} sale
                  value
                </span>
                <InfoTooltip text="Gold you expect to receive if the item is sold at this grade. This value is only used while this tier is selected in Sell tiers." />
              </span>
              <Input
                inputMode="decimal"
                value={draftValues[grade] ?? ""}
                onChange={(event) =>
                  updateDraftValue(grade, event.target.value)
                }
                placeholder="Gold"
              />
            </label>
          ),
        )}
      </div>
    </div>
  );
}

function RegradeMaterialsSection({
  selectedItem,
  selectedTargetGrade,
  baseRecraft,
  baseCraftData,
  upgradeCost,
  selectedSteps,
  consumablePriceMap,
  consumableLaborMap,
  consumableCraftDataByItemId,
  upgradeCraftDataByItemId,
  delphinadSealCraftDataByItemId,
  ayanadSealCraftData,
  overrideMap,
  proficiencyMap,
  manualCraftModes,
  setCraftMode,
  onSavePriceOverride,
  collapsedCraftIds,
  toggleCollapsed,
}: {
  selectedItem: SupportedRegradeItem;
  selectedTargetGrade: number | null;
  baseRecraft: RecraftSummary;
  baseCraftData: ForItemOutput;
  upgradeCost: UpgradeCostSummary;
  selectedSteps: RegradeActionChoice[];
  consumablePriceMap: ConsumablePriceMap;
  consumableLaborMap: ConsumableLaborMap;
  consumableCraftDataByItemId: ReadonlyMap<number, ForItemOutput>;
  upgradeCraftDataByItemId: ReadonlyMap<number, ForItemOutput>;
  delphinadSealCraftDataByItemId: ReadonlyMap<number, ForItemOutput>;
  ayanadSealCraftData: ForItemOutput | null;
  overrideMap: OverrideMap;
  proficiencyMap: ProficiencyMap;
  manualCraftModes: CraftModeMap;
  setCraftMode: (itemId: number, mode: CraftMode) => void;
  onSavePriceOverride: (itemId: number, price: number) => void;
  collapsedCraftIds: Set<number>;
  toggleCollapsed: (craftId: number) => void;
}) {
  return (
    <div className="rounded-md border p-3">
      <div className="mb-3 flex items-center gap-1.5">
        <h2 className="text-sm font-medium">Materials</h2>
        <InfoTooltip text="Recipe materials used by the current regrade path. Buy/Craft choices and price overrides update the costs used by the EV table." />
      </div>

      <div className="space-y-3">
        <RegradeCraftBreakdown
          title="Base recraft"
          entry={baseRecraft.craft}
          itemId={baseCraftData.item.id}
          craftData={baseCraftData}
          overrideMap={overrideMap}
          proficiencyMap={proficiencyMap}
          manualCraftModes={manualCraftModes}
          setCraftMode={setCraftMode}
          onSavePriceOverride={onSavePriceOverride}
          collapsedCraftIds={collapsedCraftIds}
          toggleCollapsed={toggleCollapsed}
        />

        {upgradeCost.stages.map((stage) => {
          const craftData = upgradeCraftDataByItemId.get(stage.itemId);
          return craftData ? (
            <RegradeCraftBreakdown
              key={`stage-${stage.itemId}`}
              title={stage.itemName}
              entry={stage.craft}
              itemId={stage.itemId}
              craftData={craftData}
              excludedItemIds={[stage.consumedItemId]}
              overrideMap={overrideMap}
              proficiencyMap={proficiencyMap}
              manualCraftModes={manualCraftModes}
              setCraftMode={setCraftMode}
              onSavePriceOverride={onSavePriceOverride}
              collapsedCraftIds={collapsedCraftIds}
              toggleCollapsed={toggleCollapsed}
            />
          ) : null;
        })}

        {upgradeCost.rerolls.map((reroll) => {
          const craftData =
            reroll.tier === "ayanad"
              ? ayanadSealCraftData
              : delphinadSealCraftDataByItemId.get(reroll.itemId);
          return craftData ? (
            <RegradeCraftBreakdown
              key={`reroll-${reroll.tier}-${reroll.itemId}`}
              title={`${formatTierName(reroll.tier)} seal`}
              entry={reroll.craft}
              itemId={reroll.itemId}
              craftData={craftData}
              overrideMap={overrideMap}
              proficiencyMap={proficiencyMap}
              manualCraftModes={manualCraftModes}
              setCraftMode={setCraftMode}
              onSavePriceOverride={onSavePriceOverride}
              collapsedCraftIds={collapsedCraftIds}
              toggleCollapsed={toggleCollapsed}
            />
          ) : null;
        })}

        <RegradeConsumablesBreakdown
          selectedSteps={selectedSteps}
          selectedItem={selectedItem}
          selectedTargetGrade={selectedTargetGrade}
          consumablePriceMap={consumablePriceMap}
          consumableLaborMap={consumableLaborMap}
          consumableCraftDataByItemId={consumableCraftDataByItemId}
          overrideMap={overrideMap}
          proficiencyMap={proficiencyMap}
          manualCraftModes={manualCraftModes}
          setCraftMode={setCraftMode}
          onSavePriceOverride={onSavePriceOverride}
          collapsedCraftIds={collapsedCraftIds}
          toggleCollapsed={toggleCollapsed}
        />
      </div>
    </div>
  );
}

function RegradeConsumablesBreakdown({
  selectedSteps,
  selectedItem,
  selectedTargetGrade,
  consumablePriceMap,
  consumableLaborMap,
  consumableCraftDataByItemId,
  overrideMap,
  proficiencyMap,
  manualCraftModes,
  setCraftMode,
  onSavePriceOverride,
  collapsedCraftIds,
  toggleCollapsed,
}: {
  selectedSteps: RegradeActionChoice[];
  selectedItem: SupportedRegradeItem;
  selectedTargetGrade: number | null;
  consumablePriceMap: ConsumablePriceMap;
  consumableLaborMap: ConsumableLaborMap;
  consumableCraftDataByItemId: ReadonlyMap<number, ForItemOutput>;
  overrideMap: OverrideMap;
  proficiencyMap: ProficiencyMap;
  manualCraftModes: CraftModeMap;
  setCraftMode: (itemId: number, mode: CraftMode) => void;
  onSavePriceOverride: (itemId: number, price: number) => void;
  collapsedCraftIds: Set<number>;
  toggleCollapsed: (craftId: number) => void;
}) {
  const selectedConsumableIds = new Set(
    selectedSteps.flatMap((step) => [
      step.scroll.id,
      ...(step.charm ? [step.charm.id] : []),
    ]),
  );
  const availableScrolls = regradeData.scrolls.filter(
    (scroll) => scroll.type === selectedItem.type,
  );
  const applicableGrades = Array.from(
    {
      length: Math.max(
        0,
        (selectedTargetGrade ?? RECRAFT_START_GRADE + 1) - RECRAFT_START_GRADE,
      ),
    },
    (_, index) => RECRAFT_START_GRADE + index,
  );
  const availableCharms = [
    ...new Map(
      applicableGrades
        .flatMap((grade) => getApplicableCharms(selectedItem, grade))
        .map((charm) => [charm.id, charm] as const),
    ).values(),
  ];

  return (
    <div className="rounded-md border p-3">
      <div className="mb-2.5 flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <p className="truncate font-semibold">Regrade consumables</p>
          <InfoTooltip text="Scrolls and charms available for this item and target. The solver only uses priced consumables, and selected policy items are marked below." />
        </div>
        <p className="text-muted-foreground text-xs">
          {availableScrolls.length + availableCharms.length} available
        </p>
      </div>

      <div className="space-y-3">
        <div>
          <div className="text-muted-foreground mb-1 text-[11.5px]">
            Scrolls
          </div>
          <ul className="flex flex-col gap-1">
            {availableScrolls.map((scroll) => (
              <RegradeConsumableRow
                key={scroll.id}
                consumable={scroll}
                selected={selectedConsumableIds.has(scroll.id)}
                unitPrice={consumablePriceMap.get(scroll.id) ?? 0}
                unitLabor={consumableLaborMap.get(scroll.id) ?? 0}
                craftData={consumableCraftDataByItemId.get(scroll.id)}
                overrideMap={overrideMap}
                proficiencyMap={proficiencyMap}
                manualCraftModes={manualCraftModes}
                setCraftMode={setCraftMode}
                onSavePriceOverride={onSavePriceOverride}
                collapsedCraftIds={collapsedCraftIds}
                toggleCollapsed={toggleCollapsed}
              />
            ))}
          </ul>
        </div>

        <div>
          <div className="text-muted-foreground mb-1 text-[11.5px]">Charms</div>
          {availableCharms.length ? (
            <ul className="flex flex-col gap-1">
              {availableCharms.map((charm) => (
                <RegradeConsumableRow
                  key={charm.id}
                  consumable={charm}
                  selected={selectedConsumableIds.has(charm.id)}
                  unitPrice={consumablePriceMap.get(charm.id) ?? 0}
                  unitLabor={consumableLaborMap.get(charm.id) ?? 0}
                  craftData={consumableCraftDataByItemId.get(charm.id)}
                  overrideMap={overrideMap}
                  proficiencyMap={proficiencyMap}
                  manualCraftModes={manualCraftModes}
                  setCraftMode={setCraftMode}
                  onSavePriceOverride={onSavePriceOverride}
                  collapsedCraftIds={collapsedCraftIds}
                  toggleCollapsed={toggleCollapsed}
                />
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">
              No charms apply before the selected target.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function RegradeConsumableRow({
  consumable,
  selected,
  unitPrice,
  unitLabor,
  craftData,
  overrideMap,
  proficiencyMap,
  manualCraftModes,
  setCraftMode,
  onSavePriceOverride,
  collapsedCraftIds,
  toggleCollapsed,
}: {
  consumable: {
    id: number;
    name: string;
    icon: string;
  };
  selected: boolean;
  unitPrice: number;
  unitLabor: number;
  craftData?: ForItemOutput;
  overrideMap: OverrideMap;
  proficiencyMap: ProficiencyMap;
  manualCraftModes: CraftModeMap;
  setCraftMode: (itemId: number, mode: CraftMode) => void;
  onSavePriceOverride: (itemId: number, price: number) => void;
  collapsedCraftIds: Set<number>;
  toggleCollapsed: (craftId: number) => void;
}) {
  const isCustom = overrideMap.has(consumable.id);
  const isCraftable = !!craftData?.crafts.length;
  const mode = manualCraftModes[consumable.id] ?? "buy";
  const craft = isCraftable
    ? pickPreferredRegradeConsumableCraft(
        consumable.id,
        craftData,
        overrideMap,
        manualCraftModes,
      )
    : null;

  return (
    <Fragment>
      <RecipeItemRow
        icon={<ItemIcon icon={consumable.icon} name={consumable.name} />}
        name={consumable.name}
        amount={selected ? 1 : undefined}
        controls={
          isCraftable ? (
            <CraftModeToggle
              mode={mode}
              onBuy={() => setCraftMode(consumable.id, "buy")}
              onCraft={() => setCraftMode(consumable.id, "craft")}
            />
          ) : null
        }
        value={
          <span className="text-muted-foreground flex shrink-0 items-center gap-2 tabular-nums">
            <input
              type="number"
              min="0"
              step="0.01"
              defaultValue={unitPrice > 0 ? unitPrice.toFixed(2) : ""}
              onBlur={(event) => {
                const parsed = parsePriceOverrideInput(
                  event.currentTarget.value,
                );
                if (parsed != null && parsed !== unitPrice) {
                  onSavePriceOverride(consumable.id, parsed);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.currentTarget.blur();
                }
              }}
              className="bg-background w-20 rounded-md border px-2 py-1 text-right text-xs tabular-nums"
            />
            {isCustom && mode === "buy" ? (
              <span className="text-primary text-xs">(custom)</span>
            ) : null}
            {selected ? (
              <span className="bg-primary/10 text-primary rounded px-1.5 py-0.5 text-xs">
                selected
              </span>
            ) : null}
            {unitLabor > 0 ? (
              <span className="text-xs text-amber-500">
                {unitLabor.toLocaleString(undefined, {
                  maximumFractionDigits: 1,
                })}
                L
              </span>
            ) : null}
            <span className="text-foreground/70">{formatGold(unitPrice)}</span>
          </span>
        }
      />

      {mode === "craft" && craftData && craft ? (
        <li className="border-muted-foreground/20 my-0.5 ml-3 border-l-2 pl-3">
          <RegradeCraftBreakdown
            entry={craft}
            itemId={consumable.id}
            craftData={craftData}
            overrideMap={overrideMap}
            proficiencyMap={proficiencyMap}
            manualCraftModes={manualCraftModes}
            setCraftMode={setCraftMode}
            onSavePriceOverride={onSavePriceOverride}
            collapsedCraftIds={collapsedCraftIds}
            toggleCollapsed={toggleCollapsed}
            depth={1}
          />
        </li>
      ) : null}
    </Fragment>
  );
}

function RegradeCraftBreakdown({
  title,
  entry,
  itemId,
  craftData,
  excludedItemIds = [],
  overrideMap,
  proficiencyMap,
  manualCraftModes,
  setCraftMode,
  onSavePriceOverride,
  collapsedCraftIds,
  toggleCollapsed,
  depth = 0,
}: {
  title?: string;
  entry: ForItemOutput["crafts"][number];
  itemId: number;
  craftData: ForItemOutput;
  excludedItemIds?: number[];
  overrideMap: OverrideMap;
  proficiencyMap: ProficiencyMap;
  manualCraftModes: CraftModeMap;
  setCraftMode: (itemId: number, mode: CraftMode) => void;
  onSavePriceOverride: (itemId: number, price: number) => void;
  collapsedCraftIds: Set<number>;
  toggleCollapsed: (craftId: number) => void;
  depth?: number;
}) {
  const priceMap = buildPriceMap(craftData.prices);
  const excludedIds = new Set(excludedItemIds);
  const materials = entry.materials.filter(
    ({ item }) => !excludedIds.has(item.id),
  );
  const isCollapsed =
    depth === 0
      ? !collapsedCraftIds.has(entry.craft.id)
      : collapsedCraftIds.has(entry.craft.id);
  const modes = isCollapsed
    ? manualCraftModes
    : getEffectiveCraftModes(
        materials,
        craftData.subcraftsByItemId,
        priceMap,
        overrideMap,
        manualCraftModes,
      );
  const total = isCollapsed
    ? 0
    : materials.reduce((sum, { item, amount }) => {
        const unit = getChosenMaterialUnitCost(
          item,
          craftData.subcraftsByItemId,
          priceMap,
          overrideMap,
          modes,
        );
        return sum + unit * amount;
      }, 0);
  const hasPrices = !isCollapsed && (priceMap.size > 0 || overrideMap.size > 0);
  const hasCraftable =
    !isCollapsed &&
    materials.some(
      ({ item }) => !!craftData.subcraftsByItemId[item.id]?.length,
    );

  return (
    <RecipeCardShell depth={depth}>
      <RecipeHeader
        depth={depth}
        title={title ?? entry.craft.name}
        proficiency={entry.craft.proficiency}
        laborLabel={
          !isCollapsed && entry.craft.labor > 0
            ? `${getSelectedCraftUnitLabor(
                entry,
                itemId,
                craftData.subcraftsByItemId,
                priceMap,
                overrideMap,
                proficiencyMap,
                modes,
              ).toLocaleString(undefined, { maximumFractionDigits: 1 })} labor`
            : null
        }
        materialsLabel={hasPrices ? formatGold(total) : null}
        collapseToggle={
          <button
            type="button"
            onClick={() => toggleCollapsed(entry.craft.id)}
            className="text-muted-foreground hover:text-foreground shrink-0 text-xs"
            aria-label={isCollapsed ? "Expand craft" : "Collapse craft"}
          >
            {isCollapsed ? "▶" : "▼"}
          </button>
        }
      />

      {!isCollapsed ? (
        <>
          <ul className="flex flex-col gap-1">
            {materials.map(({ item, amount }) => {
              const isCraftable =
                !!craftData.subcraftsByItemId[item.id]?.length;
              const mode = modes[item.id] ?? "buy";
              const customPrice = overrideMap.get(item.id);
              const price = priceMap.get(item.id);
              const isCustom = customPrice != null;
              const buyUnit = getItemPrice(item.id, priceMap, overrideMap);
              const forceBuy = isForcedAuctionHouseMaterial(item);
              const craftUnit =
                isCraftable && !forceBuy
                  ? deepCraftCost(
                      item.id,
                      craftData.subcraftsByItemId,
                      priceMap,
                      overrideMap,
                      modes,
                    )
                  : 0;
              const unit =
                mode === "craft" && isCraftable && !forceBuy
                  ? craftUnit
                  : buyUnit;
              const lineTotal = unit * amount;
              const hasPrice = isCustom || !!price;
              const totalDiff =
                isCraftable && !forceBuy && hasPrice
                  ? (buyUnit - craftUnit) * amount
                  : null;
              const subEntries = craftData.subcraftsByItemId[item.id];
              const subEntry =
                isCraftable && subEntries?.length
                  ? pickCheapestCraftForItem(
                      subEntries,
                      item.id,
                      craftData.subcraftsByItemId,
                      priceMap,
                      overrideMap,
                      modes,
                    )
                  : null;
              const subLabor = subEntry
                ? getChosenMaterialLabor(
                    item,
                    craftData.subcraftsByItemId,
                    priceMap,
                    overrideMap,
                    proficiencyMap,
                    modes,
                  )
                : 0;

              return (
                <Fragment key={item.id}>
                  <RecipeItemRow
                    icon={<ItemIcon icon={item.icon} name={item.name} />}
                    name={item.name}
                    amount={amount}
                    controls={
                      isCraftable && !forceBuy ? (
                        <CraftModeToggle
                          mode={mode}
                          onBuy={() => setCraftMode(item.id, "buy")}
                          onCraft={() => setCraftMode(item.id, "craft")}
                        />
                      ) : null
                    }
                    value={
                      hasPrice || mode === "craft" ? (
                        <span className="text-muted-foreground flex shrink-0 items-center gap-2 tabular-nums">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            defaultValue={unit > 0 ? unit.toFixed(2) : ""}
                            onBlur={(event) => {
                              const parsed = parsePriceOverrideInput(
                                event.currentTarget.value,
                              );
                              if (parsed != null && parsed !== buyUnit) {
                                onSavePriceOverride(item.id, parsed);
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.currentTarget.blur();
                              }
                            }}
                            className="bg-background w-20 rounded-md border px-2 py-1 text-right text-xs tabular-nums"
                          />
                          {isCustom && mode === "buy" ? (
                            <span className="text-primary text-xs">
                              (custom)
                            </span>
                          ) : null}
                          {mode === "craft" &&
                          isCraftable &&
                          !forceBuy &&
                          subLabor > 0 ? (
                            <span className="text-xs text-amber-500">
                              {subLabor.toLocaleString(undefined, {
                                maximumFractionDigits: 0,
                              })}
                              L +
                            </span>
                          ) : null}
                          <span className="text-foreground/70">
                            {formatGold(unit)}
                          </span>
                          {amount > 1 ? (
                            <span className="text-foreground font-medium">
                              = {formatGold(lineTotal)}
                            </span>
                          ) : null}
                        </span>
                      ) : null
                    }
                    diff={
                      totalDiff !== null ? (
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium tabular-nums ${
                            totalDiff > 0
                              ? "bg-green-500/10 text-green-600 dark:text-green-400"
                              : totalDiff < 0
                                ? "bg-red-500/10 text-red-500"
                                : "text-muted-foreground"
                          }`}
                        >
                          {totalDiff > 0
                            ? `↓ ${formatGold(totalDiff)}`
                            : totalDiff < 0
                              ? `↑ ${formatGold(Math.abs(totalDiff))}`
                              : "="}
                        </span>
                      ) : null
                    }
                  />

                  {mode === "craft" && isCraftable && !forceBuy && subEntry ? (
                    <li className="border-muted-foreground/20 my-0.5 ml-3 border-l-2 pl-3">
                      <RegradeCraftBreakdown
                        entry={subEntry}
                        itemId={item.id}
                        craftData={craftData}
                        overrideMap={overrideMap}
                        proficiencyMap={proficiencyMap}
                        manualCraftModes={manualCraftModes}
                        setCraftMode={setCraftMode}
                        onSavePriceOverride={onSavePriceOverride}
                        collapsedCraftIds={collapsedCraftIds}
                        toggleCollapsed={toggleCollapsed}
                        depth={depth + 1}
                      />
                    </li>
                  ) : null}
                </Fragment>
              );
            })}
          </ul>

          {depth === 0 && hasCraftable ? <RecipeLegend /> : null}
        </>
      ) : null}
    </RecipeCardShell>
  );
}

const REGRADE_OVERVIEW_GROUPS = {
  Leather: ["Jerkin", "Breeches", "Cap", "Fists", "Guards", "Belt", "Boots"],
  Cloth: ["Shirt", "Pants", "Hood", "Gloves", "Sleeves", "Sash", "Shoes"],
  Plate: [
    "Cuirass",
    "Greaves",
    "Helm",
    "Gauntlets",
    "Vambraces",
    "Tassets",
    "Sabatons",
  ],
} as const;

type RegradeOverviewGroup = keyof typeof REGRADE_OVERVIEW_GROUPS | "Weapons";

function chunkValues<T>(values: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

function RegradeCostOverview({
  overrideMap,
  proficiencyMap,
}: {
  overrideMap: OverrideMap;
  proficiencyMap: ProficiencyMap;
}) {
  const trpc = useTRPC();
  const [group, setGroup] = useState<RegradeOverviewGroup>("Cloth");
  const [grades, setGrades] = useState<number[]>([9, 10]);
  const [glowing, setGlowing] = useState(true);
  const gearTypes = useMemo(() => getMagnificentGearTypes(), []);
  const visibleTypes = useMemo(() => {
    if (group === "Weapons") {
      return gearTypes.filter(
        (type) => type.representativeItem.type === "weapon",
      );
    }
    const pieces: readonly string[] = REGRADE_OVERVIEW_GROUPS[group];
    return gearTypes.filter((type) => pieces.includes(type.piece));
  }, [gearTypes, group]);

  const names = useMemo(
    () => [
      ...new Set(
        visibleTypes.flatMap((type) => [
          type.sealedUpgradeNames.epherium,
          type.sealedUpgradeNames.delphinad,
          type.sealedUpgradeNames.ayanad,
          ...(["Magnificent", "Epherium", "Delphinad"] as const).flatMap(
            (tier) => getMagnificentVariantNames(type.piece, tier),
          ),
        ]),
      ),
    ],
    [visibleTypes],
  );
  const exactQueries = useQueries({
    queries: chunkValues(names, 50).map((chunk) =>
      trpc.items.byExactNames.queryOptions(chunk),
    ),
  });
  const exactMap = new Map(
    exactQueries
      .flatMap((query) => query.data ?? [])
      .map((row) => [row.item.name, row.item]),
  );
  const sealNames = [
    ...new Set(
      visibleTypes.flatMap((type) =>
        INTERMEDIATE_REROLL_TIERS.flatMap((tier) =>
          getMagnificentVariantNames(
            type.piece,
            INTERMEDIATE_REROLL_TIER_NAMES[tier],
          ).flatMap((name) => {
            const item = exactMap.get(name);
            const equip = item ? detectPieceAndTier(item.name) : null;
            if (!item || !equip) return [];
            const sealName = resolveTieredManaSealName(tier, {
              name: item.name,
              category: item.category,
              equip,
            });
            return sealName ? [sealName] : [];
          }),
        ),
      ),
    ),
  ];
  const sealQueries = useQueries({
    queries: chunkValues(sealNames, 50).map((chunk) =>
      trpc.items.byExactNames.queryOptions(chunk),
    ),
  });
  const sealItemsByName = new Map(
    sealQueries
      .flatMap((query) => query.data ?? [])
      .map((row) => [row.item.name, row.item]),
  );
  const craftIds = [
    ...new Set([
      ...visibleTypes.map((type) => type.representativeItem.id),
      ...visibleTypes.flatMap((type) =>
        [
          type.sealedUpgradeNames.epherium,
          type.sealedUpgradeNames.delphinad,
          type.sealedUpgradeNames.ayanad,
        ].flatMap((name) => {
          const item = exactMap.get(name);
          return item ? [item.id] : [];
        }),
      ),
      ...[...sealItemsByName.values()].map((item) => item.id),
    ]),
  ];
  const dependenciesReady =
    exactQueries.every((query) => query.isSuccess) &&
    sealQueries.every((query) => query.isSuccess);
  const craftQueries = useQueries({
    queries: chunkValues(craftIds, 50).map((chunk) => ({
      ...trpc.crafts.forItems.queryOptions(chunk),
      enabled: dependenciesReady,
      staleTime: 5 * 60 * 1000,
    })),
  });
  const craftDataById = new Map<number, ForItemOutput>(
    craftQueries.flatMap((query) =>
      Object.entries(query.data ?? {}).flatMap(([id, data]) =>
        data ? [[Number(id), data] as const] : [],
      ),
    ),
  );
  const consumableIds = [
    ...new Set([
      ...regradeData.scrolls.map((scroll) => scroll.id),
      ...getObtainableRegradeCharms().map((charm) => charm.id),
    ]),
  ];
  const consumableQuery = useQuery(
    trpc.items.pricesBatch.queryOptions(consumableIds),
  );
  const consumablePrices: ConsumablePriceMap = new Map(
    (consumableQuery.data ?? []).flatMap((price) => {
      const value = overrideMap.get(price.itemId) ?? getMarketPrice(price);
      return value > 0 ? [[price.itemId, value] as const] : [];
    }),
  );
  const ready =
    dependenciesReady &&
    craftQueries.every((query) => query.isSuccess) &&
    consumableQuery.isSuccess;
  const failed =
    exactQueries.some((query) => query.isError) ||
    sealQueries.some((query) => query.isError) ||
    craftQueries.some((query) => query.isError) ||
    consumableQuery.isError;
  const rows = ready
    ? visibleTypes.map((type) =>
        getRegradeOverviewRow({
          type,
          grades,
          glowing,
          exactMap,
          sealItemsByName,
          craftDataById,
          consumablePrices,
          overrideMap,
          proficiencyMap,
        }),
      )
    : [];

  return (
    <section
      className="space-y-4 rounded-lg border p-4"
      aria-label="Regrade cost overview"
    >
      <div>
        <h2 className="text-[14px] font-semibold tracking-tight">
          Cost overview
        </h2>
        <p className="text-muted-foreground text-sm">
          Expected cost from a Grand Magnificent piece to at least the selected
          grade, then through sealed Ayanad. The initial base piece is shown
          separately.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {(["Leather", "Cloth", "Plate", "Weapons"] as const).map((option) => (
          <Button
            key={option}
            type="button"
            size="sm"
            variant={group === option ? "active" : "outline"}
            onClick={() => setGroup(option)}
          >
            {option}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-sm">Target grades</span>
        {TARGET_GRADES.map((grade) => (
          <Button
            key={grade}
            type="button"
            size="sm"
            variant={grades.includes(grade) ? "active" : "outline"}
            onClick={() =>
              setGrades((current) =>
                current.includes(grade)
                  ? current.length > 1
                    ? current.filter((value) => value !== grade)
                    : current
                  : [...current, grade].sort((a, b) => a - b),
              )
            }
          >
            {regradeData.grades[grade]?.name ?? grade}
          </Button>
        ))}
        <label className="ml-2 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={glowing}
            onChange={(event) => setGlowing(event.target.checked)}
          />
          Glowing proc
        </label>
      </div>
      {failed ? (
        <p className="text-muted-foreground text-sm">
          Could not load cost data.
        </p>
      ) : !ready ? (
        <p className="text-muted-foreground text-sm">Loading costs…</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-[12.5px] tabular-nums">
            <thead className="bg-muted/40 text-muted-foreground text-[11.5px]">
              <tr className="text-left">
                <th className="px-3 py-1.5 font-medium">Piece</th>
                <th className="px-3 py-1.5 font-medium">Grade</th>
                <th className="px-3 py-1.5 text-right font-medium">
                  Base piece
                </th>
                <th className="px-3 py-1.5 text-right font-medium">
                  Regrading
                </th>
                <th className="px-3 py-1.5 text-right font-medium">
                  Upgrade chain
                </th>
                <th className="px-3 py-1.5 text-right font-medium">Total</th>
                <th className="px-3 py-1.5 text-right font-medium">Labor</th>
              </tr>
            </thead>
            <tbody>
              {rows.flatMap((row) =>
                grades.map((grade) => {
                  const result = row.results.get(grade);
                  const available =
                    result && Number.isFinite(result.expectedCostGold);
                  return (
                    <tr key={`${row.type.piece}:${grade}`} className="border-t">
                      <td className="px-3 py-2 font-medium">
                        <Link
                          to="/regrade"
                          hash="regrade-detail"
                          search={serializeRegradeSearch({
                            piece: row.type.piece,
                            selectedTargetGrade: grade,
                            ayanadTargetMode: "any",
                            glowingProcEnabled: glowing,
                          })}
                          className="hover:underline"
                        >
                          {row.type.displayName}
                        </Link>
                      </td>
                      <td className="px-3 py-2">
                        {regradeData.grades[grade]?.name}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {formatGold(row.baseGold)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {available
                          ? formatGold(
                              result.expectedCostGold - row.upgradeGold,
                            )
                          : "n/a"}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {formatGold(row.upgradeGold)}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold">
                        {available
                          ? formatGold(row.baseGold + result.expectedCostGold)
                          : "n/a"}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {available
                          ? (row.baseLabor + result.expectedLabor).toFixed(1)
                          : "n/a"}
                      </td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        Regrading includes replacement pieces after destruction. Upgrade chain
        includes expected Delphinad variant rerolls. Costs use market prices and
        your Price Overrides with default buy choices; open a piece to adjust
        its craft choices.
      </p>
    </section>
  );
}

function getRegradeOverviewRow(input: {
  type: ReturnType<typeof getMagnificentGearTypes>[number];
  grades: number[];
  glowing: boolean;
  exactMap: ReadonlyMap<string, CraftItem>;
  sealItemsByName: ReadonlyMap<string, CraftItem>;
  craftDataById: ReadonlyMap<number, ForItemOutput>;
  consumablePrices: ConsumablePriceMap;
  overrideMap: OverrideMap;
  proficiencyMap: ProficiencyMap;
}) {
  const {
    type,
    grades,
    glowing,
    exactMap,
    sealItemsByName,
    craftDataById,
    consumablePrices,
    overrideMap,
    proficiencyMap,
  } = input;
  const modes: CraftModeMap = {};
  const baseData = craftDataById.get(type.representativeItem.id);
  let baseGold = Number.NaN;
  let baseLabor = Number.NaN;
  // Unseal/reveal crafts list no materials; they'd price the recraft at 0.
  const baseRecipes =
    baseData?.crafts.filter((entry) => entry.materials.length > 0) ?? [];
  if (baseData && baseRecipes.length) {
    const priceMap = buildPriceMap(baseData.prices);
    const buyModes = getDefaultBuyCraftModes(baseData.subcraftsByItemId, modes);
    const craft = pickCheapestCraftForItem(
      baseRecipes,
      type.representativeItem.id,
      baseData.subcraftsByItemId,
      priceMap,
      overrideMap,
      buyModes,
    );
    if (
      craft.materials.every(
        ({ item }) => getItemPrice(item.id, priceMap, overrideMap) > 0,
      )
    ) {
      baseGold = getCraftEntryUnitCost(
        craft,
        type.representativeItem.id,
        baseData.subcraftsByItemId,
        priceMap,
        overrideMap,
        buyModes,
      );
      baseLabor = getSelectedCraftUnitLabor(
        craft,
        type.representativeItem.id,
        baseData.subcraftsByItemId,
        priceMap,
        overrideMap,
        proficiencyMap,
        buyModes,
      );
    }
  }
  const sealed = type.sealedUpgradeNames;
  const epherium = exactMap.get(sealed.epherium);
  const delphinad = exactMap.get(sealed.delphinad);
  const ayanad = exactMap.get(sealed.ayanad);
  const stage1 = epherium
    ? resolveUpgradeStage({
        craftData: craftDataById.get(epherium.id) ?? null,
        targetItemId: epherium.id,
        targetItemName: epherium.name,
        consumedItemIds: getExistingItemIds(
          getMagnificentVariantNames(type.piece, "Magnificent"),
          exactMap,
        ),
        manualCraftModes: modes,
        overrideMap,
        proficiencyMap,
      })
    : null;
  const stage2 = delphinad
    ? resolveUpgradeStage({
        craftData: craftDataById.get(delphinad.id) ?? null,
        targetItemId: delphinad.id,
        targetItemName: delphinad.name,
        consumedItemIds: getExistingItemIds(
          getMagnificentVariantNames(type.piece, "Epherium"),
          exactMap,
        ),
        manualCraftModes: modes,
        overrideMap,
        proficiencyMap,
      })
    : null;
  const stage3 = ayanad
    ? resolveUpgradeStage({
        craftData: craftDataById.get(ayanad.id) ?? null,
        targetItemId: ayanad.id,
        targetItemName: ayanad.name,
        consumedItemIds: getExistingItemIds(
          getMagnificentVariantNames(type.piece, "Delphinad"),
          exactMap,
        ),
        manualCraftModes: modes,
        overrideMap,
        proficiencyMap,
      })
    : null;
  const epheriumReroll =
    stage1 && stage2
      ? resolveIntermediateRerollCost({
          tier: "epherium",
          itemName: stage2.consumedItemName,
          itemCategory: stage2.consumedItemCategory,
          sealItemsByName,
          sealCraftDataByItemId: craftDataById,
          glowingProcEnabled:
            glowing && canCraftProcGlowing(stage1.craft.craft.id),
          manualCraftModes: modes,
          overrideMap,
          proficiencyMap,
        })
      : null;
  const reroll =
    stage2 && stage3
      ? resolveIntermediateRerollCost({
          tier: "delphinad",
          itemName: stage3.consumedItemName,
          itemCategory: stage3.consumedItemCategory,
          sealItemsByName,
          sealCraftDataByItemId: craftDataById,
          glowingProcEnabled:
            glowing && canCraftProcGlowing(stage2.craft.craft.id),
          manualCraftModes: modes,
          overrideMap,
          proficiencyMap,
        })
      : null;
  const upgradeGold =
    stage1 && stage2 && stage3 && epheriumReroll && reroll
      ? stage1.costGold +
        stage2.costGold +
        stage3.costGold +
        epheriumReroll.costGold +
        reroll.costGold
      : Number.NaN;
  const upgradeLabor =
    stage1 && stage2 && stage3 && epheriumReroll && reroll
      ? stage1.labor +
        stage2.labor +
        stage3.labor +
        epheriumReroll.labor +
        reroll.labor
      : Number.NaN;
  const results = new Map(
    grades.map((grade) => [
      grade,
      Number.isFinite(baseGold) && Number.isFinite(upgradeGold)
        ? solveExpectedRegradeToTarget({
            item: type.representativeItem,
            targetGrade: grade,
            baseRecraftCostGold: baseGold,
            baseRecraftLabor: baseLabor,
            upgradeCostGold: upgradeGold,
            upgradeLabor,
            saleValuesByGrade: new Map(),
            consumablePrices,
            candidateCharmIds: getObtainableRegradeCharms().map(
              (charm) => charm.id,
            ),
          })
        : null,
    ]),
  );
  return { type, baseGold, baseLabor, upgradeGold, results };
}

function useRegradeCraftModePreferences(scope: string) {
  const [preferences, setPreferences] = useState<Record<string, CraftModeMap>>(
    readRegradeCraftModePreferences,
  );
  const modes = preferences[scope] ?? {};

  const setCraftModePreference = useCallback(
    (itemId: number, mode: CraftMode) => {
      setPreferences((current) => {
        const next = {
          ...current,
          [scope]: { ...(current[scope] ?? {}), [itemId]: mode },
        };
        writeRegradeCraftModePreferences(next);
        return next;
      });
    },
    [scope],
  );

  return { modes, setCraftModePreference };
}

function readRegradeCraftModePreferences(): Record<string, CraftModeMap> {
  try {
    const raw = localStorage.getItem(REGRADE_CRAFT_MODE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }

    return Object.fromEntries(
      Object.entries(parsed).flatMap(([scope, rawModes]) => {
        if (
          !rawModes ||
          typeof rawModes !== "object" ||
          Array.isArray(rawModes)
        ) {
          return [];
        }

        const modes = Object.fromEntries(
          Object.entries(rawModes as Record<string, unknown>)
            .map(([itemId, mode]) => [Number(itemId), mode] as const)
            .filter(
              (entry): entry is [number, CraftMode] =>
                Number.isInteger(entry[0]) &&
                (entry[1] === "buy" || entry[1] === "craft"),
            )
            .sort(([a], [b]) => a - b),
        );

        return Object.keys(modes).length ? [[scope, modes] as const] : [];
      }),
    );
  } catch {
    return {};
  }
}

function writeRegradeCraftModePreferences(
  preferences: Record<string, CraftModeMap>,
) {
  try {
    localStorage.setItem(
      REGRADE_CRAFT_MODE_STORAGE_KEY,
      JSON.stringify(preferences),
    );
  } catch {
    // localStorage can be unavailable in private or SSR-like environments.
  }
}

function buildPriceMap(prices: ForItemOutput["prices"]): PriceMap {
  return new Map(prices.map((price) => [price.itemId, price]));
}

function buildResplendentScrollRightClickCraftData(
  scroll: (typeof regradeData.scrolls)[number],
  recipe: NonNullable<ReturnType<typeof getResplendentScrollRightClickRecipe>>,
  normalScrollCraftData: ForItemOutput | null,
  consumablePrices: PriceRow[],
  overrideMap: OverrideMap,
  manualCraftModes: CraftModeMap,
): ForItemOutput {
  const rootItem = buildRegradeConsumableCraftItem(scroll, "Talisman");
  const normalScrollItem = buildRegradeConsumableCraftItem(
    recipe.normalScroll,
    "Talisman",
  );
  const luckyPointItem = buildRegradeConsumableCraftItem(
    recipe.luckyPoint,
    "Gem",
  );
  const craftId = RESPLENDENT_RIGHT_CLICK_CRAFT_ID_OFFSET + scroll.id;
  const directMaterialIds = new Set([
    scroll.id,
    recipe.normalScroll.id,
    recipe.luckyPoint.id,
  ]);
  const directPrices = consumablePrices.filter((price) =>
    directMaterialIds.has(price.itemId),
  );
  const normalScrollCraft = normalScrollCraftData?.crafts.length
    ? pickPreferredRegradeConsumableCraft(
        recipe.normalScroll.id,
        normalScrollCraftData,
        overrideMap,
        manualCraftModes,
      )
    : null;

  return {
    item: rootItem,
    crafts: [
      {
        craft: {
          id: craftId,
          name: `${scroll.name}: Right-click Conversion`,
          labor: 0,
          primaryProductId: scroll.id,
          proficiency: null,
        },
        materials: [
          {
            craftId,
            amount: 1,
            item: normalScrollItem,
          },
          {
            craftId,
            amount: 1,
            item: luckyPointItem,
          },
        ],
        products: [
          {
            craftId,
            amount: 1,
            rate: null,
            item: rootItem,
          },
        ],
      },
    ],
    prices: dedupePriceRowsByItemId([
      ...directPrices,
      ...(normalScrollCraftData?.prices ?? []),
    ]),
    subcraftsByItemId: {
      ...(normalScrollCraftData?.subcraftsByItemId ?? {}),
      [recipe.normalScroll.id]: normalScrollCraft ? [normalScrollCraft] : [],
    },
  };
}

function buildRegradeConsumableCraftItem(
  item: { id: number; name: string; icon: string },
  category: string,
): CraftItem {
  return {
    id: item.id,
    name: item.name,
    description: null,
    category,
    level: 0,
    icon: item.icon,
    overIcon: null,
    implId: 0,
    grade: 0,
  };
}

function dedupePriceRowsByItemId(prices: PriceRow[]): PriceRow[] {
  return [...new Map(prices.map((price) => [price.itemId, price])).values()];
}

function dedupeItemsById<T extends { id: number }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

function getExistingItemIds<T extends { id: number }>(
  names: string[],
  itemMap: ReadonlyMap<string, T>,
): number[] {
  return names.flatMap((name) => {
    const item = itemMap.get(name);
    return item ? [item.id] : [];
  });
}

function getEffectiveCraftModes(
  _materials: { item: { id: number; name: string } }[],
  subcraftMap: SubcraftMap,
  _priceMap: PriceMap,
  _overrideMap: OverrideMap,
  manualCraftModes: CraftModeMap,
): CraftModeMap {
  return getDefaultBuyCraftModes(subcraftMap, manualCraftModes);
}

function getDefaultBuyCraftModes(
  subcraftMap: SubcraftMap,
  manualCraftModes: CraftModeMap,
): CraftModeMap {
  return {
    ...Object.fromEntries(
      Object.keys(subcraftMap).map((itemId) => [
        Number(itemId),
        "buy" as const,
      ]),
    ),
    ...manualCraftModes,
  };
}

function pickPreferredRegradeConsumableCraft(
  itemId: number,
  craftData: ForItemOutput,
  overrideMap: OverrideMap,
  manualCraftModes: CraftModeMap,
): ForItemOutput["crafts"][number] {
  const itemName = craftData.item.name.toLowerCase();
  const preferredMaterial = itemName.includes("weapon regrade scroll")
    ? "sunpoint"
    : itemName.includes("armor regrade scroll")
      ? "moonpoint"
      : null;

  if (preferredMaterial) {
    const preferredCraft = craftData.crafts.find((craft) =>
      craft.materials.some((material) =>
        material.item.name.toLowerCase().includes(preferredMaterial),
      ),
    );
    if (preferredCraft) return preferredCraft;
  }

  return pickCheapestCraftForItem(
    craftData.crafts,
    itemId,
    craftData.subcraftsByItemId,
    buildPriceMap(craftData.prices),
    overrideMap,
    getDefaultBuyCraftModes(craftData.subcraftsByItemId, manualCraftModes),
  );
}

function getConsumableCraftUnitCost(
  itemId: number,
  craftData: ForItemOutput,
  overrideMap: OverrideMap,
  manualCraftModes: CraftModeMap,
): number {
  if (!craftData.crafts.length) return 0;
  const priceMap = buildPriceMap(craftData.prices);
  const craft = pickPreferredRegradeConsumableCraft(
    itemId,
    craftData,
    overrideMap,
    manualCraftModes,
  );
  const modes = getEffectiveCraftModes(
    craft.materials,
    craftData.subcraftsByItemId,
    priceMap,
    overrideMap,
    manualCraftModes,
  );
  return getCraftEntryUnitCost(
    craft,
    itemId,
    craftData.subcraftsByItemId,
    priceMap,
    overrideMap,
    modes,
  );
}

function getConsumableCraftUnitLabor(
  itemId: number,
  craftData: ForItemOutput,
  overrideMap: OverrideMap,
  proficiencyMap: ProficiencyMap,
  manualCraftModes: CraftModeMap,
): number {
  if (!craftData.crafts.length) return 0;
  const priceMap = buildPriceMap(craftData.prices);
  const craft = pickPreferredRegradeConsumableCraft(
    itemId,
    craftData,
    overrideMap,
    manualCraftModes,
  );
  const modes = getEffectiveCraftModes(
    craft.materials,
    craftData.subcraftsByItemId,
    priceMap,
    overrideMap,
    manualCraftModes,
  );
  return getSelectedCraftUnitLabor(
    craft,
    itemId,
    craftData.subcraftsByItemId,
    priceMap,
    overrideMap,
    proficiencyMap,
    modes,
  );
}

function sumRerollCost(rerolls: RerollCostSummary[]): number {
  return rerolls.reduce((sum, reroll) => sum + reroll.costGold, 0);
}

const INTERMEDIATE_REROLL_TIERS = ["epherium", "delphinad"] as const;
const INTERMEDIATE_REROLL_TIER_NAMES = {
  epherium: "Epherium",
  delphinad: "Delphinad",
} as const satisfies Record<
  (typeof INTERMEDIATE_REROLL_TIERS)[number],
  MagnificentUpgradeTier
>;

function formatTierName(tier: RerollCostSummary["tier"]): string {
  return tier.charAt(0).toUpperCase() + tier.slice(1);
}

function deepCraftLabor(
  itemId: number,
  subcraftMap: ForItemOutput["subcraftsByItemId"],
  priceMap: PriceMap,
  overrideMap: OverrideMap,
  proficiencyMap: ProficiencyMap,
  modes: CraftModeMap,
  visited = new Set<number>(),
): number {
  if (visited.has(itemId)) return 0;
  visited.add(itemId);

  const entries = subcraftMap[itemId];
  if (!entries?.length) return 0;

  const entry = pickCheapestCraftForItem(
    entries,
    itemId,
    subcraftMap,
    priceMap,
    overrideMap,
    modes,
  );
  const produced =
    entry.products.find((product) => product.item.id === itemId)?.amount ?? 1;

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

function getChosenMaterialUnitCost(
  item: { id: number; name: string },
  subcraftMap: ForItemOutput["subcraftsByItemId"],
  priceMap: PriceMap,
  overrideMap: OverrideMap,
  modes: CraftModeMap,
) {
  const isCraftable = !!subcraftMap[item.id]?.length;
  const mode = modes[item.id] ?? "buy";
  if (isCraftable && mode === "craft" && !isForcedAuctionHouseMaterial(item)) {
    return deepCraftCost(item.id, subcraftMap, priceMap, overrideMap, modes);
  }
  return getItemPrice(item.id, priceMap, overrideMap);
}

function getChosenMaterialLabor(
  item: { id: number; name: string },
  subcraftMap: ForItemOutput["subcraftsByItemId"],
  priceMap: PriceMap,
  overrideMap: OverrideMap,
  proficiencyMap: ProficiencyMap,
  modes: CraftModeMap,
) {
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

function getSelectedCraftUnitLabor(
  entry: ForItemOutput["crafts"][number],
  itemId: number,
  subcraftMap: ForItemOutput["subcraftsByItemId"],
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

function resolveUpgradeStage(input: {
  craftData: ForItemOutput | null;
  targetItemId: number;
  targetItemName: string;
  consumedItemId?: number;
  consumedItemIds?: number[];
  manualCraftModes: CraftModeMap;
  overrideMap: OverrideMap;
  proficiencyMap: ProficiencyMap;
}): UpgradeStageSummary | null {
  const {
    craftData,
    consumedItemId,
    consumedItemIds,
    manualCraftModes,
    overrideMap,
    proficiencyMap,
    targetItemId,
    targetItemName,
  } = input;
  if (!craftData?.crafts.length) return null;
  const consumedIds = new Set(
    consumedItemIds ?? (consumedItemId == null ? [] : [consumedItemId]),
  );
  if (consumedIds.size === 0) return null;

  const candidateCrafts = craftData.crafts.filter((entry) =>
    entry.materials.some(({ item }) => consumedIds.has(item.id)),
  );
  if (!candidateCrafts.length) return null;

  const priceMap = buildPriceMap(craftData.prices);
  const defaultBuyModes = getDefaultBuyCraftModes(
    craftData.subcraftsByItemId,
    manualCraftModes,
  );
  const selectedCraft = pickCheapestCraftForItem(
    candidateCrafts,
    targetItemId,
    craftData.subcraftsByItemId,
    priceMap,
    overrideMap,
    defaultBuyModes,
  );
  const consumedMaterial = selectedCraft.materials.find(({ item }) =>
    consumedIds.has(item.id),
  );
  if (!consumedMaterial) return null;
  const filteredMaterials = selectedCraft.materials.filter(
    ({ item }) => !consumedIds.has(item.id),
  );
  const modes = getEffectiveCraftModes(
    filteredMaterials,
    craftData.subcraftsByItemId,
    priceMap,
    overrideMap,
    manualCraftModes,
  );
  const costGold = filteredMaterials.reduce((sum, { item, amount }) => {
    const unitCost = getChosenMaterialUnitCost(
      item,
      craftData.subcraftsByItemId,
      priceMap,
      overrideMap,
      modes,
    );
    if (unitCost <= 0) return Number.NaN;
    return sum + unitCost * amount;
  }, 0);
  if (!Number.isFinite(costGold)) return null;

  const labor =
    getDiscountedLabor(
      selectedCraft.craft.labor,
      selectedCraft.craft.proficiency,
      proficiencyMap,
    ) +
    filteredMaterials.reduce(
      (sum, { item, amount }) =>
        sum +
        getChosenMaterialLabor(
          item,
          craftData.subcraftsByItemId,
          priceMap,
          overrideMap,
          proficiencyMap,
          modes,
        ) *
          amount,
      0,
    );

  return {
    itemId: targetItemId,
    itemName: targetItemName,
    consumedItemId: consumedMaterial.item.id,
    consumedItemName: consumedMaterial.item.name,
    consumedItemCategory: consumedMaterial.item.category,
    craft: selectedCraft,
    costGold,
    labor,
  };
}

function resolveIntermediateRerollCost(input: {
  tier: (typeof INTERMEDIATE_REROLL_TIERS)[number];
  itemName: string;
  itemCategory: string;
  sealItemsByName: ReadonlyMap<string, { id: number; name: string }>;
  sealCraftDataByItemId: ReadonlyMap<number, ForItemOutput>;
  glowingProcEnabled: boolean;
  manualCraftModes: CraftModeMap;
  overrideMap: OverrideMap;
  proficiencyMap: ProficiencyMap;
}): RerollCostSummary | null {
  const equip = detectPieceAndTier(input.itemName);
  if (!equip) return null;
  const sealName = resolveTieredManaSealName(input.tier, {
    name: input.itemName,
    category: input.itemCategory,
    equip,
  });
  if (!sealName) return null;
  const sealItem = input.sealItemsByName.get(sealName);
  if (!sealItem) return null;
  const sealSummary = resolveAyanadSealSummary({
    craftData: input.sealCraftDataByItemId.get(sealItem.id) ?? null,
    itemId: sealItem.id,
    manualCraftModes: input.manualCraftModes,
    overrideMap: input.overrideMap,
    proficiencyMap: input.proficiencyMap,
  });
  if (!sealSummary) return null;

  const procRate = input.glowingProcEnabled ? GLOWING_PROC_RATE : 0;
  const successRate = getEffectiveCraftSuccessRate(
    variantsByTier[input.tier],
    procRate,
  );
  const expectedFailedRerolls = getExpectedResealRetries(
    variantsByTier[input.tier],
    successRate,
  );

  return {
    tier: input.tier,
    itemId: sealItem.id,
    itemName: sealItem.name,
    sealName,
    craft: sealSummary.craft,
    costGold: sealSummary.costGold * expectedFailedRerolls,
    labor: (sealSummary.labor + MANA_SEAL_USE_LABOR) * expectedFailedRerolls,
    expectedFailedRerolls,
    successRate,
    resealSuccessRate: 1 / variantsByTier[input.tier],
  };
}

function resolveAyanadSealSummary(input: {
  craftData: ForItemOutput | null;
  itemId: number | null;
  manualCraftModes: CraftModeMap;
  overrideMap: OverrideMap;
  proficiencyMap: ProficiencyMap;
}) {
  const { craftData, itemId, manualCraftModes, overrideMap, proficiencyMap } =
    input;
  if (!craftData?.crafts.length || itemId == null) return null;
  const priceMap = buildPriceMap(craftData.prices);
  const defaultBuyModes = getDefaultBuyCraftModes(
    craftData.subcraftsByItemId,
    manualCraftModes,
  );
  const craft = pickCheapestCraftForItem(
    craftData.crafts,
    itemId,
    craftData.subcraftsByItemId,
    priceMap,
    overrideMap,
    defaultBuyModes,
  );
  const modes = getEffectiveCraftModes(
    craft.materials,
    craftData.subcraftsByItemId,
    priceMap,
    overrideMap,
    manualCraftModes,
  );
  const costGold = getCraftEntryUnitCost(
    craft,
    itemId,
    craftData.subcraftsByItemId,
    priceMap,
    overrideMap,
    modes,
  );
  if (!Number.isFinite(costGold) || costGold <= 0) return null;
  const labor = getSelectedCraftUnitLabor(
    craft,
    itemId,
    craftData.subcraftsByItemId,
    priceMap,
    overrideMap,
    proficiencyMap,
    modes,
  );
  return { craft, costGold, labor };
}

function formatGold(value: number): string {
  if (!Number.isFinite(value)) return "n/a";
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}g`;
}

function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return "n/a";
  return `${(value * 100).toLocaleString(undefined, {
    maximumFractionDigits: 2,
  })}%`;
}

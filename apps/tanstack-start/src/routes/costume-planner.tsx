import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { cn } from "@acme/ui";
import { Badge } from "@acme/ui/badge";
import { Button } from "@acme/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@acme/ui/card";
import { Checkbox } from "@acme/ui/checkbox";
import { LabeledField as Field } from "@acme/ui/field";
import { Input } from "@acme/ui/input";
import { Select } from "@acme/ui/select";
import { toast } from "@acme/ui/toast";

import type {
  CostBreakdown,
  CurrentStrategyComparison,
  GearKind,
  GearSubtype,
  Grade,
  MaterialPricingOptions,
  OptimalStrategyRoute,
  PlannerMaterialId,
  PlannerPrices,
  PlannerStat,
  StrategyCheckpoint,
  SynthiumTier,
} from "~/lib/costume-planner";
import type { CostumePlannerState } from "~/lib/costume-planner-state";
import type {
  ModesMap,
  PriceMap,
  SelectedCraftMap,
} from "~/lib/craft-optimizer";
import { InlineState } from "~/component/inline-state";
import { ItemIcon } from "~/component/item-icon";
import { PageHeading, PageShell } from "~/component/page-composition";
import {
  CraftModeToggle,
  RecipeCardShell,
  RecipeCollapseToggle,
  RecipeHeader,
  RecipeItemRow,
} from "~/component/recipe-breakdown";
import { authGateQueryOptions } from "~/lib/auth-gate";
import {
  compareCurrentStrategy,
  getAvailableStatIds,
  getFreeRollChances,
  getMaterialPrice,
  getPlannerStats,
  getStatLineCount,
  getStatRollOdds,
  getStatUnlockGrade,
  getSynthiumStoneCost,
  GRADES,
  MATERIAL_LABELS,
  MATERIAL_PRICE_LOOKUP_NAMES,
  planOptimalStrategy,
  PRICE_LOOKUP_ITEM_NAMES,
} from "~/lib/costume-planner";
import {
  normalizeCostumePlannerState,
  parseCostumePlannerSearch,
  serializeCostumePlannerSearch,
} from "~/lib/costume-planner-state";
import {
  computeManualCraftMetrics,
  getItemPrice,
  getSelectedEntry,
  MAX_CRAFT_DEPTH,
} from "~/lib/craft-optimizer";
import { buildMetaTags, buildPageTitle } from "~/lib/metadata";
import { useTRPC } from "~/lib/trpc";
import { useUserData } from "~/lib/useUserData";

const SERENDIPITY_ITEM_ID = 8001000;
const SERENDIPITY_CRAFT_ID = 9000059;
const COIN_ITEM_ID = 500;
const COIN_GOLD_VALUE = 1 / 10000;

export const Route = createFileRoute("/costume-planner")({
  validateSearch: (search) =>
    serializeCostumePlannerSearch(parseCostumePlannerSearch(search)),
  head: () => ({
    meta: buildMetaTags({
      title: buildPageTitle("Costume Planner"),
      description:
        "Plan ArcheAge Classic costume and undergarment upgrades, expected reroll cost, and restart decisions.",
    }),
  }),
  loader: async ({ context }) => {
    await context.queryClient.fetchQuery(
      context.trpc.auth.requireMember.queryOptions(
        undefined,
        authGateQueryOptions,
      ),
    );
    void context.queryClient.prefetchQuery(
      context.trpc.items.byExactNames.queryOptions(PRICE_LOOKUP_ITEM_NAMES),
    );
    void context.queryClient.prefetchQuery(
      context.trpc.profile.listCostumePlannerLoadouts.queryOptions(),
    );
  },
  component: CostumePlannerPage,
});

function CostumePlannerPage() {
  const trpc = useTRPC();
  const navigate = useNavigate({ from: "/costume-planner" });
  const queryClient = useQueryClient();
  const search = Route.useSearch();
  const { overrideMap, proficiencyMap } = useUserData();
  const { data: priceRows = [] } = useQuery(
    trpc.items.byExactNames.queryOptions(PRICE_LOOKUP_ITEM_NAMES),
  );
  const { data: savedLoadouts = [] } = useQuery(
    trpc.profile.listCostumePlannerLoadouts.queryOptions(),
  );
  const plannerState = useMemo(
    () => parseCostumePlannerSearch(search),
    [search],
  );
  const {
    currentEnabled,
    currentGrade,
    currentItemValue,
    currentProgress,
    currentStats,
    boundSynthiumForEpicPlus,
    craftedSerendipities,
    honorGoldPerThousand,
    kind,
    role,
    serendipityOverride,
    serendipityCraftModes,
    serendipitySelectedCrafts,
    targetGrade,
    targetProgress,
    targetStats,
  } = plannerState;
  const serendipityCraftQuery = useQuery({
    ...trpc.crafts.forItem.queryOptions(SERENDIPITY_ITEM_ID),
    enabled: craftedSerendipities,
  });
  const [selectedLoadoutId, setSelectedLoadoutId] = useState("");
  const [loadoutName, setLoadoutName] = useState("");
  const statOptions = useMemo(() => {
    const rollable = new Set(getAvailableStatIds(kind, "mythic", role));
    return getPlannerStats(kind).filter((stat) => rollable.has(stat.id));
  }, [kind, role]);
  const currentStatOptions = statOptions;
  const honorRate = parseOptionalNumber(honorGoldPerThousand) ?? 10;
  const serendipityCraftData = serendipityCraftQuery.data ?? null;
  const serendipityPriceMap = useMemo<PriceMap>(
    () => buildPriceMap(serendipityCraftData?.prices ?? []),
    [serendipityCraftData],
  );
  const serendipityCraftEntry = useMemo(
    () =>
      serendipityCraftData?.crafts.find(
        (entry) => entry.craft.id === SERENDIPITY_CRAFT_ID,
      ) ?? null,
    [serendipityCraftData],
  );
  const serendipityCraftCost = useMemo(() => {
    if (!craftedSerendipities || !serendipityCraftEntry) return null;

    return computeManualCraftMetrics(
      serendipityCraftEntry,
      SERENDIPITY_ITEM_ID,
      0,
      {
        subcraftMap: serendipityCraftData?.subcraftsByItemId ?? {},
        priceMap: serendipityPriceMap,
        overrideMap,
        proficiencyMap,
        maxDepth: MAX_CRAFT_DEPTH,
      },
      serendipityCraftModes,
      serendipitySelectedCrafts,
    ).costPerUnit;
  }, [
    craftedSerendipities,
    overrideMap,
    proficiencyMap,
    serendipityCraftData,
    serendipityCraftEntry,
    serendipityCraftModes,
    serendipityPriceMap,
    serendipitySelectedCrafts,
  ]);
  const prices = useMemo<PlannerPrices>(() => {
    const byName = new Map(priceRows.map((row) => [row.item.name, row]));
    const next: PlannerPrices = {};

    for (const [materialId, names] of Object.entries(
      MATERIAL_PRICE_LOOKUP_NAMES,
    ) as [PlannerMaterialId, string[]][]) {
      const row = names.map((name) => byName.get(name)).find(Boolean);
      if (!row) continue;

      const custom = overrideMap.get(row.item.id);
      const market = getMarketPrice(row.price);
      const resolved = custom ?? market;
      if (resolved != null) next[materialId] = resolved;
    }

    const customSerendipity = parseOptionalNumber(serendipityOverride);
    if (!craftedSerendipities && customSerendipity != null) {
      next.serendipityStone = customSerendipity;
    }

    return next;
  }, [craftedSerendipities, overrideMap, priceRows, serendipityOverride]);
  const materialPricing = useMemo<MaterialPricingOptions>(
    () => ({
      boundSynthiumForEpicPlus,
      serendipityStonePrice:
        craftedSerendipities && serendipityCraftCost != null
          ? serendipityCraftCost
          : undefined,
    }),
    [boundSynthiumForEpicPlus, craftedSerendipities, serendipityCraftCost],
  );
  const route = useMemo(
    () =>
      targetStats.length > 0
        ? planOptimalStrategy({
            kind,
            targetGrade,
            targetProgress,
            desiredStatIds: targetStats,
            prices,
            honorGoldPerThousand: honorRate,
            materialPricing,
            role,
          })
        : null,
    [
      honorRate,
      kind,
      materialPricing,
      prices,
      role,
      targetGrade,
      targetProgress,
      targetStats,
    ],
  );
  const comparison = useMemo(() => {
    if (!currentEnabled || targetStats.length === 0) return null;

    return compareCurrentStrategy({
      kind,
      targetGrade,
      targetProgress,
      desiredStatIds: targetStats,
      current: {
        grade: currentGrade,
        progress: currentProgress,
        statIds: currentStats,
        currentItemValue: parseOptionalNumber(currentItemValue) ?? undefined,
      },
      prices,
      honorGoldPerThousand: honorRate,
      materialPricing,
      role,
    });
  }, [
    currentEnabled,
    currentGrade,
    currentItemValue,
    currentProgress,
    currentStats,
    honorRate,
    kind,
    materialPricing,
    prices,
    role,
    targetGrade,
    targetProgress,
    targetStats,
  ]);
  const activeCost = comparison
    ? comparison.recommendation === "restart"
      ? comparison.restartCost
      : comparison.recommendation === "synth" && comparison.synthCost
        ? comparison.synthCost
        : comparison.continueCost
    : (route?.targetCost ?? null);
  const activeBaseItemCost = activeCost?.baseItemCost ?? 0;
  const activeSerendipityUnitCost = getMaterialPrice(
    "serendipityStone",
    prices,
    materialPricing,
  );
  const subtype = comparison?.subtype ?? route?.subtype ?? null;
  const conflict = subtype?.status === "conflict";
  const strategyCheckpoints =
    comparison?.strategyCheckpoints ?? route?.strategyCheckpoints ?? [];
  const nextCheckpoint = strategyCheckpoints[0] ?? null;
  const createLoadout = useMutation(
    trpc.profile.createCostumePlannerLoadout.mutationOptions({
      onSuccess: async (created) => {
        await queryClient.invalidateQueries(
          trpc.profile.listCostumePlannerLoadouts.pathFilter(),
        );
        setSelectedLoadoutId(created.id);
        setLoadoutName(created.name);
        toast.success("Loadout saved.");
      },
      onError: () => toast.error("Failed to save loadout."),
    }),
  );
  const updateLoadout = useMutation(
    trpc.profile.updateCostumePlannerLoadout.mutationOptions({
      onSuccess: async (updated) => {
        await queryClient.invalidateQueries(
          trpc.profile.listCostumePlannerLoadouts.pathFilter(),
        );
        setSelectedLoadoutId(updated.id);
        setLoadoutName(updated.name);
        toast.success("Loadout updated.");
      },
      onError: () => toast.error("Failed to update loadout."),
    }),
  );
  const selectedLoadout =
    savedLoadouts.find((loadout) => loadout.id === selectedLoadoutId) ?? null;

  function resetForKind(nextKind: GearKind) {
    updatePlannerState({ kind: nextKind, targetStats: [], currentStats: [] });
  }

  function updatePlannerState(patch: Partial<CostumePlannerState>) {
    void navigate({
      search: (prev) =>
        serializeCostumePlannerSearch({
          ...parseCostumePlannerSearch(prev),
          ...patch,
        }),
    });
  }

  function replacePlannerState(nextState: Partial<CostumePlannerState>) {
    void navigate({
      search: serializeCostumePlannerSearch(
        normalizeCostumePlannerState(nextState),
      ),
    });
  }

  function saveAsNewLoadout() {
    const name = loadoutName.trim();
    if (!name) {
      toast.error("Enter a loadout name.");
      return;
    }

    createLoadout.mutate({ name, state: plannerState });
  }

  function updateSelectedLoadout() {
    const trimmedName = loadoutName.trim();
    const name =
      trimmedName.length > 0
        ? trimmedName
        : (selectedLoadout?.name ?? "").trim();
    if (!selectedLoadoutId || !name) {
      toast.error("Select a saved loadout to update.");
      return;
    }

    updateLoadout.mutate({ id: selectedLoadoutId, name, state: plannerState });
  }

  function loadSelectedLoadout() {
    if (!selectedLoadout) {
      toast.error("Select a saved loadout to load.");
      return;
    }

    replacePlannerState(selectedLoadout.state);
    setLoadoutName(selectedLoadout.name);
    toast.success("Loadout loaded.");
  }

  function copyShareLink() {
    void navigator.clipboard.writeText(window.location.href).then(
      () => toast.success("Share link copied."),
      () => toast.error("Failed to copy share link."),
    );
  }

  return (
    <PageShell layout="wide">
      <PageHeading
        title="Costume and Undergarment Planner"
        subtitle="Pick Target stats, compare a current Item, and estimate whether rerolling or salvaging into a restart is cheaper. Roll chances, unlock grades and stat lines come from the client's synthesis tables for the item's role."
        badges={<Badge variant="outline">ArcheAge Classic</Badge>}
      />

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_430px]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Strategy setup</CardTitle>
              <CardDescription>
                Choose whether the route starts from a fresh item or from the
                item you already have.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <StrategyModeButton
                  active={!currentEnabled}
                  title="From scratch"
                  description="Optimize the full route including a fresh base item."
                  onClick={() => updatePlannerState({ currentEnabled: false })}
                />
                <StrategyModeButton
                  active={currentEnabled}
                  title="I have an item"
                  description="Compare continuing, synthesizing, or restarting."
                  onClick={() => updatePlannerState({ currentEnabled: true })}
                />
              </div>

              <div className="grid gap-4 md:grid-cols-5">
                <Field label="Kind">
                  <Select
                    value={kind}
                    onChange={(event) =>
                      resetForKind(event.target.value as GearKind)
                    }
                    className={selectClassName}
                  >
                    <option value="costume">Costume</option>
                    <option value="undergarment">Undergarments</option>
                  </Select>
                </Field>
                <Field label="Role">
                  <Select
                    value={role}
                    onChange={(event) =>
                      updatePlannerState({
                        role: event.target.value as GearSubtype,
                      })
                    }
                    className={selectClassName}
                  >
                    <option value="melee">Melee</option>
                    <option value="ranged">Ranged</option>
                    <option value="magic">Magic</option>
                    <option value="healing">Healing</option>
                  </Select>
                </Field>
                <Field label="Target grade">
                  <Select
                    value={targetGrade}
                    onChange={(event) =>
                      updatePlannerState({
                        targetGrade: event.target.value as Grade,
                      })
                    }
                    className={selectClassName}
                  >
                    {GRADES.map((grade) => (
                      <option key={grade} value={grade}>
                        {formatGrade(grade)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Target progress %">
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={targetProgress}
                    onChange={(event) =>
                      updatePlannerState({
                        targetProgress: clampNumber(event.target.value, 0, 100),
                      })
                    }
                  />
                </Field>
                <Field label="Honor gold / 1k">
                  <Input
                    type="number"
                    min={0}
                    value={honorGoldPerThousand}
                    onChange={(event) =>
                      updatePlannerState({
                        honorGoldPerThousand: event.target.value,
                      })
                    }
                  />
                </Field>
              </div>

              {currentEnabled ? (
                <div className="grid gap-4 md:grid-cols-4">
                  <Field label="Current grade">
                    <Select
                      value={currentGrade}
                      onChange={(event) =>
                        updatePlannerState({
                          currentGrade: event.target.value as Grade,
                        })
                      }
                      className={selectClassName}
                    >
                      {GRADES.map((grade) => (
                        <option key={grade} value={grade}>
                          {formatGrade(grade)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Current progress %">
                    <Input
                      type="number"
                      min={0}
                      max={100}
                      value={currentProgress}
                      onChange={(event) =>
                        updatePlannerState({
                          currentProgress: clampNumber(
                            event.target.value,
                            0,
                            100,
                          ),
                        })
                      }
                    />
                  </Field>
                  <Field label="Serendipity price">
                    <Input
                      type="number"
                      min={0}
                      placeholder="Market"
                      value={serendipityOverride}
                      onChange={(event) =>
                        updatePlannerState({
                          serendipityOverride: event.target.value,
                        })
                      }
                    />
                  </Field>
                  <Field label="Current item value">
                    <Input
                      type="number"
                      min={0}
                      placeholder="Optional"
                      value={currentItemValue}
                      onChange={(event) =>
                        updatePlannerState({
                          currentItemValue: event.target.value,
                        })
                      }
                    />
                  </Field>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Target stats</CardTitle>
              <CardDescription>
                Stats are grouped by the grade they unlock at on this role's
                item. The selected target grade controls how many lines can be
                planned.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <StatPicker
                grade={targetGrade}
                kind={kind}
                role={role}
                options={statOptions}
                selected={targetStats}
                onToggle={(statId) =>
                  updatePlannerState({
                    targetStats: toggleStat(
                      targetStats,
                      statId,
                      kind,
                      role,
                      targetGrade,
                    ),
                  })
                }
              />
            </CardContent>
          </Card>

          {currentEnabled ? (
            <Card>
              <CardHeader>
                <CardTitle>Current stats</CardTitle>
                <CardDescription>
                  These are used to compare continuing against synth/restart
                  options.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <StatPicker
                  grade={currentGrade}
                  kind={kind}
                  role={role}
                  options={currentStatOptions}
                  selected={currentStats}
                  onToggle={(statId) =>
                    updatePlannerState({
                      currentStats: toggleStat(
                        currentStats,
                        statId,
                        kind,
                        role,
                        currentGrade,
                      ),
                    })
                  }
                />
              </CardContent>
            </Card>
          ) : null}

          <StatRollOddsCard
            key={`${kind}-${role}`}
            kind={kind}
            role={role}
            defaultGrade={currentEnabled ? currentGrade : targetGrade}
            itemGrade={currentEnabled ? currentGrade : "basic"}
            itemStats={currentEnabled ? currentStats : []}
            targetStats={targetStats}
            statOptions={statOptions}
          />
        </div>

        <aside className="flex flex-col gap-4">
          <DecisionDashboard
            activeCost={activeCost}
            activeBaseItemCost={activeBaseItemCost}
            activeSerendipityUnitCost={activeSerendipityUnitCost}
            comparison={comparison}
            conflict={conflict}
            craftedSerendipities={craftedSerendipities}
            nextCheckpoint={nextCheckpoint}
            route={route}
          />

          <details className="group min-w-0 overflow-hidden rounded-lg border">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium">
              Advanced pricing and crafting
              <span className="text-muted-foreground group-open:rotate-180">
                v
              </span>
            </summary>
            <div className="min-w-0 overflow-hidden border-t p-4">
              <div className="grid min-w-0 gap-3">
                <PlannerOptionToggle
                  checked={craftedSerendipities}
                  label="Crafted Serendipities"
                  description="Use craft 9000059 for Serendipity Stone reroll cost."
                  onToggle={() =>
                    updatePlannerState({
                      craftedSerendipities: !craftedSerendipities,
                    })
                  }
                />
                <PlannerOptionToggle
                  checked={boundSynthiumForEpicPlus}
                  label="Activity Token synthium"
                  description="Also make synthium stones from Activity Tokens (bound Clear 5, Vivid 10, Lucid 20 tokens; bound Radiant upgraded from bound Lucid) when that is cheaper. Tokens count as free."
                  onToggle={() =>
                    updatePlannerState({
                      boundSynthiumForEpicPlus: !boundSynthiumForEpicPlus,
                    })
                  }
                />
                {craftedSerendipities ? (
                  <SerendipityRecipeSelector
                    entry={serendipityCraftEntry}
                    loading={serendipityCraftQuery.isLoading}
                    priceMap={serendipityPriceMap}
                    overrideMap={overrideMap}
                    proficiencyMap={proficiencyMap}
                    subcraftMap={serendipityCraftData?.subcraftsByItemId ?? {}}
                    modes={serendipityCraftModes}
                    selectedCrafts={serendipitySelectedCrafts}
                    unitCost={serendipityCraftCost}
                    setModes={(nextModes) =>
                      updatePlannerState({ serendipityCraftModes: nextModes })
                    }
                    setSelectedCrafts={(nextSelectedCrafts) =>
                      updatePlannerState({
                        serendipitySelectedCrafts: nextSelectedCrafts,
                      })
                    }
                  />
                ) : null}
              </div>
            </div>
          </details>

          <details className="group rounded-lg border">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium">
              Saved loadouts
              <span className="text-muted-foreground group-open:rotate-180">
                v
              </span>
            </summary>
            <div className="flex flex-col gap-3 border-t p-4">
              <Field label="Loadout">
                <Select
                  value={selectedLoadoutId}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    const nextLoadout =
                      savedLoadouts.find((loadout) => loadout.id === nextId) ??
                      null;
                    setSelectedLoadoutId(nextId);
                    setLoadoutName(nextLoadout?.name ?? "");
                  }}
                  className={selectClassName}
                >
                  <option value="">Select saved loadout</option>
                  {savedLoadouts.map((loadout) => (
                    <option key={loadout.id} value={loadout.id}>
                      {loadout.name} ({formatKind(loadout.kind)})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Name">
                <Input
                  value={loadoutName}
                  maxLength={120}
                  placeholder="e.g. Ranged mythic costume"
                  onChange={(event) => setLoadoutName(event.target.value)}
                />
              </Field>
              <div className="grid gap-2 sm:grid-cols-2">
                <Button
                  type="button"
                  onClick={saveAsNewLoadout}
                  loading={createLoadout.isPending}
                  loadingText="Saving..."
                >
                  Save as new
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!selectedLoadoutId}
                  onClick={updateSelectedLoadout}
                  loading={updateLoadout.isPending}
                  loadingText="Updating..."
                >
                  Update saved
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!selectedLoadoutId}
                  onClick={loadSelectedLoadout}
                >
                  Load
                </Button>
                <Button type="button" variant="outline" onClick={copyShareLink}>
                  Copy share link
                </Button>
              </div>
            </div>
          </details>
        </aside>
      </div>

      {route && !conflict ? (
        <section className="mt-6 grid gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Strategy checkpoints</CardTitle>
            </CardHeader>
            <CardContent>
              {strategyCheckpoints.length > 0 ? (
                <ul className="divide-y">
                  {strategyCheckpoints.map((checkpoint, index) => (
                    <li
                      key={`${checkpoint.grade}-${checkpoint.action}-${index}`}
                      className="py-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">
                          {formatGrade(checkpoint.grade)}
                        </p>
                        <Badge variant="secondary" className="capitalize">
                          {checkpoint.action}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground text-sm">
                        {checkpoint.label}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {formatGold(checkpoint.expectedCost)} expected
                        checkpoint cost
                        {checkpoint.restartCost != null
                          ? `; restart is ${formatGold(checkpoint.restartCost)}`
                          : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-sm">
                  No selected target stats require rerolling.
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Required materials</CardTitle>
            </CardHeader>
            <CardContent>
              {activeCost?.materials.length ? (
                <ul className="divide-y">
                  {activeCost.materials.map((material) => (
                    <li
                      key={material.id}
                      className="flex items-center justify-between gap-4 py-3"
                    >
                      <div>
                        <p className="font-medium">
                          {MATERIAL_LABELS[material.id]}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {formatNumber(material.amount)} needed
                          {formatStoneSource(
                            material.id,
                            prices,
                            materialPricing,
                          )}
                        </p>
                      </div>
                      <p className="text-sm font-medium">
                        {formatGold(
                          getMaterialPrice(
                            material.id,
                            prices,
                            materialPricing,
                          ) * material.amount,
                        )}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground text-sm">
                  No remaining synthesis materials for this target.
                </p>
              )}
            </CardContent>
          </Card>
        </section>
      ) : null}
    </PageShell>
  );
}

const selectClassName =
  "border-input bg-background h-9 w-full rounded-md border px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]";

interface PlannerRecipeItem {
  id: number;
  name: string;
  icon?: string | null;
}

interface PlannerRecipeEntry {
  craft: {
    id: number;
    name: string;
    labor: number;
    proficiency: string | null;
  };
  materials: { amount: number; item: PlannerRecipeItem }[];
  products: { amount: number; item: { id: number } }[];
}

type PlannerSubcraftMap = Record<number, PlannerRecipeEntry[]>;

function StrategyModeButton({
  active,
  description,
  onClick,
  title,
}: {
  active: boolean;
  description: string;
  onClick: () => void;
  title: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "hover:bg-muted/60 flex min-h-20 flex-col gap-1 rounded-md border px-4 py-3 text-left transition-colors",
        active && "border-primary bg-primary/10",
      )}
    >
      <span className="text-sm font-semibold">{title}</span>
      <span className="text-muted-foreground text-xs leading-5">
        {description}
      </span>
    </button>
  );
}

function DecisionDashboard({
  activeBaseItemCost,
  activeCost,
  activeSerendipityUnitCost,
  comparison,
  conflict,
  craftedSerendipities,
  nextCheckpoint,
  route,
}: {
  activeCost: CostBreakdown | null;
  activeBaseItemCost: number;
  activeSerendipityUnitCost: number;
  comparison: CurrentStrategyComparison | null;
  conflict: boolean;
  craftedSerendipities: boolean;
  nextCheckpoint: StrategyCheckpoint | null;
  route: OptimalStrategyRoute | null;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Strategy decision</CardTitle>
        <CardDescription>
          Uses current market prices, then profile overrides.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!conflict && (comparison ?? route)?.salvageLoop ? (
          <p className="text-muted-foreground rounded-md border px-3 py-2 text-sm">
            At these prices salvaging a finished item pays more than making it
            again (Activity Token stones count as free), so restarting would
            never stop. The plan below never restarts.
          </p>
        ) : null}
        {conflict ? (
          <p className="text-destructive text-sm">
            Selected stats require conflicting subtypes. Remove mixed typed
            stats to calculate a route.
          </p>
        ) : comparison ? (
          <>
            <Badge
              variant={
                comparison.recommendation === "continue"
                  ? "default"
                  : "secondary"
              }
              className="w-fit"
            >
              {formatRecommendation(comparison)}
            </Badge>
            <div className="grid gap-2">
              <CostOption
                active={comparison.recommendation === "continue"}
                label="Continue"
                value={comparison.continueCost.totalCost}
              />
              {comparison.synthCost && comparison.synthGrade ? (
                <CostOption
                  active={comparison.recommendation === "synth"}
                  label={`Synth to ${formatGrade(comparison.synthGrade)}`}
                  value={comparison.synthCost.totalCost}
                />
              ) : null}
              <CostOption
                active={comparison.recommendation === "restart"}
                label="Restart"
                value={comparison.restartCost.totalCost}
              />
            </div>
            <CostLine
              label="Salvage credit"
              value={comparison.restartCost.salvageCredit}
            />
            <CostLine label="Fresh base item" value={comparison.baseItemCost} />
          </>
        ) : route ? (
          <>
            <Badge className="w-fit">Build from scratch</Badge>
            <CostOption
              active
              label="Expected total"
              value={route.targetCost.totalCost}
            />
            <CostLine label="Fresh base item" value={route.baseItemCost} />
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            Select target stats to calculate a route.
          </p>
        )}

        {activeCost ? (
          <CostBreakdownCard
            activeBaseItemCost={activeBaseItemCost}
            activeCost={activeCost}
            activeSerendipityUnitCost={activeSerendipityUnitCost}
            craftedSerendipities={craftedSerendipities}
          />
        ) : null}

        {nextCheckpoint ? (
          <div className="bg-muted/50 rounded-md border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">Next action</span>
              <Badge variant="secondary" className="capitalize">
                {nextCheckpoint.action}
              </Badge>
            </div>
            <p className="text-muted-foreground mt-1 text-sm">
              {nextCheckpoint.label}
            </p>
            <p className="text-muted-foreground mt-1 text-xs">
              {formatGold(nextCheckpoint.expectedCost)} expected checkpoint cost
            </p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function CostOption({
  active,
  label,
  value,
}: {
  active: boolean;
  label: string;
  value: number;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-4 rounded-md border px-3 py-2 text-sm",
        active && "border-primary bg-primary/10",
      )}
    >
      <span className="font-medium">{label}</span>
      <span className="font-semibold tabular-nums">{formatGold(value)}</span>
    </div>
  );
}

function CostBreakdownCard({
  activeBaseItemCost,
  activeCost,
  activeSerendipityUnitCost,
  craftedSerendipities,
}: {
  activeCost: CostBreakdown;
  activeBaseItemCost: number;
  activeSerendipityUnitCost: number;
  craftedSerendipities: boolean;
}) {
  return (
    <div className="rounded-md border p-3">
      <p className="mb-3 text-sm font-medium">Selected path cost</p>
      <div className="flex flex-col gap-2">
        <CostLine label="Materials" value={activeCost.materialCost} />
        <CostLine label="Craft gold" value={activeCost.craftGold} />
        <CostLine label="Rerolls" value={activeCost.rerollCost} />
        <CostLine
          label={craftedSerendipities ? "Crafted Serendipity" : "Serendipity"}
          value={activeSerendipityUnitCost}
        />
        {activeBaseItemCost > 0 ? (
          <CostLine label="Fresh base items" value={activeBaseItemCost} />
        ) : null}
        {activeCost.salvageCredit > 0 ? (
          <CostLine label="Salvage credit" value={-activeCost.salvageCredit} />
        ) : null}
        <div className="text-muted-foreground pt-1 text-xs">
          {formatNumber(activeCost.expectedRerolls)} expected serendipity stones
          {activeCost.expectedRestarts
            ? `, ${formatNumber(activeCost.expectedRestarts)} expected restarts`
            : ""}
        </div>
      </div>
    </div>
  );
}

function PlannerOptionToggle({
  checked,
  description,
  label,
  onToggle,
}: {
  checked: boolean;
  description: string;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        "hover:bg-muted/60 flex min-h-16 items-start gap-3 rounded-md border px-3 py-2 text-left transition-colors",
        checked && "border-primary bg-primary/10",
      )}
    >
      <Checkbox checked={checked} tabIndex={-1} aria-hidden />
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-muted-foreground text-xs leading-5">
          {description}
        </span>
      </span>
    </button>
  );
}

function SerendipityRecipeSelector({
  entry,
  loading,
  modes,
  overrideMap,
  priceMap,
  proficiencyMap,
  selectedCrafts,
  setModes,
  setSelectedCrafts,
  subcraftMap,
  unitCost,
}: {
  entry: PlannerRecipeEntry | null;
  loading: boolean;
  priceMap: PriceMap;
  overrideMap: Map<number, number>;
  proficiencyMap: Map<string, number>;
  subcraftMap: PlannerSubcraftMap;
  modes: ModesMap;
  selectedCrafts: SelectedCraftMap;
  unitCost: number | null;
  setModes: (modes: ModesMap) => void;
  setSelectedCrafts: (selectedCrafts: SelectedCraftMap) => void;
}) {
  const [collapsedCraftIds, setCollapsedCraftIds] = useState<Set<number>>(
    () => new Set(),
  );

  function toggleCollapsed(craftId: number) {
    setCollapsedCraftIds((prev) => {
      const next = new Set(prev);
      if (next.has(craftId)) next.delete(craftId);
      else next.add(craftId);
      return next;
    });
  }

  if (loading) {
    return (
      <InlineState kind="loading">Loading Serendipity Recipe...</InlineState>
    );
  }

  if (!entry) {
    return (
      <div className="text-destructive rounded-md border p-3 text-sm">
        Serendipity Stone craft 9000059 is unavailable.
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3 overflow-hidden rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Serendipity craft cost</p>
          <p className="text-muted-foreground text-xs">
            Top-level craft is locked to craft 9000059.
          </p>
        </div>
        <Badge variant="secondary">
          {unitCost == null ? "No cost" : `${formatGold(unitCost)} each`}
        </Badge>
      </div>
      <SerendipityRecipeTree
        entry={entry}
        producedItemId={SERENDIPITY_ITEM_ID}
        priceMap={priceMap}
        overrideMap={overrideMap}
        proficiencyMap={proficiencyMap}
        subcraftMap={subcraftMap}
        modes={modes}
        selectedCrafts={selectedCrafts}
        setModes={setModes}
        setSelectedCrafts={setSelectedCrafts}
        collapsedCraftIds={collapsedCraftIds}
        toggleCollapsed={toggleCollapsed}
      />
    </div>
  );
}

function SerendipityRecipeTree({
  collapsedCraftIds,
  depth = 0,
  entry,
  modes,
  overrideMap,
  priceMap,
  producedItemId,
  proficiencyMap,
  selectedCrafts,
  setModes,
  setSelectedCrafts,
  subcraftMap,
  toggleCollapsed,
}: {
  entry: PlannerRecipeEntry;
  producedItemId: number;
  priceMap: PriceMap;
  overrideMap: Map<number, number>;
  proficiencyMap: Map<string, number>;
  subcraftMap: PlannerSubcraftMap;
  modes: ModesMap;
  selectedCrafts: SelectedCraftMap;
  setModes: (modes: ModesMap) => void;
  setSelectedCrafts: (selectedCrafts: SelectedCraftMap) => void;
  collapsedCraftIds: Set<number>;
  toggleCollapsed: (craftId: number) => void;
  depth?: number;
}) {
  const isCollapsed = collapsedCraftIds.has(entry.craft.id);
  const metrics = computeManualCraftMetrics(
    entry,
    producedItemId,
    0,
    {
      subcraftMap,
      priceMap,
      overrideMap,
      proficiencyMap,
      maxDepth: MAX_CRAFT_DEPTH,
    },
    modes,
    selectedCrafts,
    depth,
  );

  return (
    <RecipeCardShell depth={depth}>
      <RecipeHeader
        depth={depth}
        title={entry.craft.name}
        proficiency={entry.craft.proficiency}
        laborLabel={entry.craft.labor > 0 ? `${entry.craft.labor} labor` : null}
        materialsLabel={formatGold(metrics.materialsCost)}
        collapseToggle={
          <RecipeCollapseToggle
            collapsed={isCollapsed}
            onToggle={() => toggleCollapsed(entry.craft.id)}
          />
        }
      />
      {isCollapsed ? null : (
        <ul className="flex flex-col gap-1">
          {entry.materials.map(({ amount, item }) => {
            const subEntries =
              depth < MAX_CRAFT_DEPTH ? (subcraftMap[item.id] ?? []) : [];
            const isCraftable = subEntries.length > 0;
            const mode = modes[item.id] ?? "buy";
            const selectedSubEntry = isCraftable
              ? getSelectedEntry(item.id, subcraftMap, selectedCrafts)
              : null;
            const buyUnit = getItemPrice(item.id, priceMap, overrideMap);
            const craftUnit = selectedSubEntry
              ? computeManualCraftMetrics(
                  selectedSubEntry,
                  item.id,
                  0,
                  {
                    subcraftMap,
                    priceMap,
                    overrideMap,
                    proficiencyMap,
                    maxDepth: MAX_CRAFT_DEPTH,
                  },
                  modes,
                  selectedCrafts,
                  depth + 1,
                ).costPerUnit
              : 0;
            const unit =
              mode === "craft" && selectedSubEntry ? craftUnit : buyUnit;
            const lineTotal = unit * amount;

            return (
              <li key={item.id} className="flex flex-col gap-1">
                <RecipeItemRow
                  icon={<ItemIcon icon={item.icon ?? null} name={item.name} />}
                  name={item.name}
                  amount={amount}
                  controls={
                    isCraftable ? (
                      <div className="flex items-center gap-2">
                        {subEntries.length > 1 ? (
                          <Select
                            value={selectedSubEntry?.craft.id ?? ""}
                            onChange={(event) =>
                              setSelectedCrafts({
                                ...selectedCrafts,
                                [item.id]: Number(event.target.value),
                              })
                            }
                            className={cn(
                              selectClassName,
                              "h-8 min-w-0 sm:w-40",
                            )}
                          >
                            {subEntries.map((subEntry) => (
                              <option
                                key={subEntry.craft.id}
                                value={subEntry.craft.id}
                              >
                                {subEntry.craft.name}
                              </option>
                            ))}
                          </Select>
                        ) : null}
                        <CraftModeToggle
                          mode={mode}
                          onBuy={() => setModes({ ...modes, [item.id]: "buy" })}
                          onCraft={() =>
                            setModes({ ...modes, [item.id]: "craft" })
                          }
                        />
                      </div>
                    ) : null
                  }
                  value={
                    <span className="text-muted-foreground shrink-0 tabular-nums">
                      <span className="text-foreground/70">
                        {formatGold(unit)}
                      </span>
                      {amount > 1 ? (
                        <span className="text-foreground ml-1.5 font-medium">
                          = {formatGold(lineTotal)}
                        </span>
                      ) : null}
                    </span>
                  }
                />
                {mode === "craft" && selectedSubEntry ? (
                  <div className="border-muted-foreground/20 min-w-0 border-l-2 pl-3 sm:ml-3">
                    <SerendipityRecipeTree
                      entry={selectedSubEntry}
                      producedItemId={item.id}
                      priceMap={priceMap}
                      overrideMap={overrideMap}
                      proficiencyMap={proficiencyMap}
                      subcraftMap={subcraftMap}
                      modes={modes}
                      selectedCrafts={selectedCrafts}
                      setModes={setModes}
                      setSelectedCrafts={setSelectedCrafts}
                      collapsedCraftIds={collapsedCraftIds}
                      toggleCollapsed={toggleCollapsed}
                      depth={depth + 1}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </RecipeCardShell>
  );
}

function StatPicker({
  grade,
  kind,
  onToggle,
  options,
  role,
  selected,
}: {
  grade: Grade;
  kind: GearKind;
  role: GearSubtype;
  options: PlannerStat[];
  selected: string[];
  onToggle: (statId: string) => void;
}) {
  const max = getStatLineCount(kind, grade);
  const grouped = GRADES.map((unlockGrade) => ({
    grade: unlockGrade,
    stats: options.filter(
      (stat) => getStatUnlockGrade(kind, role, stat.id) === unlockGrade,
    ),
  })).filter((group) => group.stats.length > 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="text-muted-foreground text-xs">
        {selected.length} / {max} stats selected for {formatGrade(grade)}
      </div>
      {grouped.map((group) => (
        <div key={group.grade} className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <GradeBadge grade={group.grade} />
            <span className="text-muted-foreground text-xs">Unlock grade</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {group.stats.map((stat) => {
              const checked = selected.includes(stat.id);
              const unlocked = isStatUnlockedAtGrade(
                stat.id,
                kind,
                role,
                grade,
              );
              const disabled =
                !checked && (!unlocked || selected.length >= max);

              return (
                <button
                  key={stat.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onToggle(stat.id)}
                  className={cn(
                    "hover:bg-muted/60 flex min-h-12 items-center gap-3 rounded-md border px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                    checked && "border-primary bg-primary/10",
                  )}
                >
                  <Checkbox checked={checked} tabIndex={-1} aria-hidden />
                  <span className="min-w-0 flex-1">{stat.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function StatRollOddsCard({
  defaultGrade,
  itemGrade,
  itemStats,
  kind,
  role,
  statOptions,
  targetStats,
}: {
  kind: GearKind;
  role: GearSubtype;
  defaultGrade: Grade;
  // the current item's grade, or "basic" when planning from scratch
  itemGrade: Grade | "basic";
  itemStats: string[];
  targetStats: string[];
  statOptions: PlannerStat[];
}) {
  const [gradeOverride, setGradeOverride] = useState<Grade | null>(null);
  const [excludeItemStats, setExcludeItemStats] = useState(true);
  const grade = gradeOverride ?? defaultGrade;
  const excludedStatIds = excludeItemStats ? itemStats : [];
  const odds = getStatRollOdds({ kind, role, grade, excludedStatIds });
  const labelOf = new Map(statOptions.map((stat) => [stat.id, stat.label]));
  const missingTargets = new Set(
    targetStats.filter((statId) => !excludedStatIds.includes(statId)),
  );
  const anyTargetChance = odds
    .filter((entry) => missingTargets.has(entry.statId))
    .reduce((sum, entry) => sum + entry.chance, 0);
  const maxChance = odds[0]?.chance ?? 0;
  // free grade-up rolls from the current item (or a fresh one) up to the selected grade
  const freeFrom =
    excludeItemStats && itemStats.length > 0 ? itemGrade : "basic";
  const showFree =
    freeFrom === "basic" || GRADES.indexOf(grade) > GRADES.indexOf(freeFrom);
  const freeItemStats = freeFrom === "basic" ? [] : itemStats;
  const freeKey = freeItemStats.join();
  const freeChances = useMemo(
    () =>
      showFree
        ? getFreeRollChances({
            kind,
            role,
            grade,
            fromGrade: freeFrom,
            itemStatIds: freeKey ? freeKey.split(",") : [],
          })
        : null,
    [showFree, kind, role, grade, freeFrom, freeKey],
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Roll odds</CardTitle>
        <CardDescription>
          Chance of each stat on one roll (grade-up roll or Serendipity Stone)
          on a {formatGrade(grade)} {role} {formatKind(kind).toLowerCase()}. A
          roll never gives a stat that is already on the item.{" "}
          {showFree
            ? `"By ${formatGrade(grade)}" is the chance the stat is on ${
                freeFrom === "basic"
                  ? "a fresh item"
                  : `your item (from ${formatGrade(freeFrom)})`
              } by the time it reaches ${formatGrade(grade)}, from the free grade-up rolls alone, using each free replacement on another line.`
            : `Pick a grade above ${formatGrade(freeFrom)} to also see the chance of each stat from the free grade-up rolls on the way.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Grade">
            <Select
              value={grade}
              onChange={(event) =>
                setGradeOverride(event.target.value as Grade)
              }
              className={selectClassName}
            >
              {GRADES.map((option) => (
                <option key={option} value={option}>
                  {formatGrade(option)}
                </option>
              ))}
            </Select>
          </Field>
          {itemStats.length > 0 ? (
            <button
              type="button"
              onClick={() => setExcludeItemStats(!excludeItemStats)}
              className="flex items-center gap-3 self-end rounded-md border px-3 py-2 text-left text-sm"
            >
              <Checkbox checked={excludeItemStats} tabIndex={-1} aria-hidden />
              <span>Skip the current item's stats</span>
            </button>
          ) : null}
        </div>

        {missingTargets.size > 0 ? (
          <div className="text-sm">
            Any target stat not on the item:{" "}
            <span className="font-semibold">
              {formatPercent(anyTargetChance)}
            </span>{" "}
            per roll
          </div>
        ) : null}

        {odds.length === 0 ? (
          <div className="text-muted-foreground text-sm">
            No stats can roll at this grade.
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <div
              className={cn(
                "text-muted-foreground grid items-center gap-3 px-2 text-xs",
                freeChances
                  ? "grid-cols-[minmax(0,1fr)_4.5rem_4.5rem]"
                  : "grid-cols-[minmax(0,1fr)_4.5rem]",
              )}
            >
              <span>Stat</span>
              <span className="text-right">Per roll</span>
              {freeChances ? (
                <span className="text-right">By {formatGrade(grade)}</span>
              ) : null}
            </div>
            {odds.map((entry) => {
              const isTarget = missingTargets.has(entry.statId);
              return (
                <div
                  key={entry.statId}
                  className={cn(
                    "grid items-center gap-3 rounded-md px-2 py-1 text-sm",
                    freeChances
                      ? "grid-cols-[minmax(0,1fr)_4.5rem_4.5rem]"
                      : "grid-cols-[minmax(0,1fr)_4.5rem]",
                    isTarget && "bg-primary/10",
                  )}
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className={cn("truncate", isTarget && "font-medium")}>
                      {labelOf.get(entry.statId) ?? entry.statId}
                    </span>
                    <div className="bg-muted h-1.5 overflow-hidden rounded">
                      <div
                        className="bg-primary h-full"
                        style={{
                          width: `${maxChance > 0 ? (entry.chance / maxChance) * 100 : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                  <span className="text-right tabular-nums">
                    {formatPercent(entry.chance)}
                  </span>
                  {freeChances ? (
                    <span className="text-right tabular-nums">
                      {formatPercent(freeChances.get(entry.statId) ?? 0)}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function GradeBadge({ grade }: { grade: Grade }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-medium",
        "text-xs",
        getGradeBadgeClassName(grade),
      )}
    >
      {formatGrade(grade)}
    </span>
  );
}

function isStatUnlockedAtGrade(
  statId: string,
  kind: GearKind,
  role: GearSubtype,
  grade: Grade,
): boolean {
  const unlockGrade = getStatUnlockGrade(kind, role, statId);
  if (!unlockGrade) return false;
  return GRADES.indexOf(unlockGrade) <= GRADES.indexOf(grade);
}

function getGradeBadgeClassName(grade: Grade): string {
  switch (grade) {
    case "grand":
      return "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    case "rare":
      return "border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300";
    case "arcane":
      return "border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300";
    case "heroic":
      return "border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300";
    case "unique":
      return "border-rose-400/40 bg-rose-400/15 text-rose-700 dark:text-rose-300";
    case "celestial":
      return "border-pink-600/40 bg-pink-600/15 text-pink-700 dark:text-pink-300";
    case "divine":
      return "border-amber-700/40 bg-amber-700/15 text-amber-800 dark:text-amber-300";
    case "epic":
      return "border-slate-400/50 bg-slate-400/15 text-slate-700 dark:text-slate-200";
    case "legendary":
      return "border-yellow-500/50 bg-yellow-500/15 text-yellow-700 dark:text-yellow-300";
    case "mythic":
      return "border-red-700/50 bg-red-700/15 text-red-800 dark:text-red-300";
  }
}

function CostLine({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{formatGold(value)}</span>
    </div>
  );
}

function formatRecommendation(comparison: CurrentStrategyComparison): string {
  if (comparison.recommendation === "continue") return "Continue rerolling";
  if (comparison.recommendation === "synth" && comparison.synthGrade) {
    return `Synth to ${formatGrade(comparison.synthGrade)} and reassess`;
  }
  return "Salvage and restart";
}

function toggleStat(
  current: string[],
  statId: string,
  kind: GearKind,
  role: GearSubtype,
  grade: Grade,
): string[] {
  if (current.includes(statId)) {
    return current.filter((id) => id !== statId);
  }
  if (!isStatUnlockedAtGrade(statId, kind, role, grade)) return current;
  if (current.length >= getStatLineCount(kind, grade)) return current;
  return [...current, statId];
}

function getMarketPrice(
  price: {
    avg24h: string | null;
    avg7d: string | null;
    avg14d: string | null;
  } | null,
): number | null {
  return (
    parseOptionalNumber(price?.avg24h ?? "") ??
    parseOptionalNumber(price?.avg7d ?? "") ??
    parseOptionalNumber(price?.avg14d ?? "")
  );
}

function formatStoneSource(
  materialId: PlannerMaterialId,
  prices: PlannerPrices,
  materialPricing: MaterialPricingOptions,
): string {
  const tier = SYNTHIUM_TIER_BY_MATERIAL[materialId];
  if (!tier) return "";
  const { source } = getSynthiumStoneCost(tier, prices, materialPricing);
  if (source === "crafted") return ", crafted up from a lower tier";
  if (source === "activityTokens") return ", from Activity Tokens";
  return "";
}

const SYNTHIUM_TIER_BY_MATERIAL: Partial<
  Record<PlannerMaterialId, SynthiumTier>
> = {
  clearSynthiumStone: "clear",
  vividSynthiumStone: "vivid",
  lucidSynthiumStone: "lucid",
  radiantSynthiumStone: "radiant",
};

function buildPriceMap(
  prices: {
    itemId: number;
    avg24h: string | null;
    avg7d: string | null;
    avg14d: string | null;
  }[],
): PriceMap {
  const priceMap: PriceMap = new Map(
    prices.map((price) => [price.itemId, price]),
  );
  priceMap.set(COIN_ITEM_ID, {
    avg24h: String(COIN_GOLD_VALUE),
    avg7d: null,
    avg14d: null,
  });
  return priceMap;
}

function parseOptionalNumber(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function clampNumber(value: string, min: number, max: number): number {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return min;
  return Math.min(max, Math.max(min, parsed));
}

function formatGrade(grade: Grade): string {
  return capitalize(grade);
}

function formatKind(kind: GearKind): string {
  return kind === "costume" ? "Costume" : "Undergarment";
}

function capitalize(value: string): string {
  return value.slice(0, 1).toUpperCase() + value.slice(1);
}

function formatGold(value: number): string {
  return `${value.toLocaleString(undefined, {
    maximumFractionDigits: 2,
  })}g`;
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(value > 0 && value < 0.01 ? 2 : 1)}%`;
}

function formatNumber(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

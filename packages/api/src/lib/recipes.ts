import type {
  CraftLine,
  CraftSummary,
  GameCraft,
  ItemSummary,
} from "@acme/game-data";
import {
  getCraftIndex,
  getCrafts,
  getCraftsProducing,
  getItem,
  getItemIndex,
  normalizeName,
} from "@acme/game-data";

const UNSUPPORTED_RECIPE_INGREDIENTS = new Set(["elite trader ticket"]);
const UNSUPPORTED_CRAFT_NAME_PREFIXES = ["trash_"];

export type CraftRow = CraftSummary;
export type ItemRow = ItemSummary;
/** An Item at the root of a Recipe tree, which also carries its description. */
export type RootItemRow = ItemRow & { description?: string | null };

export interface CraftMaterialEntry {
  craftId: number;
  amount: number;
  item: ItemRow;
}

export interface CraftProductEntry {
  craftId: number;
  amount: number;
  rate: number | null;
  item: ItemRow;
}

export interface CraftWithMaterialsAndProducts {
  craft: CraftRow;
  materials: CraftMaterialEntry[];
  products: CraftProductEntry[];
}

export type SubcraftEntry = CraftWithMaterialsAndProducts;

export function hasUnsupportedCraftName(name: string): boolean {
  const normalized = normalizeName(name);
  return UNSUPPORTED_CRAFT_NAME_PREFIXES.some((prefix) =>
    normalized.startsWith(prefix),
  );
}

export function hasUnsupportedRecipeIngredient(
  materials: { item: { name: string } }[],
): boolean {
  return materials.some(({ item }) =>
    UNSUPPORTED_RECIPE_INGREDIENTS.has(normalizeName(item.name)),
  );
}

export function toCraftRow(craft: CraftSummary): CraftRow {
  return {
    id: craft.id,
    name: craft.name,
    labor: craft.labor,
    primaryProductId: craft.primaryProductId,
    proficiency: craft.proficiency,
  };
}

/** The index entry for an Item, or one built from the Recipe line. */
function lineItem(
  index: Map<number, ItemSummary>,
  line: CraftLine,
): ItemSummary {
  return (
    index.get(line.itemId) ?? {
      id: line.itemId,
      name: line.name,
      category: "",
      level: 0,
      icon: line.icon,
      overIcon: line.overIcon,
      implId: 0,
      grade: 0,
    }
  );
}

export async function toCraftEntries(
  crafts: GameCraft[],
): Promise<CraftWithMaterialsAndProducts[]> {
  const { byId } = await getItemIndex();
  return crafts.map((craft) => ({
    craft: toCraftRow(craft),
    materials: craft.materials.map((material) => ({
      craftId: craft.id,
      amount: material.amount,
      item: lineItem(byId, material),
    })),
    products: craft.products.map((product) => ({
      craftId: craft.id,
      amount: product.amount,
      rate: product.rate,
      item: lineItem(byId, product),
    })),
  }));
}

/** Supported Recipes whose primary Product is one of the given Items. */
export async function getSupportedCraftEntriesProducing(
  itemIds: Iterable<number>,
): Promise<CraftWithMaterialsAndProducts[]> {
  const crafts = (await getCraftsProducing(itemIds)).filter(
    (craft) => !hasUnsupportedCraftName(craft.name),
  );
  return (await toCraftEntries(crafts))
    .filter((entry) => !hasUnsupportedRecipeIngredient(entry.materials))
    .sort((a, b) => a.craft.id - b.craft.id);
}

/** Supported Recipes by id, in the order given. */
export async function getSupportedCraftEntries(
  craftIds: Iterable<number>,
): Promise<CraftWithMaterialsAndProducts[]> {
  const ids = [...new Set(craftIds)];
  const crafts = (await getCrafts(ids)).filter(
    (craft) => !hasUnsupportedCraftName(craft.name),
  );
  const entries = (await toCraftEntries(crafts)).filter(
    (entry) => !hasUnsupportedRecipeIngredient(entry.materials),
  );
  const order = new Map(ids.map((id, index) => [id, index]));
  return entries.sort(
    (a, b) => (order.get(a.craft.id) ?? 0) - (order.get(b.craft.id) ?? 0),
  );
}

export function groupByPrimaryProduct(
  entries: CraftWithMaterialsAndProducts[],
): Record<number, CraftWithMaterialsAndProducts[]> {
  const grouped: Record<number, CraftWithMaterialsAndProducts[]> = {};
  for (const entry of entries) {
    const productId = entry.craft.primaryProductId;
    if (productId == null) continue;
    (grouped[productId] ??= []).push(entry);
  }
  return grouped;
}

/**
 * Walks the Recipe tree below the given Materials, breadth first, and returns
 * every Recipe found for an intermediate Material plus all Material ids seen.
 */
export async function collectSubcrafts(
  rootMaterialItemIds: Iterable<number>,
  alreadyVisited: Iterable<number> = [],
) {
  const allMaterialItemIds = new Set<number>(rootMaterialItemIds);
  const subcraftsByItemId: Record<number, SubcraftEntry[]> = {};
  const visited = new Set<number>([...alreadyVisited, ...allMaterialItemIds]);
  let pendingIds = [...allMaterialItemIds];

  while (pendingIds.length > 0) {
    const entries = await getSupportedCraftEntriesProducing(pendingIds);
    if (!entries.length) break;

    for (const [productId, crafts] of Object.entries(
      groupByPrimaryProduct(entries),
    )) {
      (subcraftsByItemId[Number(productId)] ??= []).push(...crafts);
    }

    const newIds = entries
      .flatMap((entry) => entry.materials)
      .map((material) => material.item.id)
      .filter((id) => !visited.has(id));
    for (const id of newIds) {
      visited.add(id);
      allMaterialItemIds.add(id);
    }
    pendingIds = [...new Set(newIds)];
  }

  return { subcraftsByItemId, allMaterialItemIds };
}

/** Item ids that are the primary Product of at least one supported Recipe. */
export async function getCraftableItemIds(): Promise<Set<number>> {
  const { all } = await getCraftIndex();
  return new Set(
    all
      .filter((craft) => !hasUnsupportedCraftName(craft.name))
      .flatMap((craft) =>
        craft.primaryProductId == null ? [] : [craft.primaryProductId],
      ),
  );
}

/** The Item's index entry plus its description, or null if unknown. */
export async function getRootItem(itemId: number): Promise<RootItemRow | null> {
  const [index, detail] = await Promise.all([getItemIndex(), getItem(itemId)]);
  if (!detail) return null;
  const summary: ItemSummary = index.byId.get(itemId) ?? {
    id: detail.id,
    name: detail.name,
    category: detail.category,
    level: detail.level,
    icon: detail.icon,
    overIcon: detail.overIcon,
    implId: detail.implId,
    grade: detail.fixedGrade,
  };
  return { ...summary, description: detail.description };
}

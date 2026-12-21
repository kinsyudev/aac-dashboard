// Game Data (Items and Recipes) read straight from the aa-classic.com data
// API. Nothing is stored on our side: responses live in memory only as long
// as the API's Cache-Control allows. The only local amendments are craft
// proficiencies and a few custom recipes the API does not list.

import type { Proficiency } from "@acme/db/schema";

import { CUSTOM_CRAFTS } from "./custom-crafts";
import craftProficiencies from "./data/craft-proficiencies.json";
import {
  AA_CLASSIC_BASE_URL,
  JsonCache,
  mapWithConcurrency,
} from "./http-cache";

const DATA_URL = `${AA_CLASSIC_BASE_URL}/data`;
const MAX_CACHED_DETAILS = 10_000;
const FETCH_CONCURRENCY = 8;

// --- API shapes ---

interface ItemIndexEntry {
  id: number;
  name: string;
  category: string;
  level: number;
  icon: string | null;
  over_icon: string | null;
  impl_id: number;
  grade: number;
}

interface CraftRef {
  id: number;
  name: string;
}

interface ItemDetailResponse {
  id: number;
  name: string;
  description: string | null;
  category_name: string;
  level: number;
  price: number;
  refund: number;
  bind_id: number;
  sellable: boolean;
  auctionable: boolean;
  impl_id: number;
  fixed_grade: number;
  gradable: boolean;
  max_stack_size: number;
  level_requirement: number;
  level_limit: number;
  icon_filename: string | null;
  over_icon_filename: string | null;
  produced_by_crafts: CraftRef[] | null;
  used_in_crafts: CraftRef[] | null;
}

interface CraftIndexEntry {
  id: number;
  name: string;
  primary_product_id: number | null;
  labor: number;
}

interface CraftLineResponse {
  item_id: number;
  amount: number;
  name: string;
  icon: string | null;
  over_icon: string | null;
}

interface CraftDetailResponse {
  id: number;
  name: string;
  labor: number;
  cast_delay_ms: number;
  primary_product_id: number | null;
  products: (CraftLineResponse & { rate: number })[];
  materials: CraftLineResponse[];
}

// --- Our shapes ---

export interface ItemSummary {
  id: number;
  name: string;
  category: string;
  level: number;
  icon: string | null;
  overIcon: string | null;
  implId: number;
  grade: number;
}

export interface GameItem {
  id: number;
  name: string;
  description: string | null;
  category: string;
  level: number;
  price: number;
  refund: number;
  bindId: number;
  sellable: boolean;
  auctionable: boolean;
  implId: number;
  fixedGrade: number;
  gradable: boolean;
  maxStackSize: number;
  levelRequirement: number;
  levelLimit: number;
  icon: string | null;
  overIcon: string | null;
  producedByCraftIds: number[];
  usedInCraftIds: number[];
}

export interface CraftSummary {
  id: number;
  name: string;
  labor: number;
  primaryProductId: number | null;
  proficiency: Proficiency | null;
}

export interface CraftLine {
  itemId: number;
  amount: number;
  name: string;
  icon: string | null;
  overIcon: string | null;
}

export interface GameCraft extends CraftSummary {
  castDelayMs: number;
  materials: CraftLine[];
  products: (CraftLine & { rate: number })[];
}

export interface ItemIndex {
  /** Sorted by category, then name. */
  all: ItemSummary[];
  byId: Map<number, ItemSummary>;
  /** Keyed by lower-cased, trimmed name. Several Items can share a name. */
  byName: Map<string, ItemSummary[]>;
}

export interface CraftIndex {
  all: CraftSummary[];
  byId: Map<number, CraftSummary>;
  byPrimaryProductId: Map<number, CraftSummary[]>;
}

// --- Local amendments ---

const PROFICIENCY_BY_CRAFT_ID = new Map(
  Object.entries(craftProficiencies as Record<string, Proficiency>).map(
    ([craftId, proficiency]) => [Number(craftId), proficiency],
  ),
);

export function getCraftProficiency(craftId: number): Proficiency | null {
  return PROFICIENCY_BY_CRAFT_ID.get(craftId) ?? null;
}

export function normalizeName(name: string) {
  return name.trim().toLowerCase();
}

// --- Caches ---

const itemIndexCache = new JsonCache<"index", ItemIndexEntry[]>(
  () => `${DATA_URL}/items/_index.json`,
  1,
);
const craftIndexCache = new JsonCache<"index", CraftIndexEntry[]>(
  () => `${DATA_URL}/crafts/_index.json`,
  1,
);
const itemDetailCache = new JsonCache<number, ItemDetailResponse>(
  (id) => `${DATA_URL}/items/${id}.json`,
  MAX_CACHED_DETAILS,
);
const craftDetailCache = new JsonCache<number, CraftDetailResponse>(
  (id) => `${DATA_URL}/crafts/${id}.json`,
  MAX_CACHED_DETAILS,
);

// Derived lookups are rebuilt only when the cached response object changes.
const derivedItemIndex = new WeakMap<ItemIndexEntry[], ItemIndex>();
const derivedCraftIndex = new WeakMap<CraftIndexEntry[], CraftIndex>();

function toItemSummary(entry: ItemIndexEntry): ItemSummary {
  return {
    id: entry.id,
    name: entry.name,
    category: entry.category,
    level: entry.level,
    icon: entry.icon,
    overIcon: entry.over_icon,
    implId: entry.impl_id,
    grade: entry.grade,
  };
}

export function buildItemIndex(entries: ItemIndexEntry[]): ItemIndex {
  const all = entries
    .map(toItemSummary)
    .sort(
      (a, b) =>
        a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
    );
  const byId = new Map(all.map((item) => [item.id, item]));
  const byName = new Map<string, ItemSummary[]>();
  for (const item of all) {
    const key = normalizeName(item.name);
    const matches = byName.get(key);
    if (matches) matches.push(item);
    else byName.set(key, [item]);
  }
  return { all, byId, byName };
}

export function buildCraftIndex(entries: CraftIndexEntry[]): CraftIndex {
  const custom: CraftSummary[] = CUSTOM_CRAFTS.map((craft) => ({
    id: craft.id,
    name: craft.name,
    labor: craft.labor,
    primaryProductId: craft.products[0]?.itemId ?? null,
    proficiency: getCraftProficiency(craft.id),
  }));
  const all: CraftSummary[] = [
    ...entries.map((entry) => ({
      id: entry.id,
      name: entry.name,
      labor: entry.labor,
      primaryProductId: entry.primary_product_id,
      proficiency: getCraftProficiency(entry.id),
    })),
    ...custom,
  ];
  const byId = new Map(all.map((craft) => [craft.id, craft]));
  const byPrimaryProductId = new Map<number, CraftSummary[]>();
  for (const craft of all) {
    if (craft.primaryProductId == null) continue;
    const crafts = byPrimaryProductId.get(craft.primaryProductId);
    if (crafts) crafts.push(craft);
    else byPrimaryProductId.set(craft.primaryProductId, [craft]);
  }
  return { all, byId, byPrimaryProductId };
}

export async function getItemIndex(): Promise<ItemIndex> {
  const entries = (await itemIndexCache.get("index")) ?? [];
  let index = derivedItemIndex.get(entries);
  if (!index) {
    index = buildItemIndex(entries);
    derivedItemIndex.set(entries, index);
  }
  return index;
}

export async function getCraftIndex(): Promise<CraftIndex> {
  const entries = (await craftIndexCache.get("index")) ?? [];
  let index = derivedCraftIndex.get(entries);
  if (!index) {
    index = buildCraftIndex(entries);
    derivedCraftIndex.set(entries, index);
  }
  return index;
}

function toGameItem(detail: ItemDetailResponse): GameItem {
  return {
    id: detail.id,
    name: detail.name,
    description: detail.description,
    category: detail.category_name,
    level: detail.level,
    price: detail.price,
    refund: detail.refund,
    bindId: detail.bind_id,
    sellable: detail.sellable,
    auctionable: detail.auctionable,
    implId: detail.impl_id,
    fixedGrade: detail.fixed_grade,
    gradable: detail.gradable,
    maxStackSize: detail.max_stack_size,
    levelRequirement: detail.level_requirement,
    levelLimit: detail.level_limit,
    icon: detail.icon_filename,
    overIcon: detail.over_icon_filename,
    producedByCraftIds: (detail.produced_by_crafts ?? []).map((c) => c.id),
    usedInCraftIds: (detail.used_in_crafts ?? []).map((c) => c.id),
  };
}

function toCraftLine(line: CraftLineResponse): CraftLine {
  return {
    itemId: line.item_id,
    amount: line.amount,
    name: line.name,
    icon: line.icon,
    overIcon: line.over_icon,
  };
}

export function toGameCraft(detail: CraftDetailResponse): GameCraft {
  return {
    id: detail.id,
    name: detail.name,
    labor: detail.labor,
    castDelayMs: detail.cast_delay_ms,
    primaryProductId: detail.primary_product_id,
    proficiency: getCraftProficiency(detail.id),
    materials: detail.materials.map(toCraftLine),
    products: detail.products.map((product) => ({
      ...toCraftLine(product),
      rate: product.rate,
    })),
  };
}

export async function getItem(itemId: number): Promise<GameItem | null> {
  const detail = await itemDetailCache.get(itemId);
  if (!detail) return null;

  const item = toGameItem(detail);
  const customProducing = CUSTOM_CRAFTS.filter((craft) =>
    craft.products.some((product) => product.itemId === itemId),
  ).map((craft) => craft.id);
  const customUsing = CUSTOM_CRAFTS.filter((craft) =>
    craft.materials.some((material) => material.itemId === itemId),
  ).map((craft) => craft.id);
  item.producedByCraftIds.push(...customProducing);
  item.usedInCraftIds.push(...customUsing);
  return item;
}

export async function getCraft(craftId: number): Promise<GameCraft | null> {
  const custom = CUSTOM_CRAFTS.find((craft) => craft.id === craftId);
  if (custom) {
    return { ...custom, proficiency: getCraftProficiency(custom.id) };
  }
  const detail = await craftDetailCache.get(craftId);
  return detail ? toGameCraft(detail) : null;
}

async function getMany<T>(
  ids: Iterable<number>,
  load: (id: number) => Promise<T | null>,
): Promise<T[]> {
  const results = await mapWithConcurrency(
    [...new Set(ids)],
    FETCH_CONCURRENCY,
    load,
  );
  return results.filter((value): value is T => value != null);
}

/** Items in no particular order. Unknown ids are left out. */
export function getItems(itemIds: Iterable<number>) {
  return getMany(itemIds, getItem);
}

/** Recipes in no particular order. Unknown ids are left out. */
export function getCrafts(craftIds: Iterable<number>) {
  return getMany(craftIds, getCraft);
}

/** Recipes whose primary Product is one of the given Items. */
export async function getCraftsProducing(
  itemIds: Iterable<number>,
): Promise<GameCraft[]> {
  const index = await getCraftIndex();
  const craftIds = [...new Set(itemIds)].flatMap((itemId) =>
    (index.byPrimaryProductId.get(itemId) ?? []).map((craft) => craft.id),
  );
  return getCrafts(craftIds);
}

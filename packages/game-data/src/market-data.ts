// Market Data comes straight from the aa-classic.com auction history API.
// Nothing is stored on our side: responses are only held in memory for as
// long as the API's own Cache-Control header allows.

import {
  AA_CLASSIC_BASE_URL,
  JsonCache,
  mapWithConcurrency,
} from "./http-cache";

const COPPER_PER_GOLD = 10_000;
const MAX_CACHED_ITEMS = 5_000;
const FETCH_CONCURRENCY = 8;

export interface AuctionHistoryDay {
  day: string;
  volume: number;
  dailyAverageCopper: number | null;
  rollingAverageCopper: number | null;
}

export interface AuctionHistoryResponse {
  itemId: number;
  days: AuctionHistoryDay[];
}

/**
 * One day of Market Data for an Item, in Gold, as decimal strings.
 * avg24h is that day's average, avg7d the API's 7 day volume-weighted
 * rolling average, avg14d the volume-weighted average over the 14 days the
 * API returns (only set on the latest day).
 */
export interface MarketSnapshot {
  itemId: number;
  fetchedAt: string;
  avg24h: string | null;
  vol24h: string | null;
  avg7d: string | null;
  vol7d: string | null;
  avg14d: string | null;
  vol14d: string | null;
}

export type MarketPrice = Pick<
  MarketSnapshot,
  "itemId" | "avg24h" | "avg7d" | "avg14d"
>;

function copperToGold(copper: number | null | undefined): string | null {
  if (copper == null || !Number.isFinite(copper)) return null;
  return String(Math.round(copper) / COPPER_PER_GOLD);
}

function sumVolume(days: AuctionHistoryDay[]) {
  return days.reduce((sum, day) => sum + day.volume, 0);
}

function volumeWeightedAverageCopper(days: AuctionHistoryDay[]) {
  let volume = 0;
  let turnover = 0;
  for (const day of days) {
    if (day.dailyAverageCopper == null || day.volume <= 0) continue;
    volume += day.volume;
    turnover += day.volume * day.dailyAverageCopper;
  }
  return volume > 0 ? turnover / volume : null;
}

function toDayTimestamp(day: string) {
  const parsed = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? day : parsed.toISOString();
}

/** Daily snapshots, oldest first. */
export function toMarketHistory(
  response: AuctionHistoryResponse,
): MarketSnapshot[] {
  const days = [...response.days].sort((a, b) => a.day.localeCompare(b.day));

  return days.map((day, index) => {
    const isLatest = index === days.length - 1;
    const last7 = days.slice(Math.max(0, index - 6), index + 1);

    return {
      itemId: response.itemId,
      fetchedAt: toDayTimestamp(day.day),
      avg24h: copperToGold(day.dailyAverageCopper),
      vol24h: String(day.volume),
      avg7d: copperToGold(day.rollingAverageCopper),
      vol7d: last7.length === 7 ? String(sumVolume(last7)) : null,
      avg14d: isLatest ? copperToGold(volumeWeightedAverageCopper(days)) : null,
      vol14d: isLatest ? String(sumVolume(days)) : null,
    };
  });
}

export function latestMarketSnapshot(
  response: AuctionHistoryResponse,
): MarketSnapshot | null {
  return toMarketHistory(response).at(-1) ?? null;
}

const historyCache = new JsonCache<number, AuctionHistoryResponse>(
  (itemId) => `${AA_CLASSIC_BASE_URL}/api/game/auction/history/${itemId}`,
  MAX_CACHED_ITEMS,
);

export function fetchAuctionHistory(itemId: number) {
  return historyCache.get(itemId);
}

/**
 * Latest Market Data for each Item that has any. Items the API does not know,
 * or that fail to load, are left out, which callers treat as a Missing Price.
 */
export async function getLatestMarketData(
  itemIds: readonly number[],
): Promise<MarketSnapshot[]> {
  const uniqueIds = [...new Set(itemIds)];
  const snapshots = await mapWithConcurrency(
    uniqueIds,
    FETCH_CONCURRENCY,
    async (itemId) => {
      try {
        const history = await fetchAuctionHistory(itemId);
        return history ? latestMarketSnapshot(history) : null;
      } catch (error) {
        console.warn(
          `Market Data for item ${itemId} failed to load: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return null;
      }
    },
  );

  return snapshots.filter(
    (snapshot): snapshot is MarketSnapshot => snapshot != null,
  );
}

export async function getLatestPrices(
  itemIds: readonly number[],
): Promise<MarketPrice[]> {
  return (await getLatestMarketData(itemIds)).map(
    ({ itemId, avg24h, avg7d, avg14d }) => ({ itemId, avg24h, avg7d, avg14d }),
  );
}

export async function getMarketHistory(
  itemId: number,
): Promise<MarketSnapshot[]> {
  const history = await fetchAuctionHistory(itemId);
  return history ? toMarketHistory(history) : [];
}

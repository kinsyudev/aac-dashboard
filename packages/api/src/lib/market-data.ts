// Market Data comes straight from the aa-classic.com auction history API.
// Nothing is stored on our side: responses are only held in memory for as
// long as the API's own Cache-Control header allows.

const AUCTION_HISTORY_URL = "https://aa-classic.com/api/game/auction/history";
const COPPER_PER_GOLD = 10_000;
const FALLBACK_MAX_AGE_MS = 10 * 60 * 1000;
const MAX_CACHED_ITEMS = 5_000;
const FETCH_CONCURRENCY = 8;
const FETCH_TIMEOUT_MS = 10_000;
const FETCH_ATTEMPTS = 3;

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

export function parseMaxAgeMs(cacheControl: string | null) {
  if (cacheControl && /no-store|no-cache/i.test(cacheControl)) return 0;
  const match = cacheControl ? /max-age=(\d+)/i.exec(cacheControl) : null;
  return match ? Number(match[1]) * 1000 : FALLBACK_MAX_AGE_MS;
}

// --- Fetching with an in-memory HTTP cache ---

interface CacheEntry {
  value: AuctionHistoryResponse | null;
  expiresAt: number;
}

const cache = new Map<number, CacheEntry>();
const inFlight = new Map<number, Promise<AuctionHistoryResponse | null>>();

function readCache(itemId: number) {
  const entry = cache.get(itemId);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(itemId);
    return undefined;
  }
  // Re-insert so the Map's order doubles as least-recently-used.
  cache.delete(itemId);
  cache.set(itemId, entry);
  return entry;
}

function writeCache(itemId: number, entry: CacheEntry) {
  cache.set(itemId, entry);
  while (cache.size > MAX_CACHED_ITEMS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

async function requestAuctionHistory(
  itemId: number,
): Promise<AuctionHistoryResponse | null> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(`${AUCTION_HISTORY_URL}/${itemId}`, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (response.status === 404) {
        writeCache(itemId, {
          value: null,
          expiresAt: Date.now() + FALLBACK_MAX_AGE_MS,
        });
        return null;
      }

      if (response.status === 429 || response.status >= 500) {
        throw new Error(`HTTP ${response.status}`);
      }

      if (!response.ok) {
        throw Object.assign(new Error(`HTTP ${response.status}`), {
          retryable: false,
        });
      }

      const body = (await response.json()) as AuctionHistoryResponse;
      writeCache(itemId, {
        value: body,
        expiresAt:
          Date.now() + parseMaxAgeMs(response.headers.get("cache-control")),
      });
      return body;
    } catch (error) {
      lastError = error;
      if ((error as { retryable?: boolean }).retryable === false) break;
      if (attempt < FETCH_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
      }
    }
  }

  throw lastError;
}

export async function fetchAuctionHistory(
  itemId: number,
): Promise<AuctionHistoryResponse | null> {
  const cached = readCache(itemId);
  if (cached) return cached.value;

  const pending = inFlight.get(itemId);
  if (pending) return pending;

  const request = requestAuctionHistory(itemId).finally(() =>
    inFlight.delete(itemId),
  );
  inFlight.set(itemId, request);
  return request;
}

async function mapWithConcurrency<T, R>(
  values: readonly T[],
  limit: number,
  fn: (value: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let next = 0;

  async function worker() {
    while (next < values.length) {
      const index = next++;
      results[index] = await fn(values[index] as T);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, worker),
  );
  return results;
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

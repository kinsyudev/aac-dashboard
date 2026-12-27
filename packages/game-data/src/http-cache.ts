// A small in-memory HTTP cache for the aa-classic.com API. Nothing is written
// to disk or a database: a response is kept only as long as the API's own
// Cache-Control header allows, and the least recently used entries are dropped
// once a cache is full.

const FALLBACK_MAX_AGE_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;
const FETCH_ATTEMPTS = 3;

export const AA_CLASSIC_BASE_URL = "https://aa-classic.com";

export function parseMaxAgeMs(cacheControl: string | null) {
  if (cacheControl && /no-store|no-cache/i.test(cacheControl)) return 0;
  const match = cacheControl ? /max-age=(\d+)/i.exec(cacheControl) : null;
  return match ? Number(match[1]) * 1000 : FALLBACK_MAX_AGE_MS;
}

class NonRetryableError extends Error {}

interface CacheEntry<T> {
  value: T | null;
  expiresAt: number;
}

export class JsonCache<K, T> {
  private readonly entries = new Map<K, CacheEntry<T>>();
  private readonly inFlight = new Map<K, Promise<T | null>>();

  constructor(
    private readonly toUrl: (key: K) => string,
    private readonly maxEntries: number,
  ) {}

  private read(key: K) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    // Re-insert so the Map's order doubles as least-recently-used.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  private write(key: K, value: T | null, maxAgeMs: number) {
    if (maxAgeMs <= 0) return;
    this.entries.set(key, { value, expiresAt: Date.now() + maxAgeMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  private async request(key: K): Promise<T | null> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt++) {
      try {
        const response = await fetch(this.toUrl(key), {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });

        if (response.status === 404) {
          this.write(key, null, FALLBACK_MAX_AGE_MS);
          return null;
        }
        if (response.status === 429 || response.status >= 500) {
          throw new Error(`HTTP ${response.status}`);
        }
        if (!response.ok) {
          throw new NonRetryableError(`HTTP ${response.status}`);
        }

        const body = (await response.json()) as T;
        this.write(
          key,
          body,
          parseMaxAgeMs(response.headers.get("cache-control")),
        );
        return body;
      } catch (error) {
        lastError = error;
        if (error instanceof NonRetryableError) break;
        if (attempt < FETCH_ATTEMPTS) {
          await new Promise((resolve) =>
            setTimeout(resolve, 250 * 2 ** attempt),
          );
        }
      }
    }

    throw lastError;
  }

  /** The cached or freshly fetched body, or null when the API answers 404. */
  get(key: K): Promise<T | null> {
    const cached = this.read(key);
    if (cached) return Promise.resolve(cached.value);

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const request = this.request(key).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }
}

export async function mapWithConcurrency<T, R>(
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

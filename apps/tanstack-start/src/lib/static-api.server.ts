import { createHash } from "node:crypto";

import type { ItemSummary } from "@acme/game-data";
import { getItemIndex } from "@acme/game-data";

// Serves the aa-classic.com item index through our origin (their API sends no
// CORS headers). The index itself is cached in memory by @acme/game-data for
// as long as the upstream Cache-Control allows; here we only keep the
// serialized body for the current index so it is not re-stringified per hit.

type StaticPayloadName = "items-all";

interface CacheEntry {
  body: string;
  etag: string;
  size: number;
}

const serialized = new WeakMap<ItemSummary[], CacheEntry>();

async function loadPayload(_name: StaticPayloadName): Promise<CacheEntry> {
  const { all } = await getItemIndex();
  let entry = serialized.get(all);
  if (!entry) {
    const body = JSON.stringify(all);
    const size = Buffer.byteLength(body, "utf8");
    const hash = createHash("sha1").update(body).digest("base64url");
    entry = { body, etag: `W/"${size}-${hash}"`, size };
    serialized.set(all, entry);
  }
  return entry;
}

const CACHE_CONTROL = "private, max-age=300, stale-while-revalidate=86400";

export async function createStaticApiResponse(
  request: Request,
  name: StaticPayloadName,
) {
  try {
    const payload = await loadPayload(name);

    if (request.headers.get("if-none-match") === payload.etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: payload.etag,
          "Cache-Control": CACHE_CONTROL,
          Vary: "Cookie",
        },
      });
    }

    return new Response(payload.body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": payload.size.toString(),
        "Cache-Control": CACHE_CONTROL,
        ETag: payload.etag,
        Vary: "Cookie",
      },
    });
  } catch (error) {
    console.error(`Failed to load static API payload '${name}'`, error);
    return new Response(
      JSON.stringify({
        error: "Static API payload unavailable. aa-classic.com did not answer.",
      }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      },
    );
  }
}

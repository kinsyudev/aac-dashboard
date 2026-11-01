#!/usr/bin/env node
// Price a pasted "Item name <tab> quantity" list using the market price sheet
// that apps/sync/src/sync-prices.ts imports (7-day average by default).
//
// Usage:
//   node scripts/price-item-list.mjs items.txt
//   pbpaste | node scripts/price-item-list.mjs
//   node scripts/price-item-list.mjs items.txt --csv prices.csv   # offline sheet export
//   node scripts/price-item-list.mjs items.txt --window 30d        # 24h | 7d | 30d
//
// Names may be truncated or misspelled: each line is fuzzy-matched against the
// sheet's item names. Lines whose best match is weak or ambiguous are flagged
// with "?" and listed with their runner-up candidates at the end.
//
// Duplicate names are kept as separate lines (so the output mirrors the
// input), and a second table sums quantities per matched item.

import { readFile } from "node:fs/promises";

const SPREADSHEET_ID = "1VezKZkoRFzTnB0hLpTroTRFG40NH5vEpfMjWtWCCXIc";
const CSV_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/export?format=csv`;
const WINDOW_COLUMNS = { "24h": [2, 3], "7d": [4, 5], "30d": [6, 7] };
const CONFIDENT_SCORE = 0.85;
const AMBIGUITY_MARGIN = 0.04;

// ---------- args ----------
const args = process.argv.slice(2);
let csvPath = null;
let window = "7d";
let listPath = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--csv") csvPath = args[++i];
  else if (args[i] === "--window") window = args[++i];
  else listPath = args[i];
}
if (!WINDOW_COLUMNS[window]) {
  console.error(`--window must be one of ${Object.keys(WINDOW_COLUMNS).join(", ")}`);
  process.exit(1);
}

// ---------- CSV ----------
function parseCSVLine(line) {
  const fields = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else current += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      fields.push(current);
      current = "";
    } else current += ch;
  }
  fields.push(current);
  return fields;
}

function toNumber(value) {
  if (value == null) return null;
  const n = Number.parseFloat(String(value).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : null;
}

function parsePrices(csv) {
  const [priceCol, volCol] = WINDOW_COLUMNS[window];
  const rows = [];
  let updatedAt = null;
  for (const line of csv.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const f = parseCSVLine(line);
    const idx = f.findIndex((v) => v.trim().toLowerCase() === "last updated at:");
    if (idx >= 0 && !updatedAt) updatedAt = f[idx + 1]?.trim() ?? null;
    const id = f[0]?.trim();
    if (!id || Number.isNaN(Number(id))) continue;
    const name = f[1]?.trim() ?? "";
    if (!name) continue;
    rows.push({
      id: Number(id),
      name,
      norm: normalize(name),
      price: toNumber(f[priceCol]),
      volume: toNumber(f[volCol]) ?? 0,
    });
  }
  return { rows, updatedAt };
}

// ---------- fuzzy matching ----------
function normalize(s) {
  return s
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(
        prev[j] + 1,
        prev[j - 1] + 1,
        diag + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diag = tmp;
    }
  }
  return prev[b.length];
}

// Similarity of query against a candidate, tolerant of the query being a
// truncated prefix of the real name. Full-length matches beat prefix matches.
function score(query, cand) {
  const full = 1 - levenshtein(query, cand) / Math.max(query.length, cand.length);
  let prefix = 0;
  if (cand.length > query.length) {
    // compare against candidate prefixes around the query length (±2 for typos)
    for (let len = Math.max(1, query.length - 2); len <= Math.min(cand.length, query.length + 2); len++) {
      const p = cand.slice(0, len);
      prefix = Math.max(prefix, 1 - levenshtein(query, p) / Math.max(query.length, len));
    }
    // a truncation should end mid-word or on a word; penalise slightly vs. exact
    prefix -= 0.03;
  }
  return Math.max(full, prefix);
}

function match(query, rows) {
  const q = normalize(query);
  const scored = [];
  for (const r of rows) {
    if (Math.abs(r.norm.length - q.length) > 40) continue;
    scored.push({ row: r, s: score(q, r.norm) });
  }
  // best score first; ties go to priced, then most-traded rows
  scored.sort(
    (a, b) =>
      b.s - a.s ||
      (b.row.price != null) - (a.row.price != null) ||
      b.row.volume - a.row.volume,
  );
  const best = scored[0];
  if (!best) return { best: null, confident: false, alternatives: [] };
  const alternatives = best.row.norm === q ? [] : scored
    .slice(1)
    .filter((c) => c.row.norm !== best.row.norm && best.s - c.s <= AMBIGUITY_MARGIN)
    .slice(0, 3);
  // different names within the margin but same price don't matter much
  const ambiguous = alternatives.some((c) => c.row.price !== best.row.price);
  return {
    best,
    // an exact (normalised) name match is always trusted
    confident: best.row.norm === q || (best.s >= CONFIDENT_SCORE && !ambiguous),
    alternatives,
  };
}

// ---------- input list ----------
function parseList(text) {
  const lines = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(.*?)[\t ]+([\d,]+)$/.exec(line);
    if (!m) {
      console.error(`Skipping unparseable line: ${line}`);
      continue;
    }
    lines.push({ name: m[1].trim(), qty: Number(m[2].replace(/,/g, "")) });
  }
  return lines;
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

// ---------- output ----------
const fmt = (n) =>
  n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: 2 });

function table(headers, rows, rightAlign) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const pad = (v, i) =>
    rightAlign.includes(i) ? String(v).padStart(widths[i]) : String(v).padEnd(widths[i]);
  const out = [headers.map(pad).join("  "), widths.map((w) => "-".repeat(w)).join("  ")];
  for (const r of rows) out.push(r.map(pad).join("  "));
  return out.join("\n");
}

async function main() {
  const listText = listPath ? await readFile(listPath, "utf8") : await readStdin();
  const csv = csvPath
    ? await readFile(csvPath, "utf8")
    : await fetch(CSV_URL, { redirect: "follow" }).then((r) => {
        if (!r.ok) throw new Error(`Price sheet fetch failed: ${r.status}`);
        return r.text();
      });

  const { rows, updatedAt } = parsePrices(csv);
  if (rows.length === 0) throw new Error("No price rows parsed from the sheet");
  const list = parseList(listText);

  const results = list.map((l) => ({ ...l, ...match(l.name, rows) }));
  let grand = 0;
  const lineRows = results.map((r) => {
    const price = r.best?.row.price ?? null;
    const total = price == null ? null : price * r.qty;
    if (total != null) grand += total;
    return [
      r.confident ? " " : "?",
      r.name,
      r.best?.row.name ?? "(no match)",
      fmt(r.qty),
      fmt(price),
      fmt(total),
    ];
  });

  console.log(`Prices: ${window} average${updatedAt ? ` (sheet updated ${updatedAt})` : ""}\n`);
  console.log(
    table(["", "Input", "Matched item", "Qty", `Unit (${window})`, "Total"], lineRows, [3, 4, 5]),
  );
  console.log(`\nGrand total: ${fmt(grand)} gold`);

  // per-item summary (duplicates summed)
  const byItem = new Map();
  for (const r of results) {
    if (!r.best) continue;
    const key = r.best.row.id;
    const e = byItem.get(key) ?? { name: r.best.row.name, price: r.best.row.price, qty: 0 };
    e.qty += r.qty;
    byItem.set(key, e);
  }
  const dupes = [...byItem.values()].filter(
    (e) => results.filter((r) => r.best?.row.name === e.name).length > 1,
  );
  if (dupes.length) {
    console.log("\nItems listed more than once (summed):");
    console.log(
      table(
        ["Item", "Qty", "Unit", "Total"],
        dupes.map((e) => [e.name, fmt(e.qty), fmt(e.price), fmt(e.price == null ? null : e.price * e.qty)]),
        [1, 2, 3],
      ),
    );
  }

  const unsure = results.filter((r) => !r.confident || r.best?.row.price == null);
  if (unsure.length) {
    console.log("\nCheck these:");
    for (const r of unsure) {
      const why = !r.best
        ? "no match"
        : r.best.row.price == null
          ? `matched "${r.best.row.name}" but it has no ${window} price`
          : `matched "${r.best.row.name}" (score ${r.best.s.toFixed(2)})`;
      const alts = r.alternatives
        .map((a) => `${a.row.name} @ ${fmt(a.row.price)}`)
        .join("; ");
      console.log(`  - ${r.name}: ${why}${alts ? ` — also close: ${alts}` : ""}`);
    }
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});

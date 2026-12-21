import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { asc, isNotNull } from "@acme/db";
import { db } from "@acme/db/client";
import { crafts } from "@acme/db/schema";

// Writes every craft's proficiency to a JSON file, so it survives once the
// crafts table is dropped in favor of the aa-classic.com API (which does not
// expose proficiency).
const OUTPUT_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../packages/game-data/src/data/craft-proficiencies.json",
);

async function main() {
  const rows = await db
    .select({ id: crafts.id, proficiency: crafts.proficiency })
    .from(crafts)
    .where(isNotNull(crafts.proficiency))
    .orderBy(asc(crafts.id));

  const byCraftId = Object.fromEntries(
    rows.map((row) => [String(row.id), row.proficiency]),
  );

  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, `${JSON.stringify(byCraftId, null, 2)}\n`);
  console.log(`Wrote ${rows.length} craft proficiencies to ${OUTPUT_PATH}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => process.exit(0));

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { sql } from "@acme/db";
import { db } from "@acme/db/client";

// Writes every craft's proficiency to a JSON file, so it survives once the
// crafts table is dropped in favor of the aa-classic.com API (which does not
// expose proficiency). Raw SQL, because the crafts table is no longer in the
// Drizzle schema. Run it before `pnpm db:push` drops the table.
const OUTPUT_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../packages/game-data/src/data/craft-proficiencies.json",
);

async function main() {
  const result = await db.execute<{ id: number; proficiency: string }>(
    sql`select id, proficiency from crafts where proficiency is not null order by id`,
  );
  const rows = [...result];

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

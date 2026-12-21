import { db } from "@acme/db/client";
import { itemDiscoveries } from "@acme/db/schema";
import { getItemIndex } from "@acme/game-data";

import { sendItemDiscoveryAlerts } from "./item-alerts";

// New-item alerts compare the aa-classic.com item index with the item ids in
// item_discoveries. Run once with --seed to record every current item as
// already known (dated at the epoch, so it never triggers an alert); after
// that, each run records the ids that appeared since and sends the alerts.

const SEED_DISCOVERED_AT = new Date(0);
const INSERT_BATCH = 1_000;

async function insertDiscoveries(itemIds: number[], discoveredAt: Date) {
  for (let i = 0; i < itemIds.length; i += INSERT_BATCH) {
    await db
      .insert(itemDiscoveries)
      .values(
        itemIds
          .slice(i, i + INSERT_BATCH)
          .map((itemId) => ({ itemId, discoveredAt })),
      )
      .onConflictDoNothing();
  }
}

async function main() {
  const seed = process.argv.includes("--seed");
  const { all } = await getItemIndex();
  if (all.length === 0) {
    throw new Error("The aa-classic.com item index came back empty.");
  }

  const knownIds = new Set(
    (
      await db.select({ itemId: itemDiscoveries.itemId }).from(itemDiscoveries)
    ).map((row) => row.itemId),
  );
  const newItems = all.filter((item) => !knownIds.has(item.id));

  if (seed) {
    await insertDiscoveries(
      newItems.map((item) => item.id),
      SEED_DISCOVERED_AT,
    );
    console.log(`Seeded ${newItems.length} known items. No alerts sent.`);
    return;
  }

  if (knownIds.size < all.length / 2) {
    throw new Error(
      "item_discoveries looks unseeded. Run with --seed first so existing items are not announced as new.",
    );
  }

  const botToken = process.env.AAC_DISCORD_BOT_TOKEN;
  if (!botToken) {
    throw new Error("Set AAC_DISCORD_BOT_TOKEN env var to send item alerts");
  }

  for (const item of newItems) {
    console.log(`New item detected: ${item.id} ${item.name}`);
  }
  await insertDiscoveries(
    newItems.map((item) => item.id),
    new Date(),
  );
  await sendItemDiscoveryAlerts({ botToken, database: db });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => process.exit(0));

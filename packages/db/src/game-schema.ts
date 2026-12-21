import { relations, sql } from "drizzle-orm";
import { index, pgEnum, pgTable, primaryKey } from "drizzle-orm/pg-core";

import { user } from "./auth-schema";

export const proficiencyEnum = pgEnum("proficiency", [
  // Harvesting
  "Husbandry",
  "Farming",
  "Fishing",
  "Logging",
  "Gathering",
  "Mining",
  // Crafting
  "Alchemy",
  "Cooking",
  "Handicrafts",
  "Machining",
  "Metalwork",
  "Printing",
  "Masonry",
  "Tailoring",
  "Leatherwork",
  "Weaponry",
  "Carpentry",
  // Special
  "Construction",
  "Larceny",
  "Commerce",
  "Artistry",
  "Exploration",
]);

export type Proficiency = (typeof proficiencyEnum.enumValues)[number];

export const discordItemAlertDestinations = pgTable(
  "discord_item_alert_destinations",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    name: t.text().notNull(),
    channelId: t.text().notNull(),
    enabled: t.boolean().notNull().default(true),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: t
      .timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdateFn(() => sql`now()`),
  }),
  (table) => [
    index("idx_discord_item_alert_destinations_enabled").on(table.enabled),
  ],
);

export const itemDiscoveries = pgTable("item_discoveries", (t) => ({
  itemId: t.integer().primaryKey(),
  discoveredAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
}));

export const itemAlertDeliveries = pgTable(
  "item_alert_deliveries",
  (t) => ({
    itemId: t
      .integer()
      .notNull()
      .references(() => itemDiscoveries.itemId, { onDelete: "cascade" }),
    destinationId: t
      .uuid()
      .notNull()
      .references(() => discordItemAlertDestinations.id, {
        onDelete: "cascade",
      }),
    attemptCount: t.integer().notNull().default(0),
    lastAttemptAt: t.timestamp({ withTimezone: true }),
    lastError: t.text(),
    sentAt: t.timestamp({ withTimezone: true }),
    discordMessageId: t.text(),
  }),
  (table) => [
    primaryKey({ columns: [table.itemId, table.destinationId] }),
    index("idx_item_alert_deliveries_destination").on(table.destinationId),
    index("idx_item_alert_deliveries_sent_at").on(table.sentAt),
  ],
);

export const discordItemAlertDestinationsRelations = relations(
  discordItemAlertDestinations,
  ({ many }) => ({
    deliveries: many(itemAlertDeliveries),
  }),
);

export const itemDiscoveriesRelations = relations(
  itemDiscoveries,
  ({ many }) => ({
    deliveries: many(itemAlertDeliveries),
  }),
);

export const itemAlertDeliveriesRelations = relations(
  itemAlertDeliveries,
  ({ one }) => ({
    discovery: one(itemDiscoveries, {
      fields: [itemAlertDeliveries.itemId],
      references: [itemDiscoveries.itemId],
    }),
    destination: one(discordItemAlertDestinations, {
      fields: [itemAlertDeliveries.destinationId],
      references: [discordItemAlertDestinations.id],
    }),
  }),
);

export const userPriceOverrides = pgTable(
  "user_price_overrides",
  (t) => ({
    userId: t
      .text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    itemId: t.integer().notNull(),
    price: t.numeric({ precision: 15, scale: 2 }).notNull(),
    updatedAt: t.timestamp().notNull().defaultNow(),
  }),
  (table) => [
    primaryKey({ columns: [table.userId, table.itemId] }),
    index("idx_user_price_overrides_user").on(table.userId),
  ],
);

export const userPriceOverridesRelations = relations(
  userPriceOverrides,
  ({ one }) => ({
    user: one(user, {
      fields: [userPriceOverrides.userId],
      references: [user.id],
    }),
  }),
);

export const userProficiencies = pgTable(
  "user_proficiencies",
  (t) => ({
    userId: t
      .text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    proficiency: proficiencyEnum().notNull(),
    value: t.integer().notNull().default(0),
    updatedAt: t.timestamp().notNull().defaultNow(),
  }),
  (table) => [
    primaryKey({ columns: [table.userId, table.proficiency] }),
    index("idx_user_proficiencies_user").on(table.userId),
  ],
);

export const userProficienciesRelations = relations(
  userProficiencies,
  ({ one }) => ({
    user: one(user, {
      fields: [userProficiencies.userId],
      references: [user.id],
    }),
  }),
);

export const userCostumePlannerLoadouts = pgTable(
  "user_costume_planner_loadouts",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    userId: t
      .text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: t.text().notNull(),
    kind: t.text().notNull(),
    state: t.jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: t.timestamp().notNull().defaultNow(),
    updatedAt: t.timestamp().notNull().defaultNow(),
  }),
  (table) => [
    index("idx_user_costume_planner_loadouts_user").on(table.userId),
    index("idx_user_costume_planner_loadouts_user_kind").on(
      table.userId,
      table.kind,
    ),
  ],
);

export const userCostumePlannerLoadoutsRelations = relations(
  userCostumePlannerLoadouts,
  ({ one }) => ({
    user: one(user, {
      fields: [userCostumePlannerLoadouts.userId],
      references: [user.id],
    }),
  }),
);

import type { SapphireClient } from "@sapphire/framework";

import type { db as appDb } from "@acme/db/client";
import { and, asc, eq, lte, sql } from "@acme/db";
import {
  discordFarmNotifications,
  discordFarms,
  discordFarmTimers,
} from "@acme/db/schema";
import { getItemIndex } from "@acme/game-data";

import { logSchedulerEvent } from "./logging";
import { buildReminderMessage } from "./messages";

const MAX_DELIVERY_ATTEMPTS = 5;

export function shouldRetryNotification(input: { attemptCount: number }) {
  return input.attemptCount < MAX_DELIVERY_ATTEMPTS;
}

export async function pollDueFarmNotifications(input: {
  database: typeof appDb;
  client: SapphireClient;
  now?: Date;
}) {
  const startedAt = Date.now();
  const now = input.now ?? new Date();

  const dueRows = await input.database
    .select({
      notificationId: discordFarmNotifications.id,
      notificationKind: discordFarmNotifications.kind,
      notificationAttemptCount: discordFarmNotifications.attemptCount,
      timerId: discordFarmTimers.id,
      guildId: discordFarmTimers.guildId,
      ownerDiscordUserId: discordFarmTimers.ownerDiscordUserId,
      cropName: discordFarmTimers.cropName,
      cropItemId: discordFarmTimers.cropItemId,
      note: discordFarmTimers.note,
      reminderChannelId: discordFarmTimers.reminderChannelId,
      pingRoleId: discordFarmTimers.pingRoleId,
      readyAt: discordFarmTimers.readyAt,
      durationSeconds: discordFarmTimers.durationSeconds,
      farmSlug: discordFarms.slug,
    })
    .from(discordFarmNotifications)
    .innerJoin(
      discordFarmTimers,
      eq(discordFarmTimers.id, discordFarmNotifications.timerId),
    )
    .leftJoin(discordFarms, eq(discordFarms.id, discordFarmTimers.farmId))
    .where(
      and(
        eq(discordFarmNotifications.status, "pending"),
        eq(discordFarmTimers.status, "pending"),
        lte(discordFarmNotifications.notifyAt, now),
      ),
    )
    .orderBy(asc(discordFarmNotifications.notifyAt))
    .limit(25)
    .then(async (rows) => {
      if (rows.length === 0) return [];
      const itemIndex = await getItemIndex().catch(() => null);
      return rows.map(({ cropItemId, ...row }) => ({
        ...row,
        cropIcon: itemIndex?.byId.get(cropItemId)?.icon ?? null,
      }));
    });

  logSchedulerEvent(input.client.logger, {
    event: "scheduler_poll",
    dueCount: dueRows.length,
    durationMs: Date.now() - startedAt,
  });

  for (const row of dueRows) {
    if (
      !shouldRetryNotification({ attemptCount: row.notificationAttemptCount })
    ) {
      await markNotificationFailed(
        input.database,
        row.notificationId,
        now,
        "Max delivery attempts reached.",
      );
      logSchedulerEvent(input.client.logger, {
        event: "notification_give_up",
        timerId: row.timerId,
        notificationId: row.notificationId,
        notificationKind: row.notificationKind,
        guildId: row.guildId,
        channelId: row.reminderChannelId,
        attemptCount: row.notificationAttemptCount,
        error: "Max delivery attempts reached.",
      });
      continue;
    }

    try {
      const attemptStartedAt = Date.now();
      const channel = await input.client.channels.fetch(row.reminderChannelId);
      if (!channel?.isSendable()) {
        throw new Error(
          `Channel ${row.reminderChannelId} is not sendable or is unavailable.`,
        );
      }

      const lateBySeconds = Math.max(
        0,
        Math.floor((now.getTime() - row.readyAt.getTime()) / 1000),
      );

      const message = await channel.send(
        buildReminderMessage({
          timerId: row.timerId,
          kind: row.notificationKind,
          cropName: row.cropName,
          cropIcon: row.cropIcon,
          note: row.note,
          farmSlug: row.farmSlug,
          plantedByDiscordUserId: row.ownerDiscordUserId,
          pingRoleId: row.pingRoleId,
          readyAt: row.readyAt,
          durationSeconds: row.durationSeconds,
          lateBySeconds,
        }),
      );

      await input.database
        .update(discordFarmNotifications)
        .set({
          status: "delivered",
          deliveredAt: now,
          lastAttemptAt: now,
          discordMessageId: message.id,
          attemptCount: sql`${discordFarmNotifications.attemptCount} + 1`,
          lastError: null,
        })
        .where(eq(discordFarmNotifications.id, row.notificationId));

      if (row.notificationKind === "ready") {
        await input.database
          .update(discordFarmTimers)
          .set({
            status: "delivered",
            deliveredAt: now,
            deliveryAttemptCount: sql`${discordFarmTimers.deliveryAttemptCount} + 1`,
            lastDeliveryAttemptAt: now,
            lastDeliveryError: null,
          })
          .where(eq(discordFarmTimers.id, row.timerId));
      }

      logSchedulerEvent(input.client.logger, {
        event: "notification_delivered",
        timerId: row.timerId,
        notificationId: row.notificationId,
        notificationKind: row.notificationKind,
        guildId: row.guildId,
        channelId: row.reminderChannelId,
        attemptCount: row.notificationAttemptCount + 1,
        durationMs: Date.now() - attemptStartedAt,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await recordNotificationAttemptFailure(input.database, {
        notificationId: row.notificationId,
        timerId: row.timerId,
        attemptedAt: now,
        error: message,
        isReadyNotification: row.notificationKind === "ready",
        nextAttemptCount: row.notificationAttemptCount + 1,
      });

      logSchedulerEvent(input.client.logger, {
        event:
          row.notificationAttemptCount + 1 >= MAX_DELIVERY_ATTEMPTS
            ? "notification_give_up"
            : "notification_failed",
        timerId: row.timerId,
        notificationId: row.notificationId,
        notificationKind: row.notificationKind,
        guildId: row.guildId,
        channelId: row.reminderChannelId,
        attemptCount: row.notificationAttemptCount + 1,
        error,
      });
    }
  }
}

async function markNotificationFailed(
  database: typeof appDb,
  notificationId: string,
  failedAt: Date,
  error: string,
) {
  await database
    .update(discordFarmNotifications)
    .set({
      status: "failed",
      lastAttemptAt: failedAt,
      lastError: error,
    })
    .where(eq(discordFarmNotifications.id, notificationId));
}

async function recordNotificationAttemptFailure(
  database: typeof appDb,
  input: {
    notificationId: string;
    timerId: string;
    attemptedAt: Date;
    error: string;
    isReadyNotification: boolean;
    nextAttemptCount: number;
  },
) {
  const exhausted = input.nextAttemptCount >= MAX_DELIVERY_ATTEMPTS;

  await database
    .update(discordFarmNotifications)
    .set({
      status: exhausted ? "failed" : "pending",
      attemptCount: sql`${discordFarmNotifications.attemptCount} + 1`,
      lastAttemptAt: input.attemptedAt,
      lastError: input.error,
    })
    .where(eq(discordFarmNotifications.id, input.notificationId));

  if (input.isReadyNotification) {
    await database
      .update(discordFarmTimers)
      .set({
        status: exhausted ? "delivery_failed" : "pending",
        deliveryAttemptCount: sql`${discordFarmTimers.deliveryAttemptCount} + 1`,
        lastDeliveryAttemptAt: input.attemptedAt,
        lastDeliveryError: input.error,
      })
      .where(eq(discordFarmTimers.id, input.timerId));
  }
}

export function startFarmNotificationScheduler(input: {
  database: typeof appDb;
  client: SapphireClient;
  intervalMs?: number;
}) {
  const intervalMs = input.intervalMs ?? 60_000;
  let inFlight = false;

  const run = async () => {
    if (inFlight) return;
    inFlight = true;

    try {
      await pollDueFarmNotifications(input);
    } catch (error) {
      logSchedulerEvent(input.client.logger, {
        event: "scheduler_failed",
        error,
      });
    } finally {
      inFlight = false;
    }
  };

  logSchedulerEvent(input.client.logger, {
    event: "scheduler_started",
  });
  void run();
  return setInterval(() => {
    void run();
  }, intervalMs);
}

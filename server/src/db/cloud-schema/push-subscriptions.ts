import { index, integer, pgTable, serial, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

import { users } from '../schema/auth';

/** Devices that show notifications while BookOrbit is closed. */
export const pushSubscriptions = pgTable(
  'cloud_push_subscriptions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The address the browser's push service gave this device. */
    endpoint: varchar('endpoint', { length: 2048 }).notNull(),
    p256dh: varchar('p256dh', { length: 128 }).notNull(),
    auth: varchar('auth', { length: 64 }).notNull(),
    /** Renewed whenever the app opens on the device. */
    seenAt: timestamp('seen_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('cloud_push_subscriptions_endpoint_uidx').on(t.endpoint), index('cloud_push_subscriptions_user_id_idx').on(t.userId)],
);

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

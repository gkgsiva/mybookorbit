import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, timestamp, varchar } from 'drizzle-orm/pg-core';

import { users } from '../schema/auth';

/** The one shared invite link. A single row (id = 1); no row means the link is turned off. */
export const signupInviteLinks = pgTable(
  'signup_invite_links',
  {
    id: integer('id').primaryKey().default(1),
    token: varchar('token', { length: 64 }).notNull(),
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [check('signup_invite_links_single_row_chk', sql`${t.id} = 1`)],
);

/** Accounts created through the invite link that an admin has not approved yet. */
export const signupRequests = pgTable(
  'signup_requests',
  {
    userId: integer('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('signup_requests_created_at_idx').on(t.createdAt)],
);

export type SignupInviteLinkRow = typeof signupInviteLinks.$inferSelect;

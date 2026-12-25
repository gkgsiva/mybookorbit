import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import type * as schema from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;
export type RegisterTx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** What the invite link asks of AuthService.register: skip the open-registration check and start the account suspended. */
export interface RegisterOptions {
  invited?: boolean;
  pending?: boolean;
  afterCreate?: (tx: RegisterTx, userId: number) => Promise<void>;
}

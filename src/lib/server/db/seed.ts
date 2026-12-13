import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import { DEFAULT_STATUSES } from '../../statuses.ts';
import * as schema from './schema.ts';

export async function seedStatuses(database: LibSQLDatabase<typeof schema>): Promise<void> {
	await database
		.insert(schema.status)
		.values([...DEFAULT_STATUSES])
		.onConflictDoNothing();
}

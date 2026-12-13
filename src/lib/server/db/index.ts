import { drizzle } from 'drizzle-orm/libsql';
import { createClient } from '@libsql/client';
import * as schema from './schema.ts';
import { seedStatuses } from './seed.ts';
import { DATABASE_URL, DATABASE_AUTH_TOKEN } from '$app/env/private';

if (!DATABASE_URL) throw new Error('DATABASE_URL is not set');
const isLocalFile = DATABASE_URL.startsWith('file:');
if (!isLocalFile && !DATABASE_AUTH_TOKEN) {
	throw new Error('DATABASE_AUTH_TOKEN is not set for remote database URL');
}

const client = createClient(
	DATABASE_AUTH_TOKEN
		? { url: DATABASE_URL, authToken: DATABASE_AUTH_TOKEN }
		: { url: DATABASE_URL }
);

export const db = drizzle(client, { schema });

let seedPromise: Promise<void> | null = null;

export function ensureStatusesSeeded(): Promise<void> {
	if (!seedPromise) {
		seedPromise = seedStatuses(db).catch((err) => {
			seedPromise = null;
			throw err;
		});
	}
	return seedPromise;
}

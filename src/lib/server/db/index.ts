import { drizzle } from 'drizzle-orm/libsql';
import { createClient } from '@libsql/client';
import * as schema from './schema.ts';
import { seedStatuses } from './seed.ts';
import {
	DATABASE_URL,
	DATABASE_AUTH_TOKEN,
	TURSO_DATABASE_URL,
	TURSO_AUTH_TOKEN
} from '$app/env/private';

const databaseUrl = DATABASE_URL || TURSO_DATABASE_URL;
const databaseAuthToken = DATABASE_URL ? DATABASE_AUTH_TOKEN : TURSO_AUTH_TOKEN;

if (!databaseUrl) throw new Error('DATABASE_URL or TURSO_DATABASE_URL is not set');
const isLocalFile = databaseUrl.startsWith('file:');
if (!isLocalFile && !databaseAuthToken) {
	throw new Error('DATABASE_AUTH_TOKEN or TURSO_AUTH_TOKEN is not set for remote database URL');
}

const client = createClient(
	databaseAuthToken ? { url: databaseUrl, authToken: databaseAuthToken } : { url: databaseUrl }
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

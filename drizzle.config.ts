import { defineConfig } from 'drizzle-kit';

const url = process.env.DATABASE_URL || process.env.TURSO_DATABASE_URL;
const authToken = process.env.DATABASE_URL
	? process.env.DATABASE_AUTH_TOKEN
	: process.env.TURSO_AUTH_TOKEN;

if (!url) throw new Error('DATABASE_URL or TURSO_DATABASE_URL is not set');

export default defineConfig({
	schema: './src/lib/server/db/schema.ts',
	dialect: 'turso',
	dbCredentials: {
		authToken,
		url
	},
	verbose: true,
	strict: true
});

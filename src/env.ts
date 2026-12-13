import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	DATABASE_URL: {
		description: 'The database connection string (e.g. file:local.db or libsql://...turso.io).',
		schema: (value: string | undefined) => value || undefined
	},
	DATABASE_AUTH_TOKEN: {
		description: 'Auth token for remote Turso database (optional for local SQLite).',
		schema: (value: string | undefined) => value || undefined
	},
	TURSO_DATABASE_URL: {
		description: 'Turso database URL provisioned by Vercel Marketplace integration.',
		schema: (value: string | undefined) => value || undefined
	},
	TURSO_AUTH_TOKEN: {
		description: 'Turso auth token provisioned by Vercel Marketplace integration.',
		schema: (value: string | undefined) => value || undefined
	},
	ORIGIN: {
		description: 'The app origin (base URL), e.g. `http://localhost:5173`.',
		schema: (value: string | undefined) => value || undefined
	},
	VERCEL_PROJECT_PRODUCTION_URL: {
		description: 'Vercel system production domain without protocol.',
		schema: (value: string | undefined) => value || undefined
	},
	VERCEL_URL: {
		description: 'Vercel system deployment URL without protocol.',
		schema: (value: string | undefined) => value || undefined
	},
	BETTER_AUTH_SECRET: {
		description:
			'Secret used to sign tokens. For production use 32 characters generated with high entropy.'
	},
	GOOGLE_CLIENT_ID: {
		description: 'Google OAuth client ID.'
	},
	GOOGLE_CLIENT_SECRET: {
		description: 'Google OAuth client secret.'
	},
	TMDB_API_KEY: {
		description: 'TMDB API Read Access Token (v4 Bearer) or API key (v3).'
	},
	OMDB_API_KEY: {
		description: 'Optional OMDb API key for IMDb, Metacritic and Tomatometer ratings.',
		schema: (value: string | undefined) => value || undefined
	}
});

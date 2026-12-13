import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	DATABASE_URL: {
		description: 'The database connection string (e.g. file:local.db or libsql://...turso.io).'
	},
	DATABASE_AUTH_TOKEN: {
		description: 'Auth token for remote Turso database (optional for local SQLite).',
		schema: (value: string | undefined) => value || undefined
	},
	ORIGIN: {
		description: 'The app origin (base URL), e.g. `http://localhost:5173`.'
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

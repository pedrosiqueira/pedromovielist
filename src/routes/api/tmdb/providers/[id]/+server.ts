import { TMDB_API_KEY } from '$app/env/private';
import { json } from '@sveltejs/kit';
import { createTmdbClient } from '#lib/server/tmdb.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, params }) => {
	if (!locals.user) {
		return json({ error: 'Não autorizado' }, { status: 401 });
	}

	const tmdbId = Number.parseInt(params.id, 10);
	if (!Number.isInteger(tmdbId) || tmdbId <= 0 || String(tmdbId) !== params.id) {
		return json({ error: 'ID de filme inválido' }, { status: 400 });
	}

	try {
		const tmdb = createTmdbClient(TMDB_API_KEY);
		const providers = await tmdb.getWatchProviders(tmdbId, 'BR');
		return json(providers, {
			headers: {
				'cache-control': 'private, max-age=3600'
			}
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Erro ao consultar provedores no TMDB';
		return json({ error: message }, { status: 502 });
	}
};

import { TMDB_API_KEY } from '$app/env/private';
import { json } from '@sveltejs/kit';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '#lib/server/db/index.ts';
import { userMovie } from '#lib/server/db/schema.ts';
import { createTmdbClient } from '#lib/server/tmdb.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	if (!locals.user) {
		return json({ error: 'Não autorizado' }, { status: 401 });
	}

	const q = url.searchParams.get('q')?.trim() ?? '';
	if (!q) {
		return json({ results: [] });
	}

	try {
		const tmdb = createTmdbClient(TMDB_API_KEY);
		const results = await tmdb.searchMovies(q);
		const ids = results.map((r) => r.id);

		const existingStatusById = new Map<number, number>();
		if (ids.length > 0) {
			const existingRows = await db
				.select({
					movieId: userMovie.movieId,
					statusId: userMovie.statusId
				})
				.from(userMovie)
				.where(and(eq(userMovie.userId, locals.user.id), inArray(userMovie.movieId, ids)));

			for (const row of existingRows) {
				existingStatusById.set(row.movieId, row.statusId);
			}
		}

		return json({
			results: results.map((item) => ({
				...item,
				existingStatusId: existingStatusById.get(item.id) ?? null
			}))
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Erro ao consultar o TMDB';
		return json({ error: message }, { status: 502 });
	}
};

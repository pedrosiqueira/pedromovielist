import { OMDB_API_KEY, TMDB_API_KEY } from '$app/env/private';
import { json } from '@sveltejs/kit';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '#lib/server/db/index.ts';
import { movie, userMovie } from '#lib/server/db/schema.ts';
import { fetchOmdbRatings } from '#lib/server/omdb.ts';
import { createTmdbClient, type TmdbSearchResult } from '#lib/server/tmdb.ts';
import type { SearchMovieItem } from '#lib/types.ts';
import type { RequestHandler } from './$types';

const MAX_ENRICH_RESULTS = 10;
const ENRICH_CONCURRENCY = 5;
const SEARCH_OMDB_TIMEOUT_MS = 3_500;

async function mapWithConcurrency<T, R>(
	items: readonly T[],
	concurrency: number,
	worker: (item: T) => Promise<R>
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let nextIndex = 0;

	async function runWorker() {
		while (nextIndex < items.length) {
			const current = nextIndex++;
			results[current] = await worker(items[current]);
		}
	}

	const workerCount = Math.min(concurrency, items.length);
	await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
	return results;
}

function buildFallbackSearchItem(
	item: TmdbSearchResult,
	genreMap: Map<number, string>,
	existingStatusId: number | null
): SearchMovieItem {
	const genres = item.genreIds
		.map((id) => genreMap.get(id))
		.filter((name): name is string => Boolean(name));

	return {
		id: item.id,
		imdbId: null,
		title: item.title,
		originalTitle: item.originalTitle,
		year: item.year,
		overview: item.overview,
		posterPath: item.posterPath,
		runtime: null,
		genres: JSON.stringify(genres),
		ageRating: null,
		tmdbRating: item.tmdbRating,
		imdbRating: null,
		metascore: null,
		tomatometer: null,
		existingStatusId
	};
}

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
		const searchResults = await tmdb.searchMovies(q);
		if (searchResults.length === 0) {
			return json({ results: [] });
		}

		const ids = searchResults.map((r) => r.id);

		const [existingRows, cachedRows] = await Promise.all([
			db
				.select({
					movieId: userMovie.movieId,
					statusId: userMovie.statusId
				})
				.from(userMovie)
				.where(and(eq(userMovie.userId, locals.user.id), inArray(userMovie.movieId, ids))),
			db.select().from(movie).where(inArray(movie.id, ids))
		]);

		const existingStatusById = new Map<number, number>();
		for (const row of existingRows) {
			existingStatusById.set(row.movieId, row.statusId);
		}

		const cachedMovieById = new Map<number, typeof movie.$inferSelect>();
		for (const row of cachedRows) {
			cachedMovieById.set(row.id, row);
		}

		const itemsToEnrich = searchResults
			.slice(0, MAX_ENRICH_RESULTS)
			.filter((item) => !cachedMovieById.has(item.id));

		const enrichedEntries = await mapWithConcurrency(
			itemsToEnrich,
			ENRICH_CONCURRENCY,
			async (item): Promise<SearchMovieItem | null> => {
				try {
					const details = await tmdb.getMovieDetails(item.id);
					const omdb = await fetchOmdbRatings(details.imdbId, OMDB_API_KEY, SEARCH_OMDB_TIMEOUT_MS);

					return {
						id: details.id,
						imdbId: details.imdbId,
						title: details.title,
						originalTitle: details.originalTitle,
						year: details.year,
						overview: details.overview,
						posterPath: details.posterPath,
						runtime: details.runtime,
						genres: details.genres,
						ageRating: details.ageRating,
						tmdbRating: details.tmdbRating,
						imdbRating: omdb?.imdbRating ?? null,
						metascore: omdb?.metascore ?? null,
						tomatometer: omdb?.tomatometer ?? null,
						existingStatusId: existingStatusById.get(item.id) ?? null
					};
				} catch {
					return null;
				}
			}
		);

		const enrichedById = new Map<number, SearchMovieItem>();
		for (const entry of enrichedEntries) {
			if (entry) {
				enrichedById.set(entry.id, entry);
			}
		}

		const needsGenreMap = searchResults.some(
			(item) => !cachedMovieById.has(item.id) && !enrichedById.has(item.id)
		);
		const genreMap = needsGenreMap ? await tmdb.getGenreMap() : new Map<number, string>();

		const results: SearchMovieItem[] = searchResults.map((item) => {
			const existingStatusId = existingStatusById.get(item.id) ?? null;
			const cached = cachedMovieById.get(item.id);
			if (cached) {
				return {
					id: cached.id,
					imdbId: cached.imdbId,
					title: cached.title,
					originalTitle: cached.originalTitle,
					year: cached.year,
					overview: cached.overview,
					posterPath: cached.posterPath,
					runtime: cached.runtime,
					genres: cached.genres,
					ageRating: cached.ageRating,
					tmdbRating: cached.tmdbRating,
					imdbRating: cached.imdbRating,
					metascore: cached.metascore,
					tomatometer: cached.tomatometer,
					existingStatusId
				};
			}

			const enriched = enrichedById.get(item.id);
			if (enriched) {
				return enriched;
			}

			return buildFallbackSearchItem(item, genreMap, existingStatusId);
		});

		return json({ results });
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Erro ao consultar o TMDB';
		return json({ error: message }, { status: 502 });
	}
};

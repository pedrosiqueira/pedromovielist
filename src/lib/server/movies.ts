import { OMDB_API_KEY, TMDB_API_KEY } from '$app/env/private';
import { and, asc, count, desc, eq, sql, type SQL } from 'drizzle-orm';
import { db, ensureStatusesSeeded } from '#lib/server/db/index.ts';
import { movie, status, userMovie } from '#lib/server/db/schema.ts';
import {
	escapeLikePattern,
	isValidSortDir,
	isValidSortField,
	normalizeSearchText,
	type SortDir,
	type SortField
} from '#lib/movie-format.ts';
import { isValidStatusId, type StatusItem } from '#lib/statuses.ts';
import { createTmdbClient } from '#lib/server/tmdb.ts';
import { fetchOmdbRatings } from '#lib/server/omdb.ts';
import type { MovieListFilters, UserMovieItem } from '#lib/types.ts';

export type { MovieListFilters, UserMovieItem };

export const PAGE_SIZE = 24;
const MOVIE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface ListUserMoviesResult {
	movies: UserMovieItem[];
	statuses: StatusItem[];
	statusCounts: Record<number, number>;
	totalCount: number;
	filteredCount: number;
	page: number;
	totalPages: number;
	pageSize: number;
	filters: MovieListFilters;
}

export async function ensureMovieCached(
	tmdbId: number,
	options: { forceRefresh?: boolean } = {}
): Promise<typeof movie.$inferSelect> {
	const existing = await db.query.movie.findFirst({
		where: eq(movie.id, tmdbId)
	});

	if (existing && !options.forceRefresh) {
		const ageMs = Date.now() - existing.ratingsUpdatedAt.getTime();
		if (ageMs < MOVIE_CACHE_TTL_MS) {
			return existing;
		}
	}

	const tmdb = createTmdbClient(TMDB_API_KEY);
	const details = await tmdb.getMovieDetails(tmdbId);
	const omdb = await fetchOmdbRatings(details.imdbId, OMDB_API_KEY);

	const now = new Date();
	const record = {
		id: details.id,
		imdbId: details.imdbId,
		title: details.title,
		originalTitle: details.originalTitle,
		searchText: details.searchText,
		year: details.year,
		overview: details.overview,
		posterPath: details.posterPath,
		runtime: details.runtime,
		genres: details.genres,
		ageRating: details.ageRating,
		tmdbRating: details.tmdbRating,
		imdbRating: omdb ? omdb.imdbRating : (existing?.imdbRating ?? null),
		metascore: omdb ? omdb.metascore : (existing?.metascore ?? null),
		tomatometer: omdb ? omdb.tomatometer : (existing?.tomatometer ?? null),
		ratingsUpdatedAt: now
	};

	await db
		.insert(movie)
		.values(record)
		.onConflictDoUpdate({
			target: movie.id,
			set: {
				imdbId: record.imdbId,
				title: record.title,
				originalTitle: record.originalTitle,
				searchText: record.searchText,
				year: record.year,
				overview: record.overview,
				posterPath: record.posterPath,
				runtime: record.runtime,
				genres: record.genres,
				ageRating: record.ageRating,
				tmdbRating: record.tmdbRating,
				imdbRating: record.imdbRating,
				metascore: record.metascore,
				tomatometer: record.tomatometer,
				ratingsUpdatedAt: record.ratingsUpdatedAt
			}
		});

	return record;
}

function getSortColumn(sort: SortField) {
	switch (sort) {
		case 'status':
			return userMovie.statusId;
		case 'year':
			return movie.year;
		case 'title':
			return movie.searchText;
		case 'age_rating':
			return movie.ageRating;
		case 'tmdb_rating':
			return movie.tmdbRating;
		case 'imdb_rating':
			return movie.imdbRating;
		case 'metascore':
			return movie.metascore;
		case 'tomatometer':
			return movie.tomatometer;
		case 'runtime':
			return movie.runtime;
		case 'updated_at':
			return userMovie.updatedAt;
		case 'created_at':
		default:
			return userMovie.createdAt;
	}
}

export async function listUserMovies(
	userId: string,
	urlParams: URLSearchParams
): Promise<ListUserMoviesResult> {
	await ensureStatusesSeeded();

	const rawQ = urlParams.get('q')?.trim() ?? '';
	const rawStatus = urlParams.get('status');
	const parsedStatus = rawStatus ? Number.parseInt(rawStatus, 10) : NaN;
	const statusFilter =
		Number.isInteger(parsedStatus) && isValidStatusId(parsedStatus) ? parsedStatus : null;

	const rawSort = urlParams.get('sort');
	const sort: SortField = isValidSortField(rawSort) ? rawSort : 'status';

	const rawDir = urlParams.get('dir');
	const defaultDir: SortDir = sort === 'title' || sort === 'status' ? 'asc' : 'desc';
	const dir: SortDir = isValidSortDir(rawDir) ? rawDir : defaultDir;

	const rawPage = urlParams.get('page');
	const parsedPage = rawPage ? Number.parseInt(rawPage, 10) : 1;
	const requestedPage = Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

	const [statuses, groupedCounts] = await Promise.all([
		db.select().from(status).orderBy(asc(status.id)),
		db
			.select({
				statusId: userMovie.statusId,
				total: count()
			})
			.from(userMovie)
			.where(eq(userMovie.userId, userId))
			.groupBy(userMovie.statusId)
	]);

	const statusCounts: Record<number, number> = {};
	let totalCount = 0;
	for (const row of groupedCounts) {
		statusCounts[row.statusId] = row.total;
		totalCount += row.total;
	}

	const conditions: SQL[] = [eq(userMovie.userId, userId)];
	if (statusFilter !== null) {
		conditions.push(eq(userMovie.statusId, statusFilter));
	}

	const normalizedQ = normalizeSearchText(rawQ);
	if (normalizedQ) {
		const pattern = `%${escapeLikePattern(normalizedQ)}%`;
		conditions.push(sql`${movie.searchText} LIKE ${pattern} ESCAPE '\\'`);
	}

	const whereClause = and(...conditions);

	const [{ total: filteredCount }] = await db
		.select({ total: count() })
		.from(userMovie)
		.innerJoin(movie, eq(userMovie.movieId, movie.id))
		.where(whereClause);

	const totalPages = Math.max(1, Math.ceil(filteredCount / PAGE_SIZE));
	const page = Math.min(requestedPage, totalPages);
	const offset = (page - 1) * PAGE_SIZE;

	const sortColumn = getSortColumn(sort);
	const nullsLastExpr = sql`(${sortColumn} IS NULL) ASC`;
	const primaryOrder = dir === 'asc' ? asc(sortColumn) : desc(sortColumn);
	const orderColumns =
		sort === 'status'
			? [
					nullsLastExpr,
					primaryOrder,
					sql`(${movie.year} IS NULL) ASC`,
					asc(movie.year),
					desc(userMovie.createdAt),
					asc(movie.id)
				]
			: [nullsLastExpr, primaryOrder, desc(userMovie.createdAt), asc(movie.id)];

	const rows = await db
		.select({
			id: movie.id,
			imdbId: movie.imdbId,
			title: movie.title,
			originalTitle: movie.originalTitle,
			year: movie.year,
			overview: movie.overview,
			posterPath: movie.posterPath,
			runtime: movie.runtime,
			genres: movie.genres,
			ageRating: movie.ageRating,
			tmdbRating: movie.tmdbRating,
			imdbRating: movie.imdbRating,
			metascore: movie.metascore,
			tomatometer: movie.tomatometer,
			ratingsUpdatedAt: movie.ratingsUpdatedAt,
			statusId: userMovie.statusId,
			statusName: status.name,
			statusEmoji: status.emoji,
			createdAt: userMovie.createdAt,
			updatedAt: userMovie.updatedAt
		})
		.from(userMovie)
		.innerJoin(movie, eq(userMovie.movieId, movie.id))
		.innerJoin(status, eq(userMovie.statusId, status.id))
		.where(whereClause)
		.orderBy(...orderColumns)
		.limit(PAGE_SIZE)
		.offset(offset);

	const movies: UserMovieItem[] = rows.map((row) => ({
		...row,
		ratingsUpdatedAt: row.ratingsUpdatedAt.toISOString(),
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString()
	}));

	return {
		movies,
		statuses,
		statusCounts,
		totalCount,
		filteredCount,
		page,
		totalPages,
		pageSize: PAGE_SIZE,
		filters: {
			q: rawQ,
			status: statusFilter,
			sort,
			dir
		}
	};
}

import {
	buildSearchText,
	convertUsAgeRating,
	parseBrazilianAgeRating,
	parseSearchQuery
} from '../movie-format.ts';
import type { WatchProviderItem, WatchProvidersData } from '../types.ts';

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const MAX_RETRIES = 4;
const GENRE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

let genreCache: { map: Map<number, string>; fetchedAt: number } | null = null;

export interface TmdbSearchResult {
	id: number;
	title: string;
	originalTitle: string;
	year: number | null;
	overview: string | null;
	posterPath: string | null;
	tmdbRating: number | null;
	genreIds: number[];
}

export interface TmdbMovieDetails {
	id: number;
	imdbId: string | null;
	title: string;
	originalTitle: string;
	searchText: string;
	year: number | null;
	overview: string | null;
	posterPath: string | null;
	runtime: number | null;
	genres: string;
	ageRating: number | null;
	tmdbRating: number | null;
}

interface TmdbRawMovieItem {
	id: number;
	title?: string;
	original_title?: string;
	release_date?: string;
	overview?: string;
	poster_path?: string | null;
	vote_average?: number;
	vote_count?: number;
	genre_ids?: number[];
}

interface TmdbGenresResponse {
	genres?: Array<{ id: number; name: string }>;
}

interface TmdbSearchResponse {
	results?: TmdbRawMovieItem[];
}

interface TmdbReleaseDateEntry {
	certification?: string;
	type?: number;
}

interface TmdbReleaseCountry {
	iso_3166_1?: string;
	release_dates?: TmdbReleaseDateEntry[];
}

interface TmdbDetailsResponse extends TmdbRawMovieItem {
	imdb_id?: string | null;
	runtime?: number | null;
	genres?: Array<{ id: number; name: string }>;
	release_dates?: {
		results?: TmdbReleaseCountry[];
	};
}

interface TmdbRawProvider {
	provider_id: number;
	provider_name?: string;
	logo_path?: string | null;
	display_priority?: number;
}

interface TmdbWatchProviderRegion {
	link?: string;
	flatrate?: TmdbRawProvider[];
	free?: TmdbRawProvider[];
	ads?: TmdbRawProvider[];
	rent?: TmdbRawProvider[];
	buy?: TmdbRawProvider[];
}

interface TmdbWatchProvidersResponse {
	results?: Record<string, TmdbWatchProviderRegion>;
}

function mapProviders(items: TmdbRawProvider[] | undefined): WatchProviderItem[] {
	if (!items || items.length === 0) return [];
	const sorted = [...items].sort(
		(a, b) =>
			(a.display_priority ?? Number.MAX_SAFE_INTEGER) -
			(b.display_priority ?? Number.MAX_SAFE_INTEGER)
	);
	const seen = new Set<number>();
	const mapped: WatchProviderItem[] = [];
	for (const entry of sorted) {
		if (seen.has(entry.provider_id)) continue;
		seen.add(entry.provider_id);
		const name = entry.provider_name?.trim();
		if (!name) continue;
		mapped.push({
			id: entry.provider_id,
			name,
			logoPath: entry.logo_path ?? null
		});
	}
	return mapped;
}

function isV4Token(apiKey: string): boolean {
	return apiKey.includes('.') || apiKey.length > 40;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseYearFromReleaseDate(releaseDate: string | undefined): number | null {
	if (!releaseDate || releaseDate.length < 4) return null;
	const year = Number(releaseDate.slice(0, 4));
	return Number.isInteger(year) && year > 1800 ? year : null;
}

function roundTmdbRating(
	voteAverage: number | undefined,
	voteCount: number | undefined
): number | null {
	if (typeof voteAverage !== 'number' || !Number.isFinite(voteAverage)) return null;
	if (typeof voteCount === 'number' && voteCount <= 0) return null;
	if (voteAverage <= 0) return null;
	return Math.round(voteAverage * 10) / 10;
}

function extractAgeRating(releaseCountries: TmdbReleaseCountry[] | undefined): number | null {
	if (!releaseCountries || releaseCountries.length === 0) return null;

	const findCertification = (
		countryCode: string,
		parser: (cert: string | null | undefined) => number | null
	): number | null => {
		const country = releaseCountries.find((c) => c.iso_3166_1 === countryCode);
		if (!country?.release_dates) return null;

		// Prefer theatrical (type 3) or digital/physical releases with non-empty certification
		const sorted = [...country.release_dates].sort((a, b) => {
			const aScore = a.type === 3 ? 0 : 1;
			const bScore = b.type === 3 ? 0 : 1;
			return aScore - bScore;
		});

		for (const entry of sorted) {
			const parsed = parser(entry.certification);
			if (parsed !== null) return parsed;
		}
		return null;
	};

	const brRating = findCertification('BR', parseBrazilianAgeRating);
	if (brRating !== null) return brRating;

	return findCertification('US', convertUsAgeRating);
}

export function createTmdbClient(apiKey: string) {
	if (!apiKey) {
		throw new Error('TMDB_API_KEY is not set');
	}

	const useBearer = isV4Token(apiKey);

	async function request<T>(path: string, params: Record<string, string> = {}): Promise<T> {
		const url = new URL(`${TMDB_BASE_URL}${path}`);
		for (const [key, value] of Object.entries(params)) {
			url.searchParams.set(key, value);
		}
		if (!useBearer) {
			url.searchParams.set('api_key', apiKey);
		}

		const headers: Record<string, string> = {
			Accept: 'application/json'
		};
		if (useBearer) {
			headers.Authorization = `Bearer ${apiKey}`;
		}

		let lastError: Error | null = null;
		for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
			try {
				const response = await fetch(url, {
					headers,
					signal: AbortSignal.timeout(10_000)
				});

				if (response.status === 429) {
					const retryAfterHeader = response.headers.get('retry-after');
					const retrySeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
					const waitMs =
						Number.isFinite(retrySeconds) && retrySeconds > 0
							? retrySeconds * 1000
							: Math.min(1000 * 2 ** attempt, 10_000);
					if (attempt < MAX_RETRIES) {
						await sleep(waitMs);
						continue;
					}
				}

				if (response.status >= 500 && attempt < MAX_RETRIES) {
					await sleep(500 * 2 ** attempt);
					continue;
				}

				if (!response.ok) {
					const bodyText = await response.text().catch(() => '');
					throw new Error(`TMDB HTTP ${response.status}: ${bodyText.slice(0, 200)}`);
				}

				return (await response.json()) as T;
			} catch (err) {
				lastError = err instanceof Error ? err : new Error(String(err));
				if (attempt < MAX_RETRIES) {
					await sleep(500 * 2 ** attempt);
					continue;
				}
			}
		}

		throw lastError ?? new Error('TMDB request failed');
	}

	async function runSearch(query: string, year?: number): Promise<TmdbSearchResult[]> {
		const params: Record<string, string> = {
			query,
			language: 'pt-BR',
			include_adult: 'false'
		};
		if (year !== undefined) {
			params.primary_release_year = String(year);
		}

		const data = await request<TmdbSearchResponse>('/search/movie', params);
		const results = data.results ?? [];

		return results.map((item) => ({
			id: item.id,
			title: item.title?.trim() || item.original_title?.trim() || 'Sem título',
			originalTitle: item.original_title?.trim() || item.title?.trim() || 'Sem título',
			year: parseYearFromReleaseDate(item.release_date),
			overview: item.overview?.trim() || null,
			posterPath: item.poster_path ?? null,
			tmdbRating: roundTmdbRating(item.vote_average, item.vote_count),
			genreIds: Array.isArray(item.genre_ids)
				? item.genre_ids.filter((id): id is number => typeof id === 'number')
				: []
		}));
	}

	async function searchMovies(rawQuery: string): Promise<TmdbSearchResult[]> {
		const parsed = parseSearchQuery(rawQuery);
		if (!parsed.query) return [];

		const primaryResults = await runSearch(parsed.query, parsed.year);
		if (primaryResults.length === 0 && parsed.year !== undefined) {
			// Fallback without year filter in case the year is part of the title (e.g. "Wonder Woman 1984")
			return runSearch(rawQuery.trim());
		}
		return primaryResults;
	}

	async function getMovieDetails(tmdbId: number): Promise<TmdbMovieDetails> {
		const details = await request<TmdbDetailsResponse>(`/movie/${tmdbId}`, {
			language: 'pt-BR',
			append_to_response: 'release_dates'
		});

		let overview = details.overview?.trim() || null;
		if (!overview) {
			const fallback = await request<TmdbDetailsResponse>(`/movie/${tmdbId}`, {
				language: 'en-US'
			}).catch(() => null);
			overview = fallback?.overview?.trim() || null;
		}

		const title = details.title?.trim() || details.original_title?.trim() || 'Sem título';
		const originalTitle = details.original_title?.trim() || title;
		const genresList = (details.genres ?? []).map((g) => g.name.trim()).filter(Boolean);

		return {
			id: details.id,
			imdbId: details.imdb_id?.trim() || null,
			title,
			originalTitle,
			searchText: buildSearchText(title, originalTitle),
			year: parseYearFromReleaseDate(details.release_date),
			overview,
			posterPath: details.poster_path ?? null,
			runtime: typeof details.runtime === 'number' && details.runtime > 0 ? details.runtime : null,
			genres: JSON.stringify(genresList),
			ageRating: extractAgeRating(details.release_dates?.results),
			tmdbRating: roundTmdbRating(details.vote_average, details.vote_count)
		};
	}

	async function getWatchProviders(tmdbId: number, region = 'BR'): Promise<WatchProvidersData> {
		const data = await request<TmdbWatchProvidersResponse>(`/movie/${tmdbId}/watch/providers`);
		const regionData = data.results?.[region];

		return {
			link: regionData?.link?.trim() || null,
			flatrate: mapProviders(regionData?.flatrate),
			free: mapProviders(regionData?.free),
			ads: mapProviders(regionData?.ads),
			rent: mapProviders(regionData?.rent),
			buy: mapProviders(regionData?.buy)
		};
	}

	async function getGenreMap(): Promise<Map<number, string>> {
		if (genreCache && Date.now() - genreCache.fetchedAt < GENRE_CACHE_TTL_MS) {
			return genreCache.map;
		}

		try {
			const data = await request<TmdbGenresResponse>('/genre/movie/list', {
				language: 'pt-BR'
			});
			const map = new Map<number, string>();
			for (const entry of data.genres ?? []) {
				const name = entry.name?.trim();
				if (typeof entry.id === 'number' && name) {
					map.set(entry.id, name);
				}
			}
			genreCache = { map, fetchedAt: Date.now() };
			return map;
		} catch {
			return genreCache?.map ?? new Map<number, string>();
		}
	}

	return {
		searchMovies,
		getMovieDetails,
		getWatchProviders,
		getGenreMap
	};
}

export type SortField =
	| 'created_at'
	| 'updated_at'
	| 'status'
	| 'year'
	| 'title'
	| 'age_rating'
	| 'tmdb_rating'
	| 'imdb_rating'
	| 'metascore'
	| 'tomatometer'
	| 'runtime';

export type SortDir = 'asc' | 'desc';

export interface SortOption {
	value: SortField;
	label: string;
}

export const SORT_OPTIONS: readonly SortOption[] = [
	{ value: 'status', label: 'Status (e ano)' },
	{ value: 'created_at', label: 'Data de inclusão' },
	{ value: 'updated_at', label: 'Última atualização' },
	{ value: 'title', label: 'Título' },
	{ value: 'year', label: 'Ano' },
	{ value: 'age_rating', label: 'Classificação indicativa' },
	{ value: 'tmdb_rating', label: 'Nota TMDB' },
	{ value: 'imdb_rating', label: 'Nota IMDb' },
	{ value: 'metascore', label: 'Metacritic' },
	{ value: 'tomatometer', label: 'Tomatometer' },
	{ value: 'runtime', label: 'Duração' }
];

const SORT_FIELD_SET = new Set<string>(SORT_OPTIONS.map((o) => o.value));

export function isValidSortField(value: string | null | undefined): value is SortField {
	return Boolean(value && SORT_FIELD_SET.has(value));
}

export function isValidSortDir(value: string | null | undefined): value is SortDir {
	return value === 'asc' || value === 'desc';
}

export function normalizeSearchText(input: string): string {
	return input
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim();
}

export function buildSearchText(title: string, originalTitle: string): string {
	const normTitle = normalizeSearchText(title);
	const normOriginal = normalizeSearchText(originalTitle);
	if (!normOriginal || normOriginal === normTitle) {
		return normTitle;
	}
	return `${normTitle} ${normOriginal}`;
}

export function escapeLikePattern(input: string): string {
	return input.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function parseSearchQuery(raw: string): { query: string; year?: number } {
	const trimmed = raw.trim();
	if (!trimmed) {
		return { query: '' };
	}

	const parenMatch = trimmed.match(/^(.+?)\s*\((\d{4})\)\s*$/);
	if (parenMatch) {
		const year = Number(parenMatch[2]);
		if (year >= 1888 && year <= 2035) {
			return { query: parenMatch[1].trim(), year };
		}
	}

	const trailingYearMatch = trimmed.match(/^(.+?)\s+(\d{4})\s*$/);
	if (trailingYearMatch) {
		const year = Number(trailingYearMatch[2]);
		if (year >= 1888 && year <= 2035) {
			return { query: trailingYearMatch[1].trim(), year };
		}
	}

	return { query: trimmed };
}

export function parseBrazilianAgeRating(cert: string | null | undefined): number | null {
	if (!cert) return null;
	const normalized = cert.trim().toUpperCase();
	if (!normalized) return null;
	if (normalized === 'L' || normalized === 'AL' || normalized === 'ER' || normalized === '0') {
		return 0;
	}
	if (normalized === '10') return 10;
	if (normalized === '12') return 12;
	if (normalized === '14') return 14;
	if (normalized === '16') return 16;
	if (normalized === '18') return 18;
	return null;
}

export function convertUsAgeRating(cert: string | null | undefined): number | null {
	if (!cert) return null;
	const normalized = cert.trim().toUpperCase();
	if (!normalized) return null;
	switch (normalized) {
		case 'G':
		case 'TV-G':
		case 'TV-Y':
			return 0;
		case 'PG':
		case 'TV-PG':
		case 'TV-Y7':
		case 'TV-Y7-FV':
			return 10;
		case 'PG-13':
			return 12;
		case 'TV-14':
			return 14;
		case 'R':
			return 16;
		case 'NC-17':
		case 'TV-MA':
			return 18;
		default:
			return null;
	}
}

export interface AgeRatingDisplay {
	label: string;
	bgClass: string;
	textClass: string;
}

export function formatAgeRating(age: number | null): AgeRatingDisplay | null {
	if (age === null || age === undefined) return null;
	switch (age) {
		case 0:
			return { label: 'L', bgClass: 'bg-emerald-600', textClass: 'text-white' };
		case 10:
			return { label: '10', bgClass: 'bg-sky-500', textClass: 'text-white' };
		case 12:
			return { label: '12', bgClass: 'bg-amber-400', textClass: 'text-slate-950' };
		case 14:
			return { label: '14', bgClass: 'bg-orange-500', textClass: 'text-white' };
		case 16:
			return { label: '16', bgClass: 'bg-red-600', textClass: 'text-white' };
		case 18:
			return {
				label: '18',
				bgClass: 'bg-neutral-950 ring-1 ring-slate-600',
				textClass: 'text-white'
			};
		default:
			return { label: String(age), bgClass: 'bg-slate-700', textClass: 'text-white' };
	}
}

export function formatRuntime(minutes: number | null): string | null {
	if (minutes === null || minutes <= 0) return null;
	const hours = Math.floor(minutes / 60);
	const mins = minutes % 60;
	if (hours === 0) return `${mins}min`;
	if (mins === 0) return `${hours}h`;
	return `${hours}h ${mins}min`;
}

export function parseGenres(genresJson: string): string[] {
	try {
		const parsed: unknown = JSON.parse(genresJson);
		if (Array.isArray(parsed)) {
			return parsed.filter((item): item is string => typeof item === 'string');
		}
		return [];
	} catch {
		return [];
	}
}

export function tmdbPosterUrl(
	posterPath: string | null,
	size: 'w185' | 'w342' | 'w500' = 'w342'
): string | null {
	if (!posterPath) return null;
	const cleanPath = posterPath.startsWith('/') ? posterPath : `/${posterPath}`;
	return `https://image.tmdb.org/t/p/${size}${cleanPath}`;
}

export function tmdbProviderLogoUrl(logoPath: string | null): string | null {
	if (!logoPath) return null;
	const cleanPath = logoPath.startsWith('/') ? logoPath : `/${logoPath}`;
	return `https://image.tmdb.org/t/p/w92${cleanPath}`;
}

export function tmdbMovieUrl(id: number): string {
	return `https://www.themoviedb.org/movie/${id}`;
}

export function imdbMovieUrl(imdbId: string): string {
	return `https://www.imdb.com/title/${encodeURIComponent(imdbId)}/`;
}

export function imdbSearchUrl(title: string): string {
	return `https://www.imdb.com/find/?q=${encodeURIComponent(title)}`;
}

export function metacriticSearchUrl(title: string): string {
	return `https://www.metacritic.com/search/${encodeURIComponent(title)}/`;
}

export function rottenTomatoesSearchUrl(title: string): string {
	return `https://www.rottentomatoes.com/search?search=${encodeURIComponent(title)}`;
}

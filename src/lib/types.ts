import type { SortDir, SortField } from './movie-format.ts';
import type { StatusId } from './statuses.ts';

export interface UserSummary {
	name: string;
	image: string | null;
}

export interface MovieDisplayItem {
	id: number;
	imdbId: string | null;
	title: string;
	originalTitle: string;
	year: number | null;
	overview: string | null;
	posterPath: string | null;
	runtime: number | null;
	genres: string;
	ageRating: number | null;
	tmdbRating: number | null;
	imdbRating: number | null;
	metascore: number | null;
	tomatometer: number | null;
}

export interface UserMovieItem extends MovieDisplayItem {
	ratingsUpdatedAt: string;
	statusId: number;
	statusName: string;
	statusEmoji: string;
	createdAt: string;
	updatedAt: string;
}

export interface SearchMovieItem extends MovieDisplayItem {
	existingStatusId: number | null;
}

export interface MovieListFilters {
	q: string;
	status: StatusId | null;
	sort: SortField;
	dir: SortDir;
}

export type HomeRouteHref = '/' | `/?${string}`;

export interface WatchProviderItem {
	id: number;
	name: string;
	logoPath: string | null;
}

export interface WatchProvidersData {
	link: string | null;
	flatrate: WatchProviderItem[];
	free: WatchProviderItem[];
	ads: WatchProviderItem[];
	rent: WatchProviderItem[];
	buy: WatchProviderItem[];
}

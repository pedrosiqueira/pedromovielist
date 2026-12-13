import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { user } from './auth.schema.ts';

export const status = sqliteTable('status', {
	id: integer('id').primaryKey(),
	name: text('name').notNull(),
	emoji: text('emoji').notNull()
});

export const movie = sqliteTable(
	'movie',
	{
		id: integer('id').primaryKey(), // TMDB id
		imdbId: text('imdb_id'),
		title: text('title').notNull(),
		originalTitle: text('original_title').notNull(),
		searchText: text('search_text').notNull(),
		year: integer('year'),
		overview: text('overview'),
		posterPath: text('poster_path'),
		runtime: integer('runtime'),
		genres: text('genres').notNull().default('[]'),
		ageRating: integer('age_rating'),
		tmdbRating: real('tmdb_rating'),
		imdbRating: real('imdb_rating'),
		metascore: integer('metascore'),
		tomatometer: integer('tomatometer'),
		ratingsUpdatedAt: integer('ratings_updated_at', { mode: 'timestamp' }).notNull()
	},
	(table) => [
		index('movie_search_text_idx').on(table.searchText),
		index('movie_imdb_id_idx').on(table.imdbId)
	]
);

export const userMovie = sqliteTable(
	'user_movie',
	{
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		movieId: integer('movie_id')
			.notNull()
			.references(() => movie.id, { onDelete: 'cascade' }),
		statusId: integer('status_id')
			.notNull()
			.references(() => status.id),
		createdAt: integer('created_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date()),
		updatedAt: integer('updated_at', { mode: 'timestamp' })
			.notNull()
			.$defaultFn(() => new Date())
			.$onUpdate(() => new Date())
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.movieId] }),
		index('user_movie_user_status_idx').on(table.userId, table.statusId),
		index('user_movie_user_created_idx').on(table.userId, table.createdAt),
		index('user_movie_user_updated_idx').on(table.userId, table.updatedAt)
	]
);

export * from './auth.schema.ts';

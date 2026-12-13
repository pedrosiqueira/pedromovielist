import { fail, redirect } from '@sveltejs/kit';
import { and, eq } from 'drizzle-orm';
import { auth } from '#lib/server/auth.ts';
import { db, ensureStatusesSeeded } from '#lib/server/db/index.ts';
import { movie, userMovie } from '#lib/server/db/schema.ts';
import { ensureMovieCached, listUserMovies } from '#lib/server/movies.ts';
import { isValidStatusId } from '#lib/statuses.ts';
import type { Actions, PageServerLoad } from './$types';

function parsePositiveInt(raw: FormDataEntryValue | null): number | null {
	if (typeof raw !== 'string') return null;
	const parsed = Number.parseInt(raw, 10);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export const load: PageServerLoad = async (event) => {
	if (!event.locals.user) {
		redirect(302, '/login');
	}

	const listResult = await listUserMovies(event.locals.user.id, event.url.searchParams);

	const confirmRemoveRaw = event.url.searchParams.get('confirmRemove');
	const confirmRemoveId = confirmRemoveRaw ? Number.parseInt(confirmRemoveRaw, 10) : NaN;
	let confirmRemoveMovie: { id: number; title: string } | null = null;

	if (Number.isInteger(confirmRemoveId) && confirmRemoveId > 0) {
		const fromList = listResult.movies.find((item) => item.id === confirmRemoveId);
		if (fromList) {
			confirmRemoveMovie = { id: fromList.id, title: fromList.title };
		} else {
			const row = await db
				.select({ id: movie.id, title: movie.title })
				.from(userMovie)
				.innerJoin(movie, eq(userMovie.movieId, movie.id))
				.where(
					and(eq(userMovie.userId, event.locals.user.id), eq(userMovie.movieId, confirmRemoveId))
				)
				.limit(1);
			if (row[0]) {
				confirmRemoveMovie = row[0];
			}
		}
	}

	return {
		user: {
			id: event.locals.user.id,
			name: event.locals.user.name,
			email: event.locals.user.email,
			image: event.locals.user.image ?? null
		},
		...listResult,
		confirmRemoveMovie
	};
};

export const actions: Actions = {
	signOut: async (event) => {
		await auth.api.signOut({
			headers: event.request.headers
		});
		redirect(302, '/login');
	},

	addMovie: async (event) => {
		if (!event.locals.user) {
			return fail(401, { action: 'addMovie' as const, error: 'Sessão expirada.' });
		}

		const formData = await event.request.formData();
		const tmdbId = parsePositiveInt(formData.get('tmdbId'));
		const statusId = parsePositiveInt(formData.get('statusId'));

		if (!tmdbId || !statusId || !isValidStatusId(statusId)) {
			return fail(400, { action: 'addMovie' as const, error: 'Dados inválidos.' });
		}

		try {
			await ensureStatusesSeeded();
			await ensureMovieCached(tmdbId);

			const now = new Date();
			await db
				.insert(userMovie)
				.values({
					userId: event.locals.user.id,
					movieId: tmdbId,
					statusId,
					createdAt: now,
					updatedAt: now
				})
				.onConflictDoUpdate({
					target: [userMovie.userId, userMovie.movieId],
					set: { statusId, updatedAt: now }
				});

			return {
				action: 'addMovie' as const,
				success: true,
				movieId: tmdbId,
				statusId
			};
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Erro ao adicionar filme.';
			return fail(500, { action: 'addMovie' as const, error: message });
		}
	},

	updateStatus: async (event) => {
		if (!event.locals.user) {
			return fail(401, { action: 'updateStatus' as const, error: 'Sessão expirada.' });
		}

		const formData = await event.request.formData();
		const movieId = parsePositiveInt(formData.get('movieId'));
		const statusId = parsePositiveInt(formData.get('statusId'));

		if (!movieId || !statusId || !isValidStatusId(statusId)) {
			return fail(400, { action: 'updateStatus' as const, error: 'Status inválido.' });
		}

		await db
			.update(userMovie)
			.set({ statusId, updatedAt: new Date() })
			.where(and(eq(userMovie.userId, event.locals.user.id), eq(userMovie.movieId, movieId)));

		return {
			action: 'updateStatus' as const,
			success: true,
			movieId,
			statusId
		};
	},

	removeMovie: async (event) => {
		if (!event.locals.user) {
			return fail(401, { action: 'removeMovie' as const, error: 'Sessão expirada.' });
		}

		const formData = await event.request.formData();
		const movieId = parsePositiveInt(formData.get('movieId'));

		if (!movieId) {
			return fail(400, { action: 'removeMovie' as const, error: 'Filme inválido.' });
		}

		await db
			.delete(userMovie)
			.where(and(eq(userMovie.userId, event.locals.user.id), eq(userMovie.movieId, movieId)));

		return {
			action: 'removeMovie' as const,
			success: true,
			movieId
		};
	},

	refreshMovie: async (event) => {
		if (!event.locals.user) {
			return fail(401, { action: 'refreshMovie' as const, error: 'Sessão expirada.' });
		}

		const formData = await event.request.formData();
		const movieId = parsePositiveInt(formData.get('movieId'));

		if (!movieId) {
			return fail(400, { action: 'refreshMovie' as const, error: 'Filme inválido.' });
		}

		const existing = await db
			.select({ movieId: userMovie.movieId })
			.from(userMovie)
			.where(and(eq(userMovie.userId, event.locals.user.id), eq(userMovie.movieId, movieId)))
			.limit(1);

		if (!existing[0]) {
			return fail(404, {
				action: 'refreshMovie' as const,
				error: 'Filme não encontrado na sua lista.'
			});
		}

		try {
			await ensureMovieCached(movieId, { forceRefresh: true });
			return {
				action: 'refreshMovie' as const,
				success: true,
				movieId
			};
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Erro ao atualizar notas.';
			return fail(500, { action: 'refreshMovie' as const, error: message });
		}
	}
};

<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import MovieCardBase from '#lib/components/MovieCardBase.svelte';
	import type { StatusItem } from '#lib/statuses.ts';
	import type { HomeRouteHref, UserMovieItem } from '#lib/types.ts';

	let {
		movie,
		statuses,
		confirmRemoveUrl,
		onRequestRemove
	}: {
		movie: UserMovieItem;
		statuses: StatusItem[];
		confirmRemoveUrl: HomeRouteHref;
		onRequestRemove: (movie: UserMovieItem) => void;
	} = $props();

	let statusSubmitting = $state(false);
	let refreshSubmitting = $state(false);
</script>

<MovieCardBase {movie}>
	{#snippet statusControl()}
		<form
			method="post"
			action="?/updateStatus"
			use:enhance={() => {
				statusSubmitting = true;
				return async ({ update }) => {
					try {
						await update({ reset: false });
					} finally {
						statusSubmitting = false;
					}
				};
			}}
			class="flex min-w-0 flex-1 items-center gap-1.5"
		>
			<input type="hidden" name="movieId" value={movie.id} />
			<label for={`status-${movie.id}`} class="sr-only">Status de {movie.title}</label>
			<select
				id={`status-${movie.id}`}
				name="statusId"
				value={String(movie.statusId)}
				disabled={statusSubmitting}
				onchange={(event) => event.currentTarget.form?.requestSubmit()}
				class="w-full rounded-xl border border-slate-700/80 bg-slate-950 py-1.5 pr-8 pl-2.5 text-xs font-medium text-slate-100 focus:border-amber-400 focus:ring-1 focus:ring-amber-400 focus:outline-none disabled:opacity-60"
			>
				{#each statuses as st (st.id)}
					<option value={String(st.id)}>{st.emoji} {st.name}</option>
				{/each}
			</select>
			<noscript>
				<button
					type="submit"
					class="rounded-lg bg-slate-800 px-2 py-1 text-xs font-medium text-white"
				>
					Salvar
				</button>
			</noscript>
		</form>
	{/snippet}

	{#snippet extraActions()}
		<form
			method="post"
			action="?/refreshMovie"
			use:enhance={() => {
				refreshSubmitting = true;
				return async ({ update }) => {
					try {
						await update({ reset: false });
					} finally {
						refreshSubmitting = false;
					}
				};
			}}
		>
			<input type="hidden" name="movieId" value={movie.id} />
			<button
				type="submit"
				disabled={refreshSubmitting}
				title="Atualizar dados e notas"
				aria-label={`Atualizar dados e notas de ${movie.title}`}
				class="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-slate-700/80 bg-slate-950 text-sm text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white disabled:cursor-wait disabled:opacity-60"
			>
				<span class={refreshSubmitting ? 'inline-block animate-spin' : ''} aria-hidden="true">
					↻
				</span>
			</button>
		</form>

		<a
			href={resolve(confirmRemoveUrl)}
			onclick={(event) => {
				event.preventDefault();
				onRequestRemove(movie);
			}}
			title="Remover da lista"
			aria-label={`Remover ${movie.title} da lista`}
			class="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-sm text-red-300 transition hover:border-red-500/60 hover:bg-red-500/20 hover:text-red-200"
		>
			<span aria-hidden="true">🗑️</span>
		</a>
	{/snippet}
</MovieCardBase>

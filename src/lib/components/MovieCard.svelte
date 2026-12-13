<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import {
		formatAgeRating,
		formatRuntime,
		imdbMovieUrl,
		imdbSearchUrl,
		metacriticSearchUrl,
		parseGenres,
		rottenTomatoesSearchUrl,
		tmdbMovieUrl,
		tmdbPosterUrl,
		tmdbProviderLogoUrl
	} from '#lib/movie-format.ts';
	import type { StatusItem } from '#lib/statuses.ts';
	import type {
		HomeRouteHref,
		UserMovieItem,
		WatchProviderItem,
		WatchProvidersData
	} from '#lib/types.ts';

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

	let expandedOverview = $state(false);
	let statusSubmitting = $state(false);
	let refreshSubmitting = $state(false);
	let providersOpen = $state(false);
	let providersLoading = $state(false);
	let providersError = $state<string | null>(null);
	let providersData = $state.raw<WatchProvidersData | null>(null);

	let posterSrc = $derived(tmdbPosterUrl(movie.posterPath, 'w342'));
	let runtimeLabel = $derived(formatRuntime(movie.runtime));
	let ageRating = $derived(formatAgeRating(movie.ageRating));
	let genres = $derived(parseGenres(movie.genres));
	let searchTitle = $derived(movie.originalTitle || movie.title);
	let imdbHref = $derived(movie.imdbId ? imdbMovieUrl(movie.imdbId) : imdbSearchUrl(searchTitle));
	let showOriginalTitle = $derived(
		movie.originalTitle.trim().toLowerCase() !== movie.title.trim().toLowerCase()
	);
	let hasLongOverview = $derived((movie.overview?.length ?? 0) > 150);
	let hasAnyProviders = $derived.by(() => {
		if (!providersData) return false;
		return (
			providersData.flatrate.length > 0 ||
			providersData.free.length > 0 ||
			providersData.ads.length > 0 ||
			providersData.rent.length > 0 ||
			providersData.buy.length > 0
		);
	});

	async function loadProviders() {
		providersLoading = true;
		providersError = null;

		try {
			const response = await fetch(`/api/tmdb/providers/${movie.id}`);
			const payload = (await response.json()) as WatchProvidersData & { error?: string };
			if (!response.ok) {
				throw new Error(payload.error || 'Erro ao buscar onde assistir.');
			}
			providersData = payload;
		} catch (err) {
			providersError = err instanceof Error ? err.message : 'Erro ao buscar onde assistir.';
		} finally {
			providersLoading = false;
		}
	}

	function toggleProviders() {
		providersOpen = !providersOpen;
		if (providersOpen && !providersData && !providersLoading) {
			void loadProviders();
		}
	}
</script>

<article
	class="flex flex-col justify-between rounded-2xl border border-slate-800/90 bg-slate-900/70 p-4 shadow-lg shadow-black/25 transition hover:border-slate-700"
>
	<div class="flex gap-4">
		<div class="w-24 shrink-0 sm:w-28">
			{#if posterSrc}
				<img
					src={posterSrc}
					alt={`Pôster de ${movie.title}`}
					loading="lazy"
					decoding="async"
					class="aspect-2/3 w-full rounded-xl bg-slate-800 object-cover shadow-md"
				/>
			{:else}
				<div
					class="flex aspect-2/3 w-full items-center justify-center rounded-xl border border-slate-800 bg-slate-950 p-2 text-center text-xs text-slate-500"
				>
					Sem pôster
				</div>
			{/if}
		</div>

		<div class="min-w-0 flex-1 space-y-2">
			<div>
				<h2 class="text-base leading-snug font-bold text-white">{movie.title}</h2>
				{#if showOriginalTitle}
					<p class="truncate text-xs text-slate-400" title={movie.originalTitle}>
						{movie.originalTitle}
					</p>
				{/if}
			</div>

			<div class="flex flex-wrap items-center gap-2 text-xs text-slate-300">
				{#if movie.year}
					<span class="font-medium">{movie.year}</span>
				{/if}
				{#if runtimeLabel}
					<span class="text-slate-500">•</span>
					<span>{runtimeLabel}</span>
				{/if}
				{#if ageRating}
					<span
						class={[
							'inline-flex h-5 min-w-5 items-center justify-center rounded px-1.5 text-[11px] font-bold',
							ageRating.bgClass,
							ageRating.textClass
						]}
						title={`Classificação indicativa: ${ageRating.label}`}
					>
						{ageRating.label}
					</span>
				{/if}
			</div>

			{#if genres.length > 0}
				<div class="flex flex-wrap gap-1.5">
					{#each genres as genre (genre)}
						<span
							class="rounded-md border border-slate-800 bg-slate-950/70 px-2 py-0.5 text-[11px] text-slate-300"
						>
							{genre}
						</span>
					{/each}
				</div>
			{/if}

			<div class="grid grid-cols-4 gap-1.5 pt-1 text-center">
				<a
					href={tmdbMovieUrl(movie.id)}
					target="_blank"
					rel="external noopener noreferrer"
					title={`TMDB: ${movie.tmdbRating !== null ? movie.tmdbRating.toFixed(1) : '—'} — Abrir no TMDB`}
					aria-label={`TMDB: ${movie.tmdbRating !== null ? movie.tmdbRating.toFixed(1) : 'indisponível'} — Abrir no TMDB`}
					class="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-slate-800/80 bg-slate-950/70 px-1 py-1.5 transition hover:border-sky-500/50 hover:bg-slate-900"
				>
					<svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
						<rect
							x="1.5"
							y="4.5"
							width="21"
							height="15"
							rx="4"
							fill="#0d253f"
							stroke="#01b4e4"
							stroke-width="1.5"
						/>
						<circle cx="8" cy="12" r="3" fill="#90cea1" />
						<rect x="12.5" y="9.5" width="6.5" height="5" rx="2.5" fill="#01b4e4" />
					</svg>
					<div class="text-xs font-semibold text-sky-300">
						{movie.tmdbRating !== null ? movie.tmdbRating.toFixed(1) : '—'}
					</div>
				</a>

				<a
					href={imdbHref}
					target="_blank"
					rel="external noopener noreferrer"
					title={`IMDb: ${movie.imdbRating !== null ? movie.imdbRating.toFixed(1) : '—'} — Abrir no IMDb`}
					aria-label={`IMDb: ${movie.imdbRating !== null ? movie.imdbRating.toFixed(1) : 'indisponível'} — Abrir no IMDb`}
					class="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-slate-800/80 bg-slate-950/70 px-1 py-1.5 transition hover:border-amber-400/50 hover:bg-slate-900"
				>
					<svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
						<rect x="1.5" y="4.5" width="21" height="15" rx="3.5" fill="#f5c518" />
						<path
							d="M12 7.2l1.35 2.75 3.03.44-2.19 2.14.52 3.02L12 14.12l-2.71 1.43.52-3.02-2.19-2.14 3.03-.44L12 7.2z"
							fill="#111827"
						/>
					</svg>
					<div class="text-xs font-semibold text-amber-300">
						{movie.imdbRating !== null ? movie.imdbRating.toFixed(1) : '—'}
					</div>
				</a>

				<a
					href={metacriticSearchUrl(searchTitle)}
					target="_blank"
					rel="external noopener noreferrer"
					title={`Metacritic: ${movie.metascore !== null ? movie.metascore : '—'} — Abrir no Metacritic`}
					aria-label={`Metacritic: ${movie.metascore !== null ? movie.metascore : 'indisponível'} — Abrir no Metacritic`}
					class="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-slate-800/80 bg-slate-950/70 px-1 py-1.5 transition hover:border-emerald-500/50 hover:bg-slate-900"
				>
					<svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
						<circle cx="12" cy="12" r="9.5" fill="#1f2937" stroke="#facc15" stroke-width="2" />
						<path
							d="M7.5 15.5V8.8l2.3 3.9 2.2-3.9 2.3 3.9 2.2-3.9v6.7"
							fill="none"
							stroke="#ffffff"
							stroke-width="1.8"
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
					</svg>
					<div class="text-xs font-semibold text-emerald-300">
						{movie.metascore !== null ? movie.metascore : '—'}
					</div>
				</a>

				<a
					href={rottenTomatoesSearchUrl(searchTitle)}
					target="_blank"
					rel="external noopener noreferrer"
					title={`Rotten Tomatoes: ${movie.tomatometer !== null ? `${movie.tomatometer}%` : '—'} — Abrir no Rotten Tomatoes`}
					aria-label={`Rotten Tomatoes: ${movie.tomatometer !== null ? `${movie.tomatometer}%` : 'indisponível'} — Abrir no Rotten Tomatoes`}
					class="flex flex-col items-center justify-center gap-0.5 rounded-lg border border-slate-800/80 bg-slate-950/70 px-1 py-1.5 transition hover:border-rose-500/50 hover:bg-slate-900"
				>
					<svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
						<path
							d="M12 6.5c-4.5 0-7.5 2.7-7.5 6.8 0 4.2 3.1 7.2 7.5 7.2s7.5-3 7.5-7.2c0-4.1-3-6.8-7.5-6.8z"
							fill="#fa320a"
						/>
						<path
							d="M12 7.2c-.5-1.8-2-3.2-4.2-3.4 1.6-.8 3.2-.4 4.2.9 1-1.3 2.6-1.7 4.2-.9-2.2.2-3.7 1.6-4.2 3.4z"
							fill="#22c55e"
						/>
					</svg>
					<div class="text-xs font-semibold text-rose-300">
						{movie.tomatometer !== null ? `${movie.tomatometer}%` : '—'}
					</div>
				</a>
			</div>
		</div>
	</div>

	<div class="mt-3 space-y-2">
		{#if movie.overview}
			<p class={['text-xs leading-relaxed text-slate-300', !expandedOverview && 'line-clamp-3']}>
				{movie.overview}
			</p>
			{#if hasLongOverview}
				<button
					type="button"
					onclick={() => {
						expandedOverview = !expandedOverview;
					}}
					class="cursor-pointer text-xs font-medium text-amber-400 hover:text-amber-300"
				>
					{expandedOverview ? 'Ver menos' : 'Ver mais'}
				</button>
			{/if}
		{:else}
			<p class="text-xs text-slate-500 italic">Sinopse indisponível.</p>
		{/if}
	</div>

	<div class="mt-4 space-y-3 border-t border-slate-800/80 pt-3">
		<div class="flex flex-wrap items-center justify-between gap-2">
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

			<div class="flex items-center gap-1.5">
				<button
					type="button"
					onclick={toggleProviders}
					aria-expanded={providersOpen}
					title="Onde assistir no Brasil"
					aria-label={`Onde assistir ${movie.title}`}
					class={[
						'inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border text-sm transition',
						providersOpen
							? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
							: 'border-slate-700/80 bg-slate-950 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-white'
					]}
				>
					<span aria-hidden="true">📺</span>
				</button>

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
			</div>
		</div>

		{#if providersOpen}
			{#snippet providerSection(label: string, items: WatchProviderItem[])}
				{#if items.length > 0}
					<div class="space-y-1.5">
						<div class="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
							{label}
						</div>
						<div class="flex flex-wrap gap-1.5">
							{#each items as provider (provider.id)}
								{@const logo = tmdbProviderLogoUrl(provider.logoPath)}
								<span
									class="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/90 px-2 py-1 text-[11px] text-slate-200"
								>
									{#if logo}
										<img
											src={logo}
											alt={provider.name}
											loading="lazy"
											decoding="async"
											class="h-4 w-4 rounded-sm object-cover"
										/>
									{/if}
									<span>{provider.name}</span>
								</span>
							{/each}
						</div>
					</div>
				{/if}
			{/snippet}

			<div class="space-y-2.5 rounded-xl border border-slate-800/90 bg-slate-950/80 p-3 text-xs">
				{#if providersLoading}
					<p class="text-slate-400">Buscando onde assistir (BR)...</p>
				{:else if providersError}
					<div class="flex flex-wrap items-center justify-between gap-2 text-red-300">
						<span>{providersError}</span>
						<button
							type="button"
							onclick={() => void loadProviders()}
							class="cursor-pointer rounded-lg border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-[11px] font-medium hover:bg-red-500/20"
						>
							Tentar novamente
						</button>
					</div>
				{:else if providersData}
					{#if !hasAnyProviders}
						<p class="text-slate-400">Nenhum streaming encontrado no Brasil.</p>
					{:else}
						{@render providerSection('Assinatura', providersData.flatrate)}
						{@render providerSection('Grátis', providersData.free)}
						{@render providerSection('Com anúncios', providersData.ads)}
						{@render providerSection('Aluguel', providersData.rent)}
						{@render providerSection('Compra', providersData.buy)}
					{/if}

					<div
						class="flex items-center justify-between border-t border-slate-800/80 pt-2 text-[11px] text-slate-500"
					>
						<span>Dados via JustWatch</span>
						{#if providersData.link}
							<a
								href={providersData.link}
								target="_blank"
								rel="external noopener noreferrer"
								class="font-medium text-amber-400 hover:underline"
							>
								Ver no TMDB ↗
							</a>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>
</article>

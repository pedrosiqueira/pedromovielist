<script lang="ts">
	import { enhance } from '$app/forms';
	import { tmdbPosterUrl } from '#lib/movie-format.ts';
	import type { StatusItem } from '#lib/statuses.ts';

	interface SearchResultItem {
		id: number;
		title: string;
		originalTitle: string;
		year: number | null;
		overview: string | null;
		posterPath: string | null;
		tmdbRating: number | null;
		existingStatusId: number | null;
	}

	const BATCH_PLACEHOLDER = 'Matrix 1999\nCidade de Deus (2002)\nInterestelar';

	let {
		open,
		statuses,
		onClose
	}: {
		open: boolean;
		statuses: StatusItem[];
		onClose: () => void;
	} = $props();

	let mode = $state<'single' | 'batch'>('single');
	let singleQuery = $state('');
	let batchText = $state('');
	let batchLines = $state<string[]>([]);
	let batchIndex = $state(0);
	let batchReviewing = $state(false);
	let batchCompletedLines = $state<Record<number, boolean>>({});

	let results = $state.raw<SearchResultItem[]>([]);
	let loading = $state(false);
	let searchError = $state<string | null>(null);
	let hasSearched = $state(false);
	let savingMovieId = $state<number | null>(null);

	let parsedBatchLines = $derived(
		batchText
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean)
	);

	let currentBatchQuery = $derived(batchLines[batchIndex] ?? '');

	async function runTmdbSearch(query: string) {
		const trimmed = query.trim();
		if (!trimmed) {
			results = [];
			hasSearched = false;
			searchError = null;
			return;
		}

		loading = true;
		searchError = null;
		hasSearched = true;

		try {
			const response = await fetch(`/api/tmdb/search?q=${encodeURIComponent(trimmed)}`);
			const payload = (await response.json()) as {
				results?: SearchResultItem[];
				error?: string;
			};

			if (!response.ok) {
				throw new Error(payload.error || 'Erro ao buscar no TMDB.');
			}

			results = payload.results ?? [];
		} catch (err) {
			searchError = err instanceof Error ? err.message : 'Erro ao buscar no TMDB.';
			results = [];
		} finally {
			loading = false;
		}
	}

	function handleSingleSubmit(event: SubmitEvent) {
		event.preventDefault();
		void runTmdbSearch(singleQuery);
	}

	function startBatchReview() {
		const lines = parsedBatchLines;
		if (lines.length === 0) return;
		batchLines = lines;
		batchIndex = 0;
		batchCompletedLines = {};
		batchReviewing = true;
		void runTmdbSearch(lines[0]);
	}

	function goToBatchIndex(nextIndex: number) {
		if (nextIndex < 0 || nextIndex >= batchLines.length) return;
		batchIndex = nextIndex;
		void runTmdbSearch(batchLines[nextIndex]);
	}

	function switchMode(nextMode: 'single' | 'batch') {
		mode = nextMode;
		results = [];
		hasSearched = false;
		searchError = null;
		if (nextMode === 'single') {
			batchReviewing = false;
		}
	}

	function markMovieSaved(movieId: number, statusId: number) {
		results = results.map((item) =>
			item.id === movieId ? { ...item, existingStatusId: statusId } : item
		);
		if (mode === 'batch' && batchReviewing) {
			batchCompletedLines = { ...batchCompletedLines, [batchIndex]: true };
		}
	}
</script>

{#if open}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-6"
		role="dialog"
		aria-modal="true"
		aria-label="Adicionar filmes"
	>
		<button
			type="button"
			aria-label="Fechar modal"
			onclick={onClose}
			class="fixed inset-0 cursor-default bg-transparent"
			tabindex={-1}
		></button>

		<div
			class="relative z-10 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
		>
			<div class="flex items-center justify-between border-b border-slate-800 px-5 py-4">
				<div class="flex items-center gap-3">
					<h2 class="text-lg font-bold text-white">Adicionar filmes</h2>
					<div class="flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs">
						<button
							type="button"
							onclick={() => switchMode('single')}
							class={[
								'cursor-pointer rounded-lg px-3 py-1 font-medium transition',
								mode === 'single'
									? 'bg-amber-500 text-slate-950'
									: 'text-slate-400 hover:text-white'
							]}
						>
							Um filme
						</button>
						<button
							type="button"
							onclick={() => switchMode('batch')}
							class={[
								'cursor-pointer rounded-lg px-3 py-1 font-medium transition',
								mode === 'batch' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
							]}
						>
							Vários filmes
						</button>
					</div>
				</div>

				<button
					type="button"
					onclick={onClose}
					aria-label="Fechar"
					class="cursor-pointer rounded-lg px-2.5 py-1 text-sm font-medium text-slate-400 transition hover:bg-slate-800 hover:text-white"
				>
					✕
				</button>
			</div>

			<div class="border-b border-slate-800/80 bg-slate-950/40 px-5 py-4">
				{#if mode === 'single'}
					<form onsubmit={handleSingleSubmit} class="flex gap-2">
						<label for="tmdb-single-query" class="sr-only">Nome do filme</label>
						<input
							id="tmdb-single-query"
							{@attach (el: HTMLInputElement) => {
								el.focus();
							}}
							bind:value={singleQuery}
							type="text"
							placeholder="Ex: Matrix 1999 ou Matrix (1999)"
							class="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:ring-1 focus:ring-amber-400 focus:outline-none"
						/>
						<button
							type="submit"
							disabled={loading || !singleQuery.trim()}
							class="cursor-pointer rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
						>
							{loading ? 'Buscando...' : 'Buscar'}
						</button>
					</form>
				{:else if !batchReviewing}
					<div class="space-y-3">
						<label for="tmdb-batch-textarea" class="block text-xs font-medium text-slate-300">
							Cole um filme por linha (pode incluir o ano, ex.: <code class="text-amber-300">
								Matrix 1999
							</code>):
						</label>
						<textarea
							id="tmdb-batch-textarea"
							bind:value={batchText}
							rows={5}
							placeholder={BATCH_PLACEHOLDER}
							class="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:ring-1 focus:ring-amber-400 focus:outline-none"
						></textarea>
						<div class="flex items-center justify-between">
							<span class="text-xs text-slate-400">
								{parsedBatchLines.length}
								{parsedBatchLines.length === 1 ? 'filme na lista' : 'filmes na lista'}
							</span>
							<button
								type="button"
								disabled={parsedBatchLines.length === 0}
								onclick={startBatchReview}
								class="cursor-pointer rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
							>
								Iniciar revisão ({parsedBatchLines.length})
							</button>
						</div>
					</div>
				{:else}
					<div class="space-y-3">
						<div class="flex flex-wrap items-center justify-between gap-2">
							<div>
								<div class="text-xs font-medium text-slate-400">
									Filme {batchIndex + 1} de {batchLines.length}
									{#if batchCompletedLines[batchIndex]}
										<span class="ml-2 text-emerald-400">✓ Adicionado</span>
									{/if}
								</div>
								<div class="text-base font-semibold text-white">{currentBatchQuery}</div>
							</div>

							<div class="flex flex-wrap items-center gap-2">
								<button
									type="button"
									onclick={() => {
										batchReviewing = false;
										results = [];
										hasSearched = false;
									}}
									class="cursor-pointer rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
								>
									Editar lista
								</button>
								<button
									type="button"
									disabled={batchIndex === 0 || loading}
									onclick={() => goToBatchIndex(batchIndex - 1)}
									class="cursor-pointer rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
								>
									← Anterior
								</button>
								<button
									type="button"
									disabled={batchIndex >= batchLines.length - 1 || loading}
									onclick={() => goToBatchIndex(batchIndex + 1)}
									class="cursor-pointer rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
								>
									{batchCompletedLines[batchIndex] ? 'Próximo →' : 'Pular →'}
								</button>
							</div>
						</div>

						<div class="flex flex-wrap gap-1">
							{#each batchLines as line, idx (`${idx}-${line}`)}
								<button
									type="button"
									title={line}
									onclick={() => goToBatchIndex(idx)}
									class={[
										'h-2.5 w-6 cursor-pointer rounded-full transition',
										idx === batchIndex
											? 'bg-amber-400'
											: batchCompletedLines[idx]
												? 'bg-emerald-500'
												: 'bg-slate-700 hover:bg-slate-600'
									]}
									aria-label={`Ir para filme ${idx + 1}: ${line}`}
								></button>
							{/each}
						</div>
					</div>
				{/if}
			</div>

			<div class="flex-1 overflow-y-auto p-5">
				{#if searchError}
					<div
						class="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200"
						role="alert"
					>
						{searchError}
					</div>
				{:else if loading}
					<div class="py-12 text-center text-sm text-slate-400">Buscando no catálogo TMDB...</div>
				{:else if !hasSearched}
					<div class="py-12 text-center text-sm text-slate-500">
						{#if mode === 'single'}
							Digite o nome de um filme acima para buscar no TMDB.
						{:else}
							Cole os nomes dos filmes para revisar e adicionar um por um.
						{/if}
					</div>
				{:else if results.length === 0}
					<div class="py-12 text-center text-sm text-slate-400">
						Nenhum resultado encontrado para essa busca.
					</div>
				{:else}
					<div class="space-y-3">
						{#each results as item (item.id)}
							{@const poster = tmdbPosterUrl(item.posterPath, 'w185')}
							{@const showOriginal =
								item.originalTitle.trim().toLowerCase() !== item.title.trim().toLowerCase()}
							<div
								class="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 sm:flex-row"
							>
								<div class="w-16 shrink-0">
									{#if poster}
										<img
											src={poster}
											alt={`Pôster de ${item.title}`}
											loading="lazy"
											decoding="async"
											class="aspect-2/3 w-full rounded-lg bg-slate-800 object-cover"
										/>
									{:else}
										<div
											class="flex aspect-2/3 w-full items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-[10px] text-slate-500"
										>
											Sem capa
										</div>
									{/if}
								</div>

								<div class="min-w-0 flex-1 space-y-2">
									<div class="flex flex-wrap items-start justify-between gap-2">
										<div>
											<h3 class="text-sm font-bold text-white">
												{item.title}
												{#if item.year}
													<span class="font-normal text-slate-400">({item.year})</span>
												{/if}
											</h3>
											{#if showOriginal}
												<p class="text-xs text-slate-400">{item.originalTitle}</p>
											{/if}
										</div>

										<div class="flex items-center gap-2">
											{#if item.tmdbRating !== null}
												<span
													class="rounded-md bg-sky-500/15 px-2 py-0.5 text-xs font-semibold text-sky-300"
												>
													TMDB {item.tmdbRating.toFixed(1)}
												</span>
											{/if}
											{#if item.existingStatusId !== null}
												<span
													class="rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-300"
												>
													✓ Já na lista
												</span>
											{/if}
										</div>
									</div>

									{#if item.overview}
										<p class="text-xs leading-relaxed text-slate-300">
											{item.overview}
										</p>
									{/if}

									<div class="flex flex-wrap gap-1.5 pt-1">
										{#each statuses as st (st.id)}
											{@const isCurrent = item.existingStatusId === st.id}
											<form
												method="post"
												action="?/addMovie"
												use:enhance={() => {
													savingMovieId = item.id;
													return async ({ result, update }) => {
														try {
															if (result.type === 'success') {
																markMovieSaved(item.id, st.id);
															}
															await update({ reset: false });
														} finally {
															savingMovieId = null;
														}
													};
												}}
											>
												<input type="hidden" name="tmdbId" value={item.id} />
												<input type="hidden" name="statusId" value={st.id} />
												<button
													type="submit"
													disabled={savingMovieId === item.id}
													class={[
														'inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition disabled:opacity-50',
														isCurrent
															? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
															: 'border-slate-700 bg-slate-900 text-slate-200 hover:border-amber-400/60 hover:bg-amber-500/15 hover:text-amber-200'
													]}
												>
													<span aria-hidden="true">{st.emoji}</span>
													<span>{st.name}</span>
												</button>
											</form>
										{/each}
									</div>
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

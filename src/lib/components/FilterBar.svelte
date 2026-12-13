<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import {
		isValidSortField,
		SORT_OPTIONS,
		type SortDir,
		type SortField
	} from '#lib/movie-format.ts';
	import type { StatusId, StatusItem } from '#lib/statuses.ts';
	import type { HomeRouteHref, MovieListFilters } from '#lib/types.ts';

	let {
		statuses,
		statusCounts,
		totalCount,
		filteredCount,
		page,
		pageSize,
		filters,
		searchInputEl = $bindable<HTMLInputElement | null>(null)
	}: {
		statuses: StatusItem[];
		statusCounts: Record<number, number>;
		totalCount: number;
		filteredCount: number;
		page: number;
		pageSize: number;
		filters: MovieListFilters;
		searchInputEl?: HTMLInputElement | null;
	} = $props();

	let searchText = $derived(filters.q);

	function buildUrl(overrides: {
		q?: string;
		status?: StatusId | null;
		sort?: SortField;
		dir?: SortDir;
		page?: number;
	}): HomeRouteHref {
		const params = new SvelteURLSearchParams();
		const q = overrides.q !== undefined ? overrides.q : filters.q;
		const status = overrides.status !== undefined ? overrides.status : filters.status;
		const sort = overrides.sort !== undefined ? overrides.sort : filters.sort;
		const dir = overrides.dir !== undefined ? overrides.dir : filters.dir;
		const targetPage = overrides.page !== undefined ? overrides.page : 1;

		if (q.trim()) params.set('q', q.trim());
		if (status !== null) params.set('status', String(status));
		if (sort !== 'status') params.set('sort', sort);
		if (sort !== 'status' || dir !== 'asc') params.set('dir', dir);
		if (targetPage > 1) params.set('page', String(targetPage));

		const qs = params.toString();
		return qs ? `/?${qs}` : '/';
	}

	let hasActiveFilters = $derived(Boolean(filters.q.trim()) || filters.status !== null);
	let clearFiltersUrl = $derived(buildUrl({ q: '', status: null, page: 1 }));
	let rangeStart = $derived(filteredCount === 0 ? 0 : (page - 1) * pageSize + 1);
	let rangeEnd = $derived(Math.min(filteredCount, page * pageSize));

	function clearSearch() {
		searchText = '';
		if (filters.q.trim()) {
			void goto(resolve(buildUrl({ q: '', page: 1 })));
		} else {
			searchInputEl?.focus();
		}
	}

	function toggleDirection() {
		const nextDir: SortDir = filters.dir === 'asc' ? 'desc' : 'asc';
		void goto(resolve(buildUrl({ q: searchText, dir: nextDir, page: 1 })));
	}

	function handleSortChange(event: Event & { currentTarget: HTMLSelectElement }) {
		const raw = event.currentTarget.value;
		const nextSort: SortField = isValidSortField(raw) ? raw : 'status';
		const nextDir: SortDir = nextSort === 'status' || nextSort === 'title' ? 'asc' : 'desc';
		void goto(resolve(buildUrl({ q: searchText, sort: nextSort, dir: nextDir, page: 1 })));
	}
</script>

<section class="space-y-4">
	<nav aria-label="Filtrar por status" class="flex flex-wrap items-center gap-2">
		<a
			href={resolve(buildUrl({ status: null, page: 1 }))}
			class={[
				'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition',
				filters.status === null
					? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
					: 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:text-white'
			]}
		>
			<span>Todos</span>
			<span class="rounded-full bg-slate-950/70 px-2 py-0.5 text-xs text-slate-300">
				{totalCount}
			</span>
		</a>

		{#each statuses as st (st.id)}
			{@const isSelected = filters.status === st.id}
			{@const count = statusCounts[st.id] ?? 0}
			<a
				href={resolve(buildUrl({ status: st.id as StatusId, page: 1 }))}
				class={[
					'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition',
					isSelected
						? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
						: 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:text-white'
				]}
			>
				<span aria-hidden="true">{st.emoji}</span>
				<span>{st.name}</span>
				<span class="rounded-full bg-slate-950/70 px-2 py-0.5 text-xs text-slate-300">
					{count}
				</span>
			</a>
		{/each}
	</nav>

	<form
		method="get"
		action="/"
		class="flex flex-col gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-3 sm:flex-row sm:items-center"
	>
		{#if filters.status !== null}
			<input type="hidden" name="status" value={filters.status} />
		{/if}

		<div class="relative flex-1">
			<label for="movie-search-input" class="sr-only">Buscar filme na lista</label>
			<input
				id="movie-search-input"
				{@attach (el: HTMLInputElement) => {
					searchInputEl = el;
					return () => {
						if (searchInputEl === el) {
							searchInputEl = null;
						}
					};
				}}
				bind:value={searchText}
				type="search"
				name="q"
				placeholder="Buscar na lista por título ou título original... (atalho: /)"
				class="w-full rounded-xl border border-slate-700/80 bg-slate-950/90 py-2 pr-20 pl-3.5 text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:ring-1 focus:ring-amber-400 focus:outline-none"
			/>
			<div class="absolute inset-y-0 right-1.5 flex items-center gap-1">
				{#if searchText}
					<button
						type="button"
						onclick={clearSearch}
						aria-label="Limpar busca"
						class="cursor-pointer rounded-lg px-2 py-1 text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-white"
					>
						Limpar
					</button>
				{/if}
				<button
					type="submit"
					class="cursor-pointer rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
				>
					Buscar
				</button>
			</div>
		</div>

		<div class="flex flex-wrap items-center gap-2">
			<label for="movie-sort-select" class="text-xs font-medium text-slate-400">Ordenar:</label>
			<select
				id="movie-sort-select"
				name="sort"
				value={filters.sort}
				onchange={handleSortChange}
				class="rounded-xl border border-slate-700/80 bg-slate-950/90 py-2 pr-8 pl-3 text-sm text-slate-100 focus:border-amber-400 focus:ring-1 focus:ring-amber-400 focus:outline-none"
			>
				{#each SORT_OPTIONS as opt (opt.value)}
					<option value={opt.value}>{opt.label}</option>
				{/each}
			</select>

			<input type="hidden" name="dir" value={filters.dir} />
			<button
				type="button"
				onclick={toggleDirection}
				title={filters.dir === 'asc' ? 'Ordem crescente' : 'Ordem decrescente'}
				class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950/90 px-3 py-2 text-sm font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
			>
				<span aria-hidden="true">{filters.dir === 'asc' ? '↑' : '↓'}</span>
				<span>{filters.dir === 'asc' ? 'Crescente' : 'Decrescente'}</span>
			</button>
		</div>
	</form>

	<div class="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-400">
		<p>
			{#if filteredCount === 0}
				0 de {totalCount} {totalCount === 1 ? 'filme' : 'filmes'}
			{:else}
				Mostrando <span class="font-medium text-slate-200">{rangeStart}–{rangeEnd}</span> de
				<span class="font-medium text-slate-200">{filteredCount}</span>
				{#if hasActiveFilters}
					(de <span class="font-medium text-slate-200">{totalCount}</span> na lista)
				{:else}
					{totalCount === 1 ? 'filme' : 'filmes'}
				{/if}
			{/if}
		</p>

		{#if hasActiveFilters}
			<a
				href={resolve(clearFiltersUrl)}
				class="text-xs font-medium text-amber-400 underline-offset-4 hover:underline"
			>
				Limpar filtros
			</a>
		{/if}
	</div>
</section>

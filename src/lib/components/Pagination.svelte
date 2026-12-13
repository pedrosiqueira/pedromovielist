<script lang="ts">
	import { resolve } from '$app/paths';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import type { HomeRouteHref, MovieListFilters } from '#lib/types.ts';

	let {
		page,
		totalPages,
		filters
	}: {
		page: number;
		totalPages: number;
		filters: MovieListFilters;
	} = $props();

	function pageUrl(targetPage: number): HomeRouteHref {
		const params = new SvelteURLSearchParams();
		if (filters.q.trim()) params.set('q', filters.q.trim());
		if (filters.status !== null) params.set('status', String(filters.status));
		if (filters.sort !== 'status') params.set('sort', filters.sort);
		if (filters.sort !== 'status' || filters.dir !== 'asc') params.set('dir', filters.dir);
		if (targetPage > 1) params.set('page', String(targetPage));
		const qs = params.toString();
		return qs ? `/?${qs}` : '/';
	}

	let pageItems = $derived.by(() => {
		if (totalPages <= 7) {
			return Array.from({ length: totalPages }, (_, idx) => idx + 1);
		}

		const pages = new Set<number>([1, totalPages, page - 1, page, page + 1]);
		const sorted = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);

		const result: Array<number | 'ellipsis'> = [];
		for (let i = 0; i < sorted.length; i++) {
			const current = sorted[i];
			const prev = sorted[i - 1];
			if (prev !== undefined && current - prev > 1) {
				result.push('ellipsis');
			}
			result.push(current);
		}
		return result;
	});
</script>

{#if totalPages > 1}
	<nav
		aria-label="Paginação"
		class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-6"
	>
		<p class="text-sm text-slate-400">
			Página <span class="font-medium text-slate-200">{page}</span> de
			<span class="font-medium text-slate-200">{totalPages}</span>
		</p>

		<div class="flex flex-wrap items-center gap-1.5">
			{#if page > 1}
				<a
					href={resolve(pageUrl(page - 1))}
					class="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:border-slate-700 hover:bg-slate-800"
				>
					← Anterior
				</a>
			{:else}
				<span
					class="rounded-xl border border-slate-800/50 bg-slate-900/40 px-3 py-1.5 text-sm font-medium text-slate-600"
				>
					← Anterior
				</span>
			{/if}

			{#each pageItems as item, idx (`${item}-${idx}`)}
				{#if item === 'ellipsis'}
					<span class="px-2 text-sm text-slate-500">…</span>
				{:else if item === page}
					<span
						aria-current="page"
						class="rounded-xl border border-amber-400/60 bg-amber-500/20 px-3 py-1.5 text-sm font-semibold text-amber-200"
					>
						{item}
					</span>
				{:else}
					<a
						href={resolve(pageUrl(item))}
						class="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-sm font-medium text-slate-300 transition hover:border-slate-700 hover:bg-slate-800 hover:text-white"
					>
						{item}
					</a>
				{/if}
			{/each}

			{#if page < totalPages}
				<a
					href={resolve(pageUrl(page + 1))}
					class="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:border-slate-700 hover:bg-slate-800"
				>
					Próxima →
				</a>
			{:else}
				<span
					class="rounded-xl border border-slate-800/50 bg-slate-900/40 px-3 py-1.5 text-sm font-medium text-slate-600"
				>
					Próxima →
				</span>
			{/if}
		</div>
	</nav>
{/if}

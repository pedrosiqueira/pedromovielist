<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import ConfirmDeleteModal from '#lib/components/ConfirmDeleteModal.svelte';
	import FilterBar from '#lib/components/FilterBar.svelte';
	import Header from '#lib/components/Header.svelte';
	import MovieCard from '#lib/components/MovieCard.svelte';
	import Pagination from '#lib/components/Pagination.svelte';
	import SearchModal from '#lib/components/SearchModal.svelte';
	import ShortcutsModal from '#lib/components/ShortcutsModal.svelte';
	import type { HomeRouteHref, UserMovieItem } from '#lib/types.ts';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let searchModalOpen = $state(false);
	let shortcutsModalOpen = $state(false);
	let movieToRemove = $state<{ id: number; title: string } | null>(null);
	let searchInputEl = $state<HTMLInputElement | null>(null);

	function buildCurrentUrl(overrides: {
		q?: string;
		confirmRemove?: number | null;
	}): HomeRouteHref {
		const params = new SvelteURLSearchParams();
		const q = overrides.q !== undefined ? overrides.q : data.filters.q;
		if (q.trim()) params.set('q', q.trim());
		if (data.filters.status !== null) params.set('status', String(data.filters.status));
		if (data.filters.sort !== 'status') params.set('sort', data.filters.sort);
		if (data.filters.sort !== 'status' || data.filters.dir !== 'asc') {
			params.set('dir', data.filters.dir);
		}
		if (data.page > 1 && overrides.q === undefined) params.set('page', String(data.page));
		if (overrides.confirmRemove) params.set('confirmRemove', String(overrides.confirmRemove));
		const qs = params.toString();
		return qs ? `/?${qs}` : '/';
	}

	function isTypingTarget(target: EventTarget | null): boolean {
		if (!(target instanceof HTMLElement)) return false;
		const tag = target.tagName;
		return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			if (movieToRemove) {
				event.preventDefault();
				movieToRemove = null;
				return;
			}
			if (searchModalOpen) {
				event.preventDefault();
				searchModalOpen = false;
				return;
			}
			if (shortcutsModalOpen) {
				event.preventDefault();
				shortcutsModalOpen = false;
				return;
			}
			if (data.filters.q.trim() || (searchInputEl && searchInputEl.value)) {
				event.preventDefault();
				if (searchInputEl) {
					searchInputEl.value = '';
				}
				if (data.filters.q.trim()) {
					void goto(resolve(buildCurrentUrl({ q: '' })));
				}
			}
			return;
		}

		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
			event.preventDefault();
			if (!searchModalOpen && !shortcutsModalOpen && !movieToRemove) {
				searchInputEl?.focus();
				searchInputEl?.select();
			}
			return;
		}

		if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) {
			return;
		}

		if (event.key === '?' && !searchModalOpen && !movieToRemove) {
			event.preventDefault();
			shortcutsModalOpen = !shortcutsModalOpen;
			return;
		}

		if (event.key === '/' && !searchModalOpen && !shortcutsModalOpen && !movieToRemove) {
			event.preventDefault();
			searchInputEl?.focus();
			searchInputEl?.select();
		} else if (
			event.key.toLowerCase() === 'a' &&
			!searchModalOpen &&
			!shortcutsModalOpen &&
			!movieToRemove
		) {
			event.preventDefault();
			searchModalOpen = true;
		}
	}

	let hasActiveFilters = $derived(Boolean(data.filters.q.trim()) || data.filters.status !== null);
</script>

<svelte:head>
	<title>PedroMovieList — Minha Lista</title>
</svelte:head>

<svelte:window onkeydown={handleWindowKeydown} />

<div class="min-h-screen bg-slate-950 text-slate-100">
	<Header
		user={data.user}
		onOpenSearch={() => {
			searchModalOpen = true;
		}}
		onOpenShortcuts={() => {
			shortcutsModalOpen = true;
		}}
	/>

	<main class="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
		{#if form && 'error' in form && form.error}
			<div
				class="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
				role="alert"
			>
				{form.error}
			</div>
		{/if}

		{#if data.confirmRemoveMovie}
			<div
				class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 p-4"
				role="alert"
			>
				<p class="text-sm text-red-100">
					Confirmar remoção de <span class="font-semibold">{data.confirmRemoveMovie.title}</span>?
				</p>
				<div class="flex items-center gap-2">
					<a
						href={resolve(buildCurrentUrl({ confirmRemove: null }))}
						class="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
					>
						Cancelar
					</a>
					<form method="post" action="?/removeMovie" use:enhance>
						<input type="hidden" name="movieId" value={data.confirmRemoveMovie.id} />
						<button
							type="submit"
							class="cursor-pointer rounded-xl bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500"
						>
							Remover
						</button>
					</form>
				</div>
			</div>
		{/if}

		<FilterBar
			statuses={data.statuses}
			statusCounts={data.statusCounts}
			totalCount={data.totalCount}
			filteredCount={data.filteredCount}
			page={data.page}
			pageSize={data.pageSize}
			filters={data.filters}
			bind:searchInputEl
		/>

		{#if data.movies.length === 0}
			<div
				class="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-16 text-center"
			>
				{#if data.totalCount === 0}
					<p class="text-base font-semibold text-white">Sua lista ainda está vazia</p>
					<p class="mt-1 text-sm text-slate-400">
						Adicione seu primeiro filme buscando no catálogo do TMDB.
					</p>
					<button
						type="button"
						onclick={() => {
							searchModalOpen = true;
						}}
						class="mt-4 cursor-pointer rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-amber-400"
					>
						+ Adicionar filme
					</button>
				{:else if hasActiveFilters}
					<p class="text-base font-semibold text-white">Nenhum filme encontrado</p>
					<p class="mt-1 text-sm text-slate-400">
						Tente ajustar o termo de busca ou o status selecionado.
					</p>
					<a
						href={resolve('/')}
						class="mt-4 inline-block rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
					>
						Limpar filtros
					</a>
				{/if}
			</div>
		{:else}
			<section
				aria-label="Lista de filmes"
				class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
			>
				{#each data.movies as item (item.id)}
					<MovieCard
						movie={item}
						statuses={data.statuses}
						confirmRemoveUrl={buildCurrentUrl({ confirmRemove: item.id })}
						onRequestRemove={(target: UserMovieItem) => {
							movieToRemove = { id: target.id, title: target.title };
						}}
					/>
				{/each}
			</section>
		{/if}

		<Pagination page={data.page} totalPages={data.totalPages} filters={data.filters} />
	</main>

	<SearchModal
		open={searchModalOpen}
		statuses={data.statuses}
		onClose={() => {
			searchModalOpen = false;
		}}
	/>

	<ShortcutsModal
		open={shortcutsModalOpen}
		onClose={() => {
			shortcutsModalOpen = false;
		}}
	/>

	<ConfirmDeleteModal
		movie={movieToRemove}
		onCancel={() => {
			movieToRemove = null;
		}}
		onRemoved={() => {
			movieToRemove = null;
		}}
	/>
</div>

<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import type { UserSummary } from '#lib/types.ts';

	let {
		user,
		onOpenSearch,
		onOpenShortcuts
	}: {
		user: UserSummary;
		onOpenSearch: () => void;
		onOpenShortcuts: () => void;
	} = $props();

	let avatarFailed = $state(false);

	let initials = $derived.by(() => {
		const parts = user.name.trim().split(/\s+/).filter(Boolean);
		if (parts.length === 0) return '?';
		if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
		return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
	});
</script>

<header class="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
	<div class="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
		<a
			href={resolve('/')}
			class="flex items-center gap-2.5 text-lg font-bold tracking-tight text-white transition hover:text-amber-300"
		>
			<span
				class="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-xl ring-1 ring-amber-400/30"
				aria-hidden="true"
			>
				🎬
			</span>
			<span>PedroMovieList</span>
		</a>

		<div class="flex items-center gap-2 sm:gap-3">
			<button
				type="button"
				onclick={onOpenSearch}
				class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
			>
				<span aria-hidden="true">+</span>
				<span>Adicionar <span class="hidden sm:inline">filme</span></span>
			</button>

			<button
				type="button"
				onclick={onOpenShortcuts}
				title="Atalhos de teclado (?)"
				aria-label="Atalhos de teclado"
				class="cursor-pointer rounded-xl border border-slate-800 bg-slate-900 p-2 text-slate-300 transition hover:border-slate-700 hover:bg-slate-800 hover:text-white"
			>
				<svg
					class="h-5 w-5"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="1.75"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<rect x="2" y="6" width="20" height="12" rx="2" />
					<path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M10 14h4" />
				</svg>
			</button>

			<div
				class="flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900/80 py-1 pr-3 pl-1"
			>
				{#if user.image && !avatarFailed}
					<img
						src={user.image}
						alt={user.name}
						referrerpolicy="no-referrer"
						onerror={() => {
							avatarFailed = true;
						}}
						class="h-7 w-7 rounded-full object-cover"
					/>
				{:else}
					<span
						class="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-xs font-semibold text-amber-300"
						aria-hidden="true"
					>
						{initials}
					</span>
				{/if}
				<span class="hidden max-w-36 truncate text-sm font-medium text-slate-200 sm:inline">
					{user.name}
				</span>
			</div>

			<form method="post" action="?/signOut" use:enhance>
				<button
					type="submit"
					class="cursor-pointer rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm font-medium text-slate-300 transition hover:border-slate-700 hover:bg-slate-800 hover:text-white"
				>
					Sair
				</button>
			</form>
		</div>
	</div>
</header>

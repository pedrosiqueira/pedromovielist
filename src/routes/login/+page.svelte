<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData } from './$types';

	let { form }: { form: ActionData } = $props();
</script>

<svelte:head>
	<title>Entrar — PedroMovieList</title>
</svelte:head>

<main class="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-12">
	<div
		class="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl shadow-black/60"
	>
		<div class="mb-6 text-center">
			<div
				class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-3xl ring-1 ring-amber-400/30"
				aria-hidden="true"
			>
				🎬
			</div>
			<h1 class="text-2xl font-bold tracking-tight text-white">PedroMovieList</h1>
			<p class="mt-2 text-sm text-slate-400">
				Sua lista pessoal de filmes com notas do TMDB, IMDb, Metacritic e Rotten Tomatoes.
			</p>
		</div>

		{#if form?.message}
			<div
				class="mb-4 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
				role="alert"
			>
				{form.message}
			</div>
		{/if}

		<form method="post" action="?/signInGoogle" use:enhance>
			<button
				type="submit"
				class="flex w-full cursor-pointer items-center justify-center gap-3 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-slate-900 shadow-sm transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
			>
				<svg class="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
					<path
						fill="#4285F4"
						d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
					/>
					<path
						fill="#34A853"
						d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
					/>
					<path
						fill="#FBBC05"
						d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
					/>
					<path
						fill="#EA4335"
						d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
					/>
				</svg>
				Entrar com Google
			</button>
		</form>

		<p class="mt-6 text-center text-xs text-slate-500">
			Acesso exclusivo com conta Google. Cada usuário gerencia sua própria lista privada.
		</p>
	</div>
</main>

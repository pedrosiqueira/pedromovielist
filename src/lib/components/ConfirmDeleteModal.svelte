<script lang="ts">
	import { enhance } from '$app/forms';

	let {
		movie,
		onCancel,
		onRemoved
	}: {
		movie: { id: number; title: string } | null;
		onCancel: () => void;
		onRemoved: () => void;
	} = $props();

	let submitting = $state(false);
</script>

{#if movie}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
		role="dialog"
		aria-modal="true"
		aria-label="Confirmar remoção"
	>
		<button
			type="button"
			aria-label="Cancelar"
			onclick={onCancel}
			class="fixed inset-0 cursor-default bg-transparent"
			tabindex={-1}
		></button>

		<div
			class="relative z-10 w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
		>
			<h2 class="text-lg font-bold text-white">Remover filme da lista?</h2>
			<p class="mt-2 text-sm text-slate-300">
				Tem certeza que deseja remover <span class="font-semibold text-white">{movie.title}</span> da
				sua lista?
			</p>

			<div class="mt-6 flex justify-end gap-2">
				<button
					type="button"
					disabled={submitting}
					onclick={onCancel}
					class="cursor-pointer rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
				>
					Cancelar
				</button>

				<form
					method="post"
					action="?/removeMovie"
					use:enhance={() => {
						submitting = true;
						return async ({ result, update }) => {
							try {
								await update({ reset: false });
								if (result.type === 'success') {
									onRemoved();
								}
							} finally {
								submitting = false;
							}
						};
					}}
				>
					<input type="hidden" name="movieId" value={movie.id} />
					<button
						type="submit"
						disabled={submitting}
						class="cursor-pointer rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
					>
						{submitting ? 'Removendo...' : 'Remover'}
					</button>
				</form>
			</div>
		</div>
	</div>
{/if}

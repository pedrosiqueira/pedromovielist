<script lang="ts">
	let {
		open,
		onClose
	}: {
		open: boolean;
		onClose: () => void;
	} = $props();
</script>

{#if open}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
		role="dialog"
		aria-modal="true"
		aria-label="Atalhos de teclado"
	>
		<button
			type="button"
			aria-label="Fechar atalhos"
			onclick={onClose}
			class="fixed inset-0 cursor-default bg-transparent"
			tabindex={-1}
		></button>

		<div
			class="relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
		>
			<div class="flex items-center justify-between border-b border-slate-800 px-5 py-4">
				<h2 class="text-lg font-bold text-white">Atalhos de teclado</h2>
				<button
					type="button"
					onclick={onClose}
					aria-label="Fechar"
					class="cursor-pointer rounded-lg px-2.5 py-1 text-sm font-medium text-slate-400 transition hover:bg-slate-800 hover:text-white"
				>
					✕
				</button>
			</div>

			<div class="divide-y divide-slate-800/80 px-5 py-2">
				<div class="flex items-center justify-between gap-4 py-3">
					<span class="text-sm text-slate-200">Focar o campo de busca na lista</span>
					<div
						class="flex shrink-0 flex-wrap items-center justify-end gap-1.5 text-xs text-slate-400"
					>
						<kbd
							class="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-amber-300"
						>
							/
						</kbd>
						<span>ou</span>
						<span class="inline-flex items-center gap-1">
							<kbd
								class="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-amber-300"
							>
								Ctrl
							</kbd>
							<span>+</span>
							<kbd
								class="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-amber-300"
							>
								K
							</kbd>
						</span>
						<span>/</span>
						<span class="inline-flex items-center gap-1">
							<kbd
								class="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-amber-300"
							>
								Cmd
							</kbd>
							<span>+</span>
							<kbd
								class="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-amber-300"
							>
								K
							</kbd>
						</span>
					</div>
				</div>

				<div class="flex items-center justify-between gap-4 py-3">
					<span class="text-sm text-slate-200">Executar a busca (com o campo focado)</span>
					<kbd
						class="shrink-0 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-amber-300"
					>
						Enter
					</kbd>
				</div>

				<div class="flex items-center justify-between gap-4 py-3">
					<span class="text-sm text-slate-200">Abrir &ldquo;Adicionar filmes&rdquo;</span>
					<kbd
						class="shrink-0 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-amber-300"
					>
						A
					</kbd>
				</div>

				<div class="flex items-center justify-between gap-4 py-3">
					<span class="text-sm text-slate-200">Fechar janelas ou limpar a busca</span>
					<kbd
						class="shrink-0 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-amber-300"
					>
						Esc
					</kbd>
				</div>

				<div class="flex items-center justify-between gap-4 py-3">
					<span class="text-sm text-slate-200">Abrir ou fechar esta tabela de atalhos</span>
					<kbd
						class="shrink-0 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-amber-300"
					>
						?
					</kbd>
				</div>
			</div>

			<div class="border-t border-slate-800/80 bg-slate-950/40 px-5 py-3 text-right">
				<button
					type="button"
					onclick={onClose}
					class="cursor-pointer rounded-xl border border-slate-700 bg-slate-800 px-4 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
				>
					Fechar
				</button>
			</div>
		</div>
	</div>
{/if}

import fs from 'node:fs';
import path from 'node:path';
import { isValidStatusId, type StatusId } from '../../src/lib/statuses.ts';

export type SyncAction = 'ADICIONAR' | 'ATUALIZAR_STATUS' | 'REMOVER' | 'MANTER_SITE' | 'IGNORAR';

export type DiffType =
	| 'SO_NA_PASTA'
	| 'DUPLICADO_NAS_PASTAS'
	| 'STATUS_DIFERENTE'
	| 'SO_NO_SITE'
	| 'PASTA_FORA_DO_PADRAO'
	| 'NAO_FILME';

export interface PlanRow {
	acao: SyncAction;
	status_proposto_id: StatusId | '';
	status_proposto: string;
	tipo_diferenca: DiffType;
	tmdb_id: number | '';
	ano: number | '';
	titulo_pt: string;
	titulo_original: string;
	status_atual_site_id: StatusId | '';
	status_atual_site: string;
	pasta: string;
	nome_pasta: string;
	observacao: string;
}

export interface ParsedPlanRow {
	lineNumber: number;
	acao: SyncAction;
	statusPropostoId: StatusId | null;
	statusProposto: string;
	tipoDiferenca: string;
	tmdbId: number | null;
	ano: number | null;
	tituloPt: string;
	tituloOriginal: string;
	statusAtualSiteId: StatusId | null;
	statusAtualSite: string;
	pasta: string;
	nomePasta: string;
	observacao: string;
}

export interface ValidateTsvResult {
	rows: ParsedPlanRow[];
	errors: string[];
}

export const TSV_COLUMNS: readonly (keyof PlanRow)[] = [
	'acao',
	'status_proposto_id',
	'status_proposto',
	'tipo_diferenca',
	'tmdb_id',
	'ano',
	'titulo_pt',
	'titulo_original',
	'status_atual_site_id',
	'status_atual_site',
	'pasta',
	'nome_pasta',
	'observacao'
];

const VALID_ACTIONS = new Set<string>([
	'ADICIONAR',
	'ATUALIZAR_STATUS',
	'REMOVER',
	'MANTER_SITE',
	'IGNORAR'
]);

const MUTATING_ACTIONS = new Set<SyncAction>(['ADICIONAR', 'ATUALIZAR_STATUS', 'REMOVER']);

function sanitizeCell(value: unknown): string {
	if (value === null || value === undefined || typeof value === 'object') return '';
	if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
		return String(value)
			.replace(/[\t\r\n]+/g, ' ')
			.trim();
	}
	return '';
}

function parsePositiveInt(raw: string): number | null {
	const trimmed = raw.trim();
	if (!trimmed || !/^\d+$/.test(trimmed)) return null;
	const parsed = Number.parseInt(trimmed, 10);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function writePlanTsv(filePath: string, rows: PlanRow[]): void {
	const resolved = path.resolve(filePath);
	const parentDir = path.dirname(resolved);
	fs.mkdirSync(parentDir, { recursive: true });

	const lines: string[] = [TSV_COLUMNS.join('\t')];
	for (const row of rows) {
		lines.push(TSV_COLUMNS.map((col) => sanitizeCell(row[col])).join('\t'));
	}

	fs.writeFileSync(resolved, `\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

export function readAndValidatePlanTsv(filePath: string): ValidateTsvResult {
	const resolved = path.resolve(filePath);
	if (!fs.existsSync(resolved)) {
		return { rows: [], errors: [`Arquivo TSV não encontrado: "${resolved}"`] };
	}

	const rawContent = fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '');
	const rawLines = rawContent.split(/\r?\n/);

	const headerIndex = rawLines.findIndex((line) => line.trim().length > 0);
	if (headerIndex === -1) {
		return { rows: [], errors: ['Arquivo TSV está vazio.'] };
	}

	const headers = rawLines[headerIndex].split('\t').map((h) => h.trim());
	const colIndex = new Map<string, number>();
	for (let i = 0; i < headers.length; i++) {
		if (headers[i]) {
			colIndex.set(headers[i], i);
		}
	}

	const requiredCols = ['acao', 'tmdb_id', 'status_proposto_id'];
	const missingCols = requiredCols.filter((col) => !colIndex.has(col));
	if (missingCols.length > 0) {
		return {
			rows: [],
			errors: [`Colunas obrigatórias ausentes no cabeçalho: ${missingCols.join(', ')}`]
		};
	}

	const getCell = (cells: string[], colName: string): string => {
		const idx = colIndex.get(colName);
		if (idx === undefined) return '';
		return (cells[idx] ?? '').trim();
	};

	const rows: ParsedPlanRow[] = [];
	const errors: string[] = [];
	const actionableLinesByTmdbId = new Map<number, number[]>();

	for (let i = headerIndex + 1; i < rawLines.length; i++) {
		const line = rawLines[i];
		if (!line || line.trim().length === 0) continue;

		const lineNumber = i + 1;
		const cells = line.split('\t');

		const rawAction = getCell(cells, 'acao').toUpperCase();
		const acaoRaw = rawAction === '' ? 'IGNORAR' : rawAction;
		if (!VALID_ACTIONS.has(acaoRaw)) {
			errors.push(`Linha ${lineNumber}: ação inválida "${rawAction}".`);
			continue;
		}
		const acao = acaoRaw as SyncAction;

		const rawTmdbId = getCell(cells, 'tmdb_id');
		const tmdbId = parsePositiveInt(rawTmdbId);
		if (rawTmdbId !== '' && tmdbId === null) {
			errors.push(`Linha ${lineNumber}: tmdb_id inválido "${rawTmdbId}".`);
		}

		const rawStatusProp = getCell(cells, 'status_proposto_id');
		const parsedStatusProp = parsePositiveInt(rawStatusProp);
		const statusPropostoId =
			parsedStatusProp !== null && isValidStatusId(parsedStatusProp) ? parsedStatusProp : null;
		if (rawStatusProp !== '' && statusPropostoId === null) {
			errors.push(
				`Linha ${lineNumber}: status_proposto_id inválido "${rawStatusProp}" (use 1, 2, 3 ou 4).`
			);
		}

		const rawStatusSite = getCell(cells, 'status_atual_site_id');
		const parsedStatusSite = parsePositiveInt(rawStatusSite);
		const statusAtualSiteId =
			parsedStatusSite !== null && isValidStatusId(parsedStatusSite) ? parsedStatusSite : null;

		const rawAno = getCell(cells, 'ano');
		const ano = parsePositiveInt(rawAno);

		if (acao === 'ADICIONAR' || acao === 'ATUALIZAR_STATUS') {
			if (tmdbId === null) {
				errors.push(`Linha ${lineNumber}: ação ${acao} exige tmdb_id numérico positivo.`);
			}
			if (statusPropostoId === null) {
				errors.push(
					`Linha ${lineNumber}: ação ${acao} exige status_proposto_id válido (1, 2, 3 ou 4).`
				);
			}
		} else if (acao === 'REMOVER') {
			if (tmdbId === null) {
				errors.push(`Linha ${lineNumber}: ação REMOVER exige tmdb_id numérico positivo.`);
			}
		}

		if (MUTATING_ACTIONS.has(acao) && tmdbId !== null) {
			const existing = actionableLinesByTmdbId.get(tmdbId) ?? [];
			existing.push(lineNumber);
			actionableLinesByTmdbId.set(tmdbId, existing);
		}

		rows.push({
			lineNumber,
			acao,
			statusPropostoId,
			statusProposto: getCell(cells, 'status_proposto'),
			tipoDiferenca: getCell(cells, 'tipo_diferenca'),
			tmdbId,
			ano,
			tituloPt: getCell(cells, 'titulo_pt'),
			tituloOriginal: getCell(cells, 'titulo_original'),
			statusAtualSiteId,
			statusAtualSite: getCell(cells, 'status_atual_site'),
			pasta: getCell(cells, 'pasta'),
			nomePasta: getCell(cells, 'nome_pasta'),
			observacao: getCell(cells, 'observacao')
		});
	}

	for (const [tmdbId, lineNumbers] of actionableLinesByTmdbId.entries()) {
		if (lineNumbers.length > 1) {
			errors.push(
				`tmdb_id ${tmdbId} possui múltiplas ações conflitantes nas linhas ${lineNumbers.join(', ')}.`
			);
		}
	}

	return { rows, errors };
}

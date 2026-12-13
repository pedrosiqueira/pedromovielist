import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { normalizeSearchText } from '../src/lib/movie-format.ts';
import * as schema from '../src/lib/server/db/schema.ts';
import { seedStatuses } from '../src/lib/server/db/seed.ts';
import { createTmdbClient } from '../src/lib/server/tmdb.ts';
import { fetchOmdbRatings } from '../src/lib/server/omdb.ts';
import { isValidStatusId, type StatusId } from '../src/lib/statuses.ts';

type BackupRow = Record<string, unknown>;

interface ImportFailure {
	index: number;
	imdbId: string | null;
	reason: string;
	raw: BackupRow;
}

const CONCURRENCY = 4;

function printUsage(): void {
	console.error('Uso: pnpm db:import <backup.csv|backup.json> <email> [--overwrite]');
}

function getField(row: BackupRow, candidates: string[]): unknown {
	const entries = Object.entries(row);
	for (const candidate of candidates) {
		if (candidate in row && row[candidate] !== undefined && row[candidate] !== null) {
			return row[candidate];
		}
		const lowerCandidate = candidate.toLowerCase();
		const matched = entries.find(([key]) => key.trim().toLowerCase() === lowerCandidate);
		if (matched && matched[1] !== undefined && matched[1] !== null) {
			return matched[1];
		}
	}
	return undefined;
}

function asString(value: unknown): string {
	if (typeof value === 'string') return value.trim();
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	return '';
}

function extractImdbId(row: BackupRow): string | null {
	const raw = getField(row, ['imdb_id', 'imdbId', 'imdb', 'imdb_url', 'url', 'tconst', 'id']);
	const str = asString(raw);
	if (!str) return null;
	const match = str.match(/tt\d+/i);
	return match ? match[0].toLowerCase() : null;
}

function parseStatusId(row: BackupRow): { statusId?: StatusId; reason?: string } {
	const raw = getField(row, ['status_id', 'statusId', 'status', 'category', 'list']);
	if (typeof raw === 'number' && Number.isInteger(raw) && isValidStatusId(raw)) {
		return { statusId: raw };
	}

	const str = asString(raw);
	if (!str) {
		return { reason: 'Status ausente.' };
	}

	const numeric = Number.parseInt(str, 10);
	if (String(numeric) === str && isValidStatusId(numeric)) {
		return { statusId: numeric };
	}

	const norm = normalizeSearchText(str);
	if (norm.includes('nao consegui assistir')) {
		return { reason: `Status fora do escopo: "${str}"` };
	}
	if (
		norm === 'para assistir' ||
		norm === 'quero assistir' ||
		norm === 'to watch' ||
		norm === 'watchlist' ||
		norm === 'want to watch'
	) {
		return { statusId: 1 };
	}
	if (norm === 'para baixar' || norm === 'to download' || norm === 'download') {
		return { statusId: 2 };
	}
	if (
		norm === 'assistiria de novo' ||
		norm === 'would watch again' ||
		norm === 'rewatch' ||
		norm === 'assistiria novamente'
	) {
		return { statusId: 3 };
	}
	if (norm === 'assistido' || norm === 'watched' || norm === 'seen') {
		return { statusId: 4 };
	}

	return { reason: `Status desconhecido: "${str}"` };
}

function parseDateField(row: BackupRow, candidates: string[]): Date | null {
	const raw = getField(row, candidates);
	if (raw === undefined) return null;

	if (typeof raw === 'number' && Number.isFinite(raw)) {
		const ms = raw < 1e12 ? raw * 1000 : raw;
		const d = new Date(ms);
		return Number.isNaN(d.getTime()) ? null : d;
	}

	const str = asString(raw);
	if (!str) return null;

	if (/^\d+$/.test(str)) {
		const num = Number(str);
		const ms = num < 1e12 ? num * 1000 : num;
		const d = new Date(ms);
		return Number.isNaN(d.getTime()) ? null : d;
	}

	const brMatch = str.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
	if (brMatch) {
		const day = Number(brMatch[1]);
		const month = Number(brMatch[2]) - 1;
		const year = Number(brMatch[3]);
		const hour = Number(brMatch[4] ?? 0);
		const minute = Number(brMatch[5] ?? 0);
		const second = Number(brMatch[6] ?? 0);
		const d = new Date(year, month, day, hour, minute, second);
		return Number.isNaN(d.getTime()) ? null : d;
	}

	const parsed = new Date(str);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseCsvRows(content: string): BackupRow[] {
	const text = content.replace(/^\uFEFF/, '');
	const rows: string[][] = [];
	let currentRow: string[] = [];
	let currentField = '';
	let inQuotes = false;

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		const next = text[i + 1];

		if (inQuotes) {
			if (ch === '"' && next === '"') {
				currentField += '"';
				i++;
			} else if (ch === '"') {
				inQuotes = false;
			} else {
				currentField += ch;
			}
			continue;
		}

		if (ch === '"') {
			inQuotes = true;
		} else if (ch === ',') {
			currentRow.push(currentField);
			currentField = '';
		} else if (ch === '\r' && next === '\n') {
			currentRow.push(currentField);
			rows.push(currentRow);
			currentRow = [];
			currentField = '';
			i++;
		} else if (ch === '\n' || ch === '\r') {
			currentRow.push(currentField);
			rows.push(currentRow);
			currentRow = [];
			currentField = '';
		} else {
			currentField += ch;
		}
	}

	if (currentField.length > 0 || currentRow.length > 0) {
		currentRow.push(currentField);
		rows.push(currentRow);
	}

	const nonEmptyRows = rows.filter((r) => r.some((cell) => cell.trim() !== ''));
	if (nonEmptyRows.length === 0) return [];

	const headers = nonEmptyRows[0].map((h) => h.trim());
	const objects: BackupRow[] = [];

	for (let r = 1; r < nonEmptyRows.length; r++) {
		const cells = nonEmptyRows[r];
		const obj: BackupRow = {};
		for (let c = 0; c < headers.length; c++) {
			const header = headers[c];
			if (header) {
				obj[header] = cells[c] ?? '';
			}
		}
		objects.push(obj);
	}

	return objects;
}

async function loadBackupRows(filePath: string): Promise<BackupRow[]> {
	const resolved = path.resolve(filePath);
	const rawText = await readFile(resolved, 'utf8');
	const ext = path.extname(resolved).toLowerCase();

	if (ext === '.json') {
		const parsed: unknown = JSON.parse(rawText.replace(/^\uFEFF/, ''));
		if (Array.isArray(parsed)) {
			return parsed.filter((item): item is BackupRow => typeof item === 'object' && item !== null);
		}
		if (typeof parsed === 'object' && parsed !== null) {
			const container = parsed as Record<string, unknown>;
			const list = container.movies ?? container.data ?? container.items;
			if (Array.isArray(list)) {
				return list.filter((item): item is BackupRow => typeof item === 'object' && item !== null);
			}
		}
		throw new Error('Formato JSON inválido: esperado um array de filmes.');
	}

	if (ext === '.csv') {
		return parseCsvRows(rawText);
	}

	throw new Error(`Extensão não suportada "${ext}". Use .csv ou .json.`);
}

async function main(): Promise<void> {
	const rawArgs = process.argv.slice(2);
	const overwrite = rawArgs.includes('--overwrite');
	const positional = rawArgs.filter((arg) => !arg.startsWith('--'));
	const [filePath, email] = positional;
	if (!filePath || !email) {
		printUsage();
		process.exitCode = 1;
		return;
	}

	const databaseUrl = process.env.DATABASE_URL;
	const databaseAuthToken = process.env.DATABASE_AUTH_TOKEN;
	const tmdbApiKey = process.env.TMDB_API_KEY;
	const omdbApiKey = process.env.OMDB_API_KEY;

	if (!databaseUrl) {
		throw new Error('DATABASE_URL não configurada no ambiente.');
	}
	if (!databaseUrl.startsWith('file:') && !databaseAuthToken) {
		throw new Error('DATABASE_AUTH_TOKEN é obrigatória para banco Turso remoto.');
	}
	if (!tmdbApiKey) {
		throw new Error('TMDB_API_KEY não configurada no ambiente.');
	}

	const client = createClient(
		databaseAuthToken ? { url: databaseUrl, authToken: databaseAuthToken } : { url: databaseUrl }
	);
	const db = drizzle(client, { schema });
	const tmdb = createTmdbClient(tmdbApiKey);

	await seedStatuses(db);

	const normalizedEmail = email.trim().toLowerCase();
	const foundUsers = await db
		.select({ id: schema.user.id, email: schema.user.email, name: schema.user.name })
		.from(schema.user)
		.where(sql`lower(${schema.user.email}) = ${normalizedEmail}`)
		.limit(1);

	const targetUser = foundUsers[0];
	if (!targetUser) {
		console.error(
			`Usuário "${email}" não encontrado. O usuário precisa fazer login com Google pelo menos uma vez antes da importação.`
		);
		process.exitCode = 1;
		return;
	}

	const rows = await loadBackupRows(filePath);
	console.log(`Iniciando importação de ${rows.length} registros para ${targetUser.email}...`);

	let importedCount = 0;
	let skippedExistingCount = 0;
	let processedCount = 0;
	const failures: ImportFailure[] = [];
	let nextIndex = 0;

	async function processOne(index: number, row: BackupRow): Promise<void> {
		const imdbId = extractImdbId(row);
		if (!imdbId) {
			failures.push({ index, imdbId: null, reason: 'IMDb ID ausente ou inválido.', raw: row });
			return;
		}

		const statusResult = parseStatusId(row);
		if (!statusResult.statusId) {
			failures.push({
				index,
				imdbId,
				reason: statusResult.reason ?? 'Status inválido.',
				raw: row
			});
			return;
		}

		try {
			const match = await tmdb.findMovieByImdbId(imdbId);
			if (!match) {
				failures.push({
					index,
					imdbId,
					reason: 'Filme não encontrado no TMDB via /find.',
					raw: row
				});
				return;
			}

			const cached = await db.query.movie.findFirst({
				where: eq(schema.movie.id, match.id)
			});

			if (!cached) {
				const details = await tmdb.getMovieDetails(match.id);
				const omdb = await fetchOmdbRatings(details.imdbId ?? imdbId, omdbApiKey);

				await db
					.insert(schema.movie)
					.values({
						id: details.id,
						imdbId: details.imdbId ?? imdbId,
						title: details.title,
						originalTitle: details.originalTitle,
						searchText: details.searchText,
						year: details.year,
						overview: details.overview,
						posterPath: details.posterPath,
						runtime: details.runtime,
						genres: details.genres,
						ageRating: details.ageRating,
						tmdbRating: details.tmdbRating,
						imdbRating: omdb?.imdbRating ?? null,
						metascore: omdb?.metascore ?? null,
						tomatometer: omdb?.tomatometer ?? null,
						ratingsUpdatedAt: new Date()
					})
					.onConflictDoNothing();
			}

			const createdAt =
				parseDateField(row, ['created_at', 'createdAt', 'added_at', 'addedAt', 'date', 'data']) ??
				new Date();
			const updatedAt = parseDateField(row, ['updated_at', 'updatedAt']) ?? createdAt;

			if (overwrite) {
				await db
					.insert(schema.userMovie)
					.values({
						userId: targetUser.id,
						movieId: match.id,
						statusId: statusResult.statusId,
						createdAt,
						updatedAt
					})
					.onConflictDoUpdate({
						target: [schema.userMovie.userId, schema.userMovie.movieId],
						set: {
							statusId: statusResult.statusId,
							createdAt,
							updatedAt
						}
					});
				importedCount++;
			} else {
				const insertResult = await db
					.insert(schema.userMovie)
					.values({
						userId: targetUser.id,
						movieId: match.id,
						statusId: statusResult.statusId,
						createdAt,
						updatedAt
					})
					.onConflictDoNothing();

				if (insertResult.rowsAffected > 0) {
					importedCount++;
				} else {
					skippedExistingCount++;
				}
			}
		} catch (err) {
			const reason = err instanceof Error ? err.message : String(err);
			failures.push({ index, imdbId, reason, raw: row });
		}
	}

	async function worker(): Promise<void> {
		while (nextIndex < rows.length) {
			const current = nextIndex++;
			await processOne(current, rows[current]);
			processedCount++;
			if (processedCount % 50 === 0 || processedCount === rows.length) {
				console.log(`Progresso: ${processedCount}/${rows.length}...`);
			}
		}
	}

	await Promise.all(
		Array.from({ length: Math.min(CONCURRENCY, Math.max(rows.length, 1)) }, () => worker())
	);

	if (failures.length > 0) {
		await writeFile('import-failures.json', JSON.stringify(failures, null, 2), 'utf8');
	}

	console.log('--- Resumo da importação ---');
	console.log(`Importados: ${importedCount}`);
	console.log(`Já existentes (ignorados): ${skippedExistingCount}`);
	console.log(`Falhas: ${failures.length}`);
	if (failures.length > 0) {
		console.log('Detalhes das falhas gravados em import-failures.json');
	}
}

void main().catch((err) => {
	console.error('Erro fatal na importação:', err);
	process.exitCode = 1;
});

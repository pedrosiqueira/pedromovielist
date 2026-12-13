/**
 * Sincroniza pastas locais de filmes com a lista de filmes no banco (Turso/Vercel ou SQLite local).
 *
 * Como usar:
 *   # 1. Gerar um plano TSV comparando as pastas locais com o banco (padrão: produção)
 *   pnpm sync:plan "E:/" "D:/Films" --out=sync-plan.tsv
 *
 *   # 2. Revisar sync-plan.tsv e simular a aplicação sem gravar no banco
 *   pnpm sync:apply sync-plan.tsv --dry-run
 *
 *   # 3. Aplicar o plano revisado no banco
 *   pnpm sync:apply sync-plan.tsv
 *
 *   # Ou rodar diretamente com node
 *   node scripts/sync-movies.ts plan "E:/" --local
 *
 * Opções úteis:
 *   --out=<arquivo.tsv>     Arquivo TSV de saída do plan (padrão: sync-plan.tsv)
 *   --status=<1|2|3|4>      Força o status das pastas escaneadas
 *   --no-recursive          Escaneia apenas 1 nível dentro da(s) pasta(s) informada(s)
 *   --no-check-missing      Não lista filmes SO_NO_SITE ausentes das pastas
 *   --prod / --local        Alvo do banco (padrão: --prod via Turso/Vercel; --local usa .env)
 *   --user=<email-ou-id>    Usuário alvo (auto-detectado se apenas 1 usuário tiver filmes)
 *   --dry-run               Simula o apply sem gravar alterações no banco
 *
 * Status:
 *   1 = Por assistir | 2 = Por obter | 3 = Assistiria novamente | 4 = Assistido
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { and, count, eq } from 'drizzle-orm';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { fetchOmdbRatings } from '../src/lib/server/omdb.ts';
import { createTmdbClient, type TmdbSearchResult } from '../src/lib/server/tmdb.ts';
import * as schema from '../src/lib/server/db/schema.ts';
import { seedStatuses } from '../src/lib/server/db/seed.ts';
import { DEFAULT_STATUSES, isValidStatusId, type StatusId } from '../src/lib/statuses.ts';
import { normalizeText, scanMoviePaths, type ScannedMovie } from './sync/scanner.ts';
import { readAndValidatePlanTsv, writePlanTsv, type DiffType, type PlanRow } from './sync/tsv.ts';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const LOCAL_ENV_PATH = path.join(PROJECT_ROOT, '.env');
const MOVIE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const STATUS_NAMES: Record<StatusId, string> = {
	1: DEFAULT_STATUSES[0].name,
	2: DEFAULT_STATUSES[1].name,
	3: DEFAULT_STATUSES[2].name,
	4: DEFAULT_STATUSES[3].name
};

interface DbMovieRow {
	id: number;
	imdbId: string | null;
	title: string;
	originalTitle: string;
	year: number | null;
	statusId: StatusId;
}

interface EnvContext {
	db: LibSQLDatabase<typeof schema>;
	targetLabel: string;
	tmdbApiKey: string;
	omdbApiKey: string;
	close: () => void;
}

interface TargetUser {
	id: string;
	name: string;
	email: string;
}

interface ParsedCliArgs {
	command: 'plan' | 'apply' | 'help';
	positionals: string[];
	outPath: string;
	forcedStatusId: StatusId | null;
	recursive: boolean;
	checkMissing: boolean;
	useLocal: boolean;
	dryRun: boolean;
	userSelector: string | null;
}

function printHelp(): void {
	console.log(`Uso:
  pnpm sync:plan <pasta1> [pasta2 ...] [opções]
  pnpm sync:apply [arquivo.tsv] [opções]

Opções de plan:
  --out=<arquivo.tsv>     Arquivo TSV de saída (padrão: sync-plan.tsv)
  --status=<1|2|3|4>      Força o status das pastas escaneadas (sobrescreve inferência pelo nome)
  --no-recursive          Escaneia apenas 1 nível dentro da(s) pasta(s) informada(s)
  --no-check-missing      Não lista filmes SO_NO_SITE ausentes das pastas
  --prod / --local        Alvo do banco (padrão: --prod via Turso/Vercel; --local usa .env)
  --user=<email-ou-id>    Usuário alvo (auto-detectado se apenas 1 usuário tiver filmes)

Opções de apply:
  --dry-run               Mostra exatamente o que seria alterado sem gravar no banco
  --prod / --local        Alvo do banco (padrão: --prod)
  --user=<email-ou-id>    Usuário alvo

Status:
  1 = Por assistir | 2 = Por obter | 3 = Assistiria novamente | 4 = Assistido`);
}

function parseStatusOption(raw: string): StatusId {
	const parsed = Number.parseInt(raw.trim(), 10);
	if (!Number.isInteger(parsed) || !isValidStatusId(parsed)) {
		throw new Error(`Status inválido "${raw}". Use 1, 2, 3 ou 4.`);
	}
	return parsed;
}

function parseCliArgs(argv: string[]): ParsedCliArgs {
	const args = argv.slice(2);
	if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
		return {
			command: 'help',
			positionals: [],
			outPath: 'sync-plan.tsv',
			forcedStatusId: null,
			recursive: true,
			checkMissing: true,
			useLocal: false,
			dryRun: false,
			userSelector: null
		};
	}

	const first = args[0].toLowerCase();
	if (first !== 'plan' && first !== 'apply') {
		throw new Error(`Subcomando desconhecido "${args[0]}". Use "plan" ou "apply".`);
	}

	const result: ParsedCliArgs = {
		command: first,
		positionals: [],
		outPath: 'sync-plan.tsv',
		forcedStatusId: null,
		recursive: true,
		checkMissing: true,
		useLocal: false,
		dryRun: false,
		userSelector: null
	};

	for (let i = 1; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--help' || arg === '-h') {
			result.command = 'help';
			return result;
		}
		if (arg === '--no-recursive') {
			result.recursive = false;
			continue;
		}
		if (arg === '--no-check-missing') {
			result.checkMissing = false;
			continue;
		}
		if (arg === '--local') {
			result.useLocal = true;
			continue;
		}
		if (arg === '--prod') {
			result.useLocal = false;
			continue;
		}
		if (arg === '--dry-run') {
			result.dryRun = true;
			continue;
		}
		if (arg.startsWith('--out=')) {
			result.outPath = arg.slice('--out='.length);
			continue;
		}
		if (arg === '--out' && i + 1 < args.length) {
			result.outPath = args[++i];
			continue;
		}
		if (arg.startsWith('--status=')) {
			result.forcedStatusId = parseStatusOption(arg.slice('--status='.length));
			continue;
		}
		if (arg === '--status' && i + 1 < args.length) {
			result.forcedStatusId = parseStatusOption(args[++i]);
			continue;
		}
		if (arg.startsWith('--user=')) {
			result.userSelector = arg.slice('--user='.length).trim() || null;
			continue;
		}
		if (arg === '--user' && i + 1 < args.length) {
			result.userSelector = args[++i].trim() || null;
			continue;
		}
		if (arg.startsWith('-')) {
			throw new Error(`Opção desconhecida: "${arg}". Use --help para ver as opções.`);
		}
		result.positionals.push(arg);
	}

	return result;
}

function parseEnvFile(filePath: string): Record<string, string> {
	if (!fs.existsSync(filePath)) return {};
	const raw = fs.readFileSync(filePath, 'utf8');
	const vars: Record<string, string> = {};
	for (const line of raw.split(/\r?\n/)) {
		const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
		if (m) {
			vars[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
		}
	}
	return vars;
}

function pullProductionEnv(): Record<string, string> {
	const tmpFile = path.join(
		os.tmpdir(),
		`pml_sync_env_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.env`
	);
	try {
		const vercelArgs = ['env', 'pull', tmpFile, '--environment=production', '--yes'];
		if (process.platform === 'win32') {
			execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'vercel', ...vercelArgs], {
				cwd: PROJECT_ROOT,
				stdio: ['ignore', 'ignore', 'pipe']
			});
		} else {
			execFileSync('vercel', vercelArgs, {
				cwd: PROJECT_ROOT,
				stdio: ['ignore', 'ignore', 'pipe']
			});
		}
		return parseEnvFile(tmpFile);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(
			`Falha ao obter variáveis de produção via "vercel env pull". Verifique "vercel whoami" ou use --local. Detalhe: ${msg}`,
			{ cause: err }
		);
	} finally {
		fs.rmSync(tmpFile, { force: true });
	}
}

function createEnvContext(useLocal: boolean): EnvContext {
	const localVars = parseEnvFile(LOCAL_ENV_PATH);

	let dbUrl: string;
	let dbAuthToken: string | undefined;
	let tmdbApiKey = process.env.TMDB_API_KEY || localVars.TMDB_API_KEY || '';
	let omdbApiKey = process.env.OMDB_API_KEY || localVars.OMDB_API_KEY || '';
	let targetLabel: string;

	if (useLocal) {
		dbUrl = process.env.DATABASE_URL || localVars.DATABASE_URL || 'file:local.db';
		if (dbUrl.startsWith('file:')) {
			const relFile = dbUrl.slice('file:'.length);
			if (!path.isAbsolute(relFile)) {
				dbUrl = `file:${path.resolve(PROJECT_ROOT, relFile)}`;
			}
		} else {
			dbAuthToken = process.env.DATABASE_AUTH_TOKEN || localVars.DATABASE_AUTH_TOKEN;
		}
		targetLabel = `LOCAL (${dbUrl})`;
	} else {
		let tursoUrl = process.env.TURSO_DATABASE_URL || '';
		let tursoToken = process.env.TURSO_AUTH_TOKEN || '';

		if (!tursoUrl || !tursoToken) {
			const prodVars = pullProductionEnv();
			tursoUrl = prodVars.TURSO_DATABASE_URL || tursoUrl;
			tursoToken = prodVars.TURSO_AUTH_TOKEN || tursoToken;
			if (!tmdbApiKey) tmdbApiKey = prodVars.TMDB_API_KEY || '';
			if (!omdbApiKey) omdbApiKey = prodVars.OMDB_API_KEY || '';
		}

		if (!tursoUrl || !tursoToken) {
			throw new Error(
				'TURSO_DATABASE_URL ou TURSO_AUTH_TOKEN não definidos para o ambiente --prod.'
			);
		}

		dbUrl = tursoUrl;
		dbAuthToken = tursoToken;
		targetLabel = 'PRODUÇÃO (Turso)';
	}

	const client = createClient(
		dbAuthToken ? { url: dbUrl, authToken: dbAuthToken } : { url: dbUrl }
	);
	const db = drizzle(client, { schema });

	return {
		db,
		targetLabel,
		tmdbApiKey,
		omdbApiKey,
		close: () => {
			client.close();
		}
	};
}

async function resolveTargetUser(
	db: LibSQLDatabase<typeof schema>,
	selector: string | null
): Promise<TargetUser> {
	const users = await db
		.select({
			id: schema.user.id,
			name: schema.user.name,
			email: schema.user.email
		})
		.from(schema.user);

	if (users.length === 0) {
		throw new Error('Nenhum usuário encontrado no banco de dados.');
	}

	if (selector) {
		const lower = selector.toLowerCase();
		const match = users.find((u) => u.id === selector || u.email.toLowerCase() === lower);
		if (!match) {
			const available = users.map((u) => `${u.name} <${u.email}>`).join(', ');
			throw new Error(`Usuário "${selector}" não encontrado. Disponíveis: ${available}`);
		}
		return match;
	}

	const counts = await db
		.select({
			userId: schema.userMovie.userId,
			total: count()
		})
		.from(schema.userMovie)
		.groupBy(schema.userMovie.userId);

	const usersWithMovies = users.filter((u) => {
		const row = counts.find((c) => c.userId === u.id);
		return (row?.total ?? 0) > 0;
	});

	if (usersWithMovies.length === 1) {
		return usersWithMovies[0];
	}

	if (users.length === 1) {
		return users[0];
	}

	const available = users.map((u) => `${u.name} <${u.email}>`).join(', ');
	throw new Error(
		`Múltiplos usuários encontrados; informe --user=<email>. Disponíveis: ${available}`
	);
}

function exactTitleMatch(dbRow: DbMovieRow, folderOrig: string, folderPt: string): boolean {
	const rOrig = normalizeText(dbRow.originalTitle);
	const rTitle = normalizeText(dbRow.title);
	const eOrig = normalizeText(folderOrig);
	const ePt = normalizeText(folderPt);

	const pairs: [string, string][] = [
		[rOrig, eOrig],
		[rTitle, ePt],
		[rTitle, eOrig],
		[rOrig, ePt]
	];

	return pairs.some(([a, b]) => a.length > 0 && b.length > 0 && a === b);
}

function matchFolderToDb(entry: ScannedMovie, dbRows: DbMovieRow[]): DbMovieRow | null {
	const exactYear = dbRows.filter(
		(r) => r.year === entry.year && exactTitleMatch(r, entry.originalTitle, entry.ptTitle)
	);
	if (exactYear.length > 0) return exactYear[0];

	const nearYear = dbRows.filter(
		(r) =>
			r.year !== null &&
			Math.abs(r.year - entry.year) <= 1 &&
			exactTitleMatch(r, entry.originalTitle, entry.ptTitle)
	);
	if (nearYear.length > 0) return nearYear[0];

	return null;
}

function cleanQueryText(text: string): string {
	return text.replace(/[.,]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function pickBestTmdbResult(
	results: TmdbSearchResult[],
	origQuery: string,
	ptQuery: string,
	year: number | null
): TmdbSearchResult | null {
	if (results.length === 0) return null;
	const nOrig = normalizeText(origQuery);
	const nPt = normalizeText(ptQuery);

	let best = results[0];
	let bestScore = -1;

	for (let i = 0; i < results.length; i++) {
		const item = results[i];
		let score = Math.max(0, 1 - i * 0.05);
		const rOrig = normalizeText(item.originalTitle);
		const rTitle = normalizeText(item.title);

		if (rOrig && nOrig && rOrig === nOrig) score += 10;
		if (rTitle && nPt && rTitle === nPt) score += 10;
		if (rTitle && nOrig && rTitle === nOrig) score += 8;

		if (year !== null && item.year !== null) {
			if (item.year === year) score += 5;
			else if (Math.abs(item.year - year) <= 1) score += 2;
		}

		if (score > bestScore) {
			bestScore = score;
			best = item;
		}
	}

	return best;
}

async function resolveTmdbCandidate(
	tmdbClient: ReturnType<typeof createTmdbClient> | null,
	origTitle: string,
	ptTitle: string,
	year: number | null
): Promise<TmdbSearchResult | null> {
	if (!tmdbClient) return null;
	const cleanedOrig = cleanQueryText(origTitle);
	const cleanedPt = cleanQueryText(ptTitle);
	if (!cleanedOrig && !cleanedPt) return null;

	const queries: string[] = [];
	if (cleanedOrig) {
		if (year !== null) queries.push(`${cleanedOrig} ${year}`);
		queries.push(cleanedOrig);
	}
	if (cleanedPt && cleanedPt !== cleanedOrig) {
		if (year !== null) queries.push(`${cleanedPt} ${year}`);
		queries.push(cleanedPt);
	}

	for (const q of queries) {
		const results = await tmdbClient.searchMovies(q);
		if (results.length > 0) {
			return pickBestTmdbResult(results, origTitle, ptTitle, year);
		}
	}

	return null;
}

async function ensureMovieCachedInDb(
	db: LibSQLDatabase<typeof schema>,
	tmdbId: number,
	tmdbApiKey: string,
	omdbApiKey: string
): Promise<typeof schema.movie.$inferSelect> {
	const existing = await db.query.movie.findFirst({
		where: eq(schema.movie.id, tmdbId)
	});

	if (existing) {
		const ageMs = Date.now() - existing.ratingsUpdatedAt.getTime();
		if (ageMs < MOVIE_CACHE_TTL_MS) {
			return existing;
		}
	}

	if (!tmdbApiKey) {
		if (existing) return existing;
		throw new Error(`TMDB_API_KEY é obrigatória para adicionar o filme TMDB ${tmdbId}.`);
	}

	const tmdb = createTmdbClient(tmdbApiKey);
	const details = await tmdb.getMovieDetails(tmdbId);
	const omdb = await fetchOmdbRatings(details.imdbId, omdbApiKey || undefined);

	const now = new Date();
	const record = {
		id: details.id,
		imdbId: details.imdbId,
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
		imdbRating: omdb ? omdb.imdbRating : (existing?.imdbRating ?? null),
		metascore: omdb ? omdb.metascore : (existing?.metascore ?? null),
		tomatometer: omdb ? omdb.tomatometer : (existing?.tomatometer ?? null),
		ratingsUpdatedAt: now
	};

	await db
		.insert(schema.movie)
		.values(record)
		.onConflictDoUpdate({
			target: schema.movie.id,
			set: {
				imdbId: record.imdbId,
				title: record.title,
				originalTitle: record.originalTitle,
				searchText: record.searchText,
				year: record.year,
				overview: record.overview,
				posterPath: record.posterPath,
				runtime: record.runtime,
				genres: record.genres,
				ageRating: record.ageRating,
				tmdbRating: record.tmdbRating,
				imdbRating: record.imdbRating,
				metascore: record.metascore,
				tomatometer: record.tomatometer,
				ratingsUpdatedAt: record.ratingsUpdatedAt
			}
		});

	return record;
}

const TYPE_PRIORITY: Record<DiffType, number> = {
	SO_NA_PASTA: 1,
	DUPLICADO_NAS_PASTAS: 2,
	STATUS_DIFERENTE: 3,
	SO_NO_SITE: 4,
	PASTA_FORA_DO_PADRAO: 5,
	NAO_FILME: 6
};

async function runPlan(args: ParsedCliArgs): Promise<void> {
	if (args.positionals.length === 0) {
		throw new Error(
			'Informe ao menos uma pasta para escanear. Ex.: pnpm sync:plan "E:\\" "D:\\Films"'
		);
	}

	const scan = scanMoviePaths(args.positionals, {
		recursive: args.recursive,
		forcedStatusId: args.forcedStatusId
	});

	for (const warning of scan.stats.warnings) {
		console.warn(`Aviso: ${warning}`);
	}

	const envCtx = createEnvContext(args.useLocal);
	try {
		const targetUser = await resolveTargetUser(envCtx.db, args.userSelector);
		const rawDbRows = await envCtx.db
			.select({
				id: schema.movie.id,
				imdbId: schema.movie.imdbId,
				title: schema.movie.title,
				originalTitle: schema.movie.originalTitle,
				year: schema.movie.year,
				statusId: schema.userMovie.statusId
			})
			.from(schema.userMovie)
			.innerJoin(schema.movie, eq(schema.userMovie.movieId, schema.movie.id))
			.where(eq(schema.userMovie.userId, targetUser.id));

		const dbRows: DbMovieRow[] = rawDbRows.map((row) => ({
			...row,
			statusId: isValidStatusId(row.statusId) ? row.statusId : 1
		}));

		const matchedByDbId = new Map<number, { db: DbMovieRow; folders: ScannedMovie[] }>();
		const unmatchedFolders: ScannedMovie[] = [];

		for (const folderMovie of scan.movies) {
			const matched = matchFolderToDb(folderMovie, dbRows);
			if (matched) {
				const bucket = matchedByDbId.get(matched.id) ?? { db: matched, folders: [] };
				bucket.folders.push(folderMovie);
				matchedByDbId.set(matched.id, bucket);
			} else {
				unmatchedFolders.push(folderMovie);
			}
		}

		const tmdbClient = envCtx.tmdbApiKey ? createTmdbClient(envCtx.tmdbApiKey) : null;
		const diffRows: PlanRow[] = [];

		let skippedSyncedCount = 0;
		let skippedFamiliaCount = 0;
		let skippedPorObterCount = 0;
		let skippedAssistidoCount = 0;
		let skippedUncoveredStatusCount = 0;

		const hasKillBillWholeBloodyAffair = scan.movies.some((m) =>
			m.originalTitle.toLowerCase().includes('whole bloody affair')
		);

		// 1. SO_NA_PASTA
		for (const entry of unmatchedFolders) {
			const tmdbMatch = await resolveTmdbCandidate(
				tmdbClient,
				entry.originalTitle,
				entry.ptTitle,
				entry.year
			);
			const tmdbId = tmdbMatch ? tmdbMatch.id : '';
			const resolvedYear = tmdbMatch?.year ?? entry.year;
			const resolvedPt = tmdbMatch?.title || entry.ptTitle;
			const resolvedOrig = tmdbMatch?.originalTitle || entry.originalTitle;
			const tmdbUrl = tmdbId ? `https://www.themoviedb.org/movie/${tmdbId}` : 'TMDB não encontrado';

			let obs = `TMDB: ${resolvedOrig} (${resolvedYear ?? '?'}) - ${tmdbUrl}`;
			if (entry.originalTitle.toLowerCase().includes('whole bloody affair')) {
				const hasKillBillSplit = dbRows.some((r) => r.id === 24 || r.id === 393);
				if (hasKillBillSplit) {
					obs = `Site já possui Kill Bill: Vol. 1 (24) e Vol. 2 (393) — escolher entre ADICIONAR ou IGNORAR | ${obs}`;
				}
			}
			if (!entry.hasVideo) {
				obs = `Sem arquivo de vídeo na pasta | ${obs}`;
			}

			const proposedId = entry.statusId ?? '';
			const proposedName = entry.statusId ? STATUS_NAMES[entry.statusId] : '';

			diffRows.push({
				acao: tmdbId && proposedId ? 'ADICIONAR' : 'IGNORAR',
				status_proposto_id: proposedId,
				status_proposto: proposedName,
				tipo_diferenca: 'SO_NA_PASTA',
				tmdb_id: tmdbId,
				ano: resolvedYear,
				titulo_pt: resolvedPt,
				titulo_original: resolvedOrig,
				status_atual_site_id: '',
				status_atual_site: '',
				pasta: entry.folderLabel,
				nome_pasta: entry.dirName,
				observacao: obs
			});
		}

		// 2. Matched DB movies: DUPLICADO_NAS_PASTAS or STATUS_DIFERENTE
		const transitionCounts = new Map<string, number>();

		for (const { db, folders } of matchedByDbId.values()) {
			if (folders.length > 1) {
				const folderLabels = folders.map((f) => f.folderLabel).join(' | ');
				const folderNames = folders.map((f) => f.dirName).join(' | ');
				const statusFolders = folders.filter((f) => f.statusId !== null);
				const matchesOneFolder = folders.some((f) => f.statusId === db.statusId);

				let acao: PlanRow['acao'];
				let proposedId: StatusId | '' = '';
				let proposedName = '';
				let obs: string;

				if (matchesOneFolder || statusFolders.length === 0) {
					acao = 'MANTER_SITE';
					obs = `Presente em múltiplas pastas (${folderLabels}); site já está como ${STATUS_NAMES[db.statusId]}. Sugerido manter no site e remover cópia duplicada da pasta`;
				} else {
					const preferred = statusFolders.find((f) => f.statusId !== 1) ?? statusFolders[0];
					const targetStatus = preferred.statusId ?? 1;
					acao = 'ATUALIZAR_STATUS';
					proposedId = targetStatus;
					proposedName = STATUS_NAMES[targetStatus];
					obs = `Presente em múltiplas pastas (${folderLabels}); sugerido status ${targetStatus} (${proposedName})`;
				}

				diffRows.push({
					acao,
					status_proposto_id: proposedId,
					status_proposto: proposedName,
					tipo_diferenca: 'DUPLICADO_NAS_PASTAS',
					tmdb_id: db.id,
					ano: db.year ?? '',
					titulo_pt: db.title,
					titulo_original: db.originalTitle,
					status_atual_site_id: db.statusId,
					status_atual_site: STATUS_NAMES[db.statusId],
					pasta: folderLabels,
					nome_pasta: folderNames,
					observacao: obs
				});
				continue;
			}

			const folder = folders[0];
			if (folder.statusId === null) {
				skippedFamiliaCount++;
				continue;
			}

			if (db.statusId === folder.statusId) {
				skippedSyncedCount++;
				continue;
			}

			const transitionKey = `${db.statusId} (${STATUS_NAMES[db.statusId]}) -> ${folder.statusId} (${STATUS_NAMES[folder.statusId]}) [${folder.folderLabel}]`;
			transitionCounts.set(transitionKey, (transitionCounts.get(transitionKey) ?? 0) + 1);

			const obs =
				(db.statusId === 3 || db.statusId === 4) && folder.statusId === 1
					? `Site marca como ${STATUS_NAMES[db.statusId]}, mas ainda está em ${folder.folderLabel} (conferir se já assistiu e esqueceu de mover/apagar)`
					: `Pasta indica ${STATUS_NAMES[folder.statusId]}`;

			diffRows.push({
				acao: 'ATUALIZAR_STATUS',
				status_proposto_id: folder.statusId,
				status_proposto: STATUS_NAMES[folder.statusId],
				tipo_diferenca: 'STATUS_DIFERENTE',
				tmdb_id: db.id,
				ano: db.year ?? '',
				titulo_pt: db.title,
				titulo_original: db.originalTitle,
				status_atual_site_id: db.statusId,
				status_atual_site: STATUS_NAMES[db.statusId],
				pasta: folder.folderLabel,
				nome_pasta: folder.dirName,
				observacao: obs
			});
		}

		// 3. SO_NO_SITE
		if (args.checkMissing) {
			for (const db of dbRows) {
				if (matchedByDbId.has(db.id)) continue;

				if (db.statusId === 2) {
					skippedPorObterCount++;
					continue;
				}
				if (db.statusId === 4) {
					skippedAssistidoCount++;
					continue;
				}

				if (!scan.coveredStatuses.has(db.statusId)) {
					skippedUncoveredStatusCount++;
					continue;
				}

				if (db.statusId === 1) {
					diffRows.push({
						acao: 'ATUALIZAR_STATUS',
						status_proposto_id: 2,
						status_proposto: STATUS_NAMES[2],
						tipo_diferenca: 'SO_NO_SITE',
						tmdb_id: db.id,
						ano: db.year ?? '',
						titulo_pt: db.title,
						titulo_original: db.originalTitle,
						status_atual_site_id: db.statusId,
						status_atual_site: STATUS_NAMES[db.statusId],
						pasta: '',
						nome_pasta: '',
						observacao:
							'Marcado como Por assistir no site, mas não está nas pastas (opções: mudar para 2 Por obter, 4 Assistido, MANTER_SITE ou REMOVER)'
					});
				} else {
					const isKillBillSplit = hasKillBillWholeBloodyAffair && (db.id === 24 || db.id === 393);
					const obs = isKillBillSplit
						? "Pasta tem 'Kill Bill, The Whole Bloody Affair' (opções: MANTER_SITE ou REMOVER se substituir pela versão única)"
						: `Marcado como ${STATUS_NAMES[db.statusId]} no site, mas não está nas pastas (opções: MANTER_SITE ou REMOVER)`;

					diffRows.push({
						acao: 'MANTER_SITE',
						status_proposto_id: '',
						status_proposto: '',
						tipo_diferenca: 'SO_NO_SITE',
						tmdb_id: db.id,
						ano: db.year ?? '',
						titulo_pt: db.title,
						titulo_original: db.originalTitle,
						status_atual_site_id: db.statusId,
						status_atual_site: STATUS_NAMES[db.statusId],
						pasta: '',
						nome_pasta: '',
						observacao: obs
					});
				}
			}
		}

		// 4. PASTA_FORA_DO_PADRAO
		for (const item of scan.unformatted) {
			const tmdbMatch = await resolveTmdbCandidate(
				tmdbClient,
				item.guessedTitle,
				item.guessedTitle,
				item.guessedYear
			);
			const tmdbHint = tmdbMatch
				? ` | Sugestão TMDB: ${tmdbMatch.title} (${tmdbMatch.year ?? '?'}) - https://www.themoviedb.org/movie/${tmdbMatch.id}`
				: '';

			diffRows.push({
				acao: 'IGNORAR',
				status_proposto_id: item.statusId ?? '',
				status_proposto: item.statusId ? STATUS_NAMES[item.statusId] : '',
				tipo_diferenca: 'PASTA_FORA_DO_PADRAO',
				tmdb_id: tmdbMatch ? tmdbMatch.id : '',
				ano: tmdbMatch?.year ?? item.guessedYear ?? '',
				titulo_pt: tmdbMatch?.title || item.guessedTitle,
				titulo_original: tmdbMatch?.originalTitle || item.guessedTitle,
				status_atual_site_id: '',
				status_atual_site: '',
				pasta: item.folderLabel,
				nome_pasta: item.dirName,
				observacao: `${item.reason} (vídeos: ${item.videoFiles.join(', ')})${tmdbHint}`
			});
		}

		// 5. NAO_FILME
		for (const nf of scan.nonMovies) {
			diffRows.push({
				acao: 'IGNORAR',
				status_proposto_id: '',
				status_proposto: '',
				tipo_diferenca: 'NAO_FILME',
				tmdb_id: '',
				ano: '',
				titulo_pt: '',
				titulo_original: '',
				status_atual_site_id: '',
				status_atual_site: '',
				pasta: nf.parentPath,
				nome_pasta: nf.dirName,
				observacao: nf.reason
			});
		}

		diffRows.sort((a, b) => {
			const pa = TYPE_PRIORITY[a.tipo_diferenca];
			const pb = TYPE_PRIORITY[b.tipo_diferenca];
			if (pa !== pb) return pa - pb;

			if (a.tipo_diferenca === 'STATUS_DIFERENTE') {
				const sa = Number(a.status_atual_site_id || 99);
				const sb = Number(b.status_atual_site_id || 99);
				if (sa !== sb) return sa - sb;
				const spa = Number(a.status_proposto_id || 99);
				const spb = Number(b.status_proposto_id || 99);
				if (spa !== spb) return spa - spb;
			}

			if (a.tipo_diferenca === 'SO_NO_SITE') {
				const sa = Number(a.status_atual_site_id || 99);
				const sb = Number(b.status_atual_site_id || 99);
				if (sa !== sb) return sa - sb;
			}

			const ya = Number(a.ano || 9999);
			const yb = Number(b.ano || 9999);
			if (ya !== yb) return ya - yb;

			return (a.titulo_pt || a.nome_pasta).localeCompare(b.titulo_pt || b.nome_pasta, 'pt-BR');
		});

		writePlanTsv(args.outPath, diffRows);

		const countsByType = new Map<DiffType, number>();
		for (const row of diffRows) {
			countsByType.set(row.tipo_diferenca, (countsByType.get(row.tipo_diferenca) ?? 0) + 1);
		}

		console.log(`Banco: ${envCtx.targetLabel}`);
		console.log(`Usuário: ${targetUser.name} (${targetUser.email})`);
		console.log(`Filmes no site: ${dbRows.length}`);
		console.log(`Filmes padrão encontrados nas pastas: ${scan.movies.length}`);
		console.log(
			`Pastas auxiliares ignoradas (Subs/Legenda/etc.): ${scan.stats.ignoredAuxiliaryDirs} | Pastas sem vídeo ignoradas: ${scan.stats.ignoredEmptyOrNonVideoDirs}`
		);
		console.log(`Plano salvo em: ${path.resolve(args.outPath)} (${diffRows.length} linhas)`);
		console.log(`Resumo diferenças: ${JSON.stringify(Object.fromEntries(countsByType.entries()))}`);
		console.log(
			`Consistentes (omitidos): sincronizados=${skippedSyncedCount}, familia=${skippedFamiliaCount}, por_obter=${skippedPorObterCount}, assistido=${skippedAssistidoCount}${skippedUncoveredStatusCount > 0 ? `, fora_do_escopo=${skippedUncoveredStatusCount}` : ''}`
		);

		if (transitionCounts.size > 0) {
			console.log('Transições de status:');
			for (const [key, qty] of [...transitionCounts.entries()].sort()) {
				console.log(`  ${key}: ${qty}`);
			}
		}
	} finally {
		envCtx.close();
	}
}

async function runApply(args: ParsedCliArgs): Promise<void> {
	const tsvPath = args.positionals[0] ?? 'sync-plan.tsv';
	const validation = readAndValidatePlanTsv(tsvPath);

	if (validation.errors.length > 0) {
		console.error(`Erros de validação em "${path.resolve(tsvPath)}":`);
		for (const err of validation.errors) {
			console.error(`  - ${err}`);
		}
		process.exitCode = 1;
		return;
	}

	const toAdd = validation.rows.filter((r) => r.acao === 'ADICIONAR');
	const toUpdate = validation.rows.filter((r) => r.acao === 'ATUALIZAR_STATUS');
	const toRemove = validation.rows.filter((r) => r.acao === 'REMOVER');
	const toKeep = validation.rows.filter((r) => r.acao === 'MANTER_SITE');
	const toIgnore = validation.rows.filter((r) => r.acao === 'IGNORAR');

	const envCtx = createEnvContext(args.useLocal);
	try {
		const targetUser = await resolveTargetUser(envCtx.db, args.userSelector);

		console.log(`Banco: ${envCtx.targetLabel}`);
		console.log(`Usuário: ${targetUser.name} (${targetUser.email})`);
		console.log(`Arquivo: ${path.resolve(tsvPath)}`);
		console.log(
			`Ações -> ADICIONAR: ${toAdd.length} | ATUALIZAR_STATUS: ${toUpdate.length} | REMOVER: ${toRemove.length} | MANTER_SITE: ${toKeep.length} | IGNORAR: ${toIgnore.length}`
		);

		if (args.dryRun) {
			console.log('\n[DRY-RUN] Nenhuma alteração será gravada no banco:');
			for (const r of toAdd) {
				console.log(
					`  + ADICIONAR TMDB ${r.tmdbId} "${r.tituloPt || r.tituloOriginal}" (${r.ano ?? '?'}) -> ${r.statusPropostoId} (${STATUS_NAMES[r.statusPropostoId!]})`
				);
			}
			for (const r of toUpdate) {
				console.log(
					`  ~ ATUALIZAR_STATUS TMDB ${r.tmdbId} "${r.tituloPt || r.tituloOriginal}" -> ${r.statusPropostoId} (${STATUS_NAMES[r.statusPropostoId!]})`
				);
			}
			for (const r of toRemove) {
				console.log(`  - REMOVER TMDB ${r.tmdbId} "${r.tituloPt || r.tituloOriginal}"`);
			}
			return;
		}

		if (toAdd.length === 0 && toUpdate.length === 0 && toRemove.length === 0) {
			console.log('Nenhuma alteração pendente para aplicar.');
			return;
		}

		await seedStatuses(envCtx.db);

		let addedCount = 0;
		let updatedCount = 0;
		let removedCount = 0;
		const warnings: string[] = [];

		for (const r of toAdd) {
			const tmdbId = r.tmdbId!;
			const statusId = r.statusPropostoId!;
			await ensureMovieCachedInDb(envCtx.db, tmdbId, envCtx.tmdbApiKey, envCtx.omdbApiKey);

			const now = new Date();
			await envCtx.db
				.insert(schema.userMovie)
				.values({
					userId: targetUser.id,
					movieId: tmdbId,
					statusId,
					createdAt: now,
					updatedAt: now
				})
				.onConflictDoUpdate({
					target: [schema.userMovie.userId, schema.userMovie.movieId],
					set: { statusId, updatedAt: now }
				});
			addedCount++;
			console.log(
				`  + Adicionado TMDB ${tmdbId} (${r.tituloPt || r.tituloOriginal}) -> ${statusId}`
			);
		}

		for (const r of toUpdate) {
			const tmdbId = r.tmdbId!;
			const statusId = r.statusPropostoId!;
			const res = await envCtx.db
				.update(schema.userMovie)
				.set({ statusId, updatedAt: new Date() })
				.where(
					and(eq(schema.userMovie.userId, targetUser.id), eq(schema.userMovie.movieId, tmdbId))
				);

			if (res.rowsAffected === 0) {
				warnings.push(
					`Linha ${r.lineNumber}: TMDB ${tmdbId} (${r.tituloPt || r.tituloOriginal}) não estava na lista do usuário para atualizar.`
				);
			} else {
				updatedCount++;
				console.log(
					`  ~ Atualizado TMDB ${tmdbId} (${r.tituloPt || r.tituloOriginal}) -> ${statusId}`
				);
			}
		}

		for (const r of toRemove) {
			const tmdbId = r.tmdbId!;
			const res = await envCtx.db
				.delete(schema.userMovie)
				.where(
					and(eq(schema.userMovie.userId, targetUser.id), eq(schema.userMovie.movieId, tmdbId))
				);

			if (res.rowsAffected === 0) {
				warnings.push(
					`Linha ${r.lineNumber}: TMDB ${tmdbId} (${r.tituloPt || r.tituloOriginal}) não estava na lista do usuário para remover.`
				);
			} else {
				removedCount++;
				console.log(`  - Removido TMDB ${tmdbId} (${r.tituloPt || r.tituloOriginal})`);
			}
		}

		if (warnings.length > 0) {
			console.warn('\nAvisos:');
			for (const w of warnings) {
				console.warn(`  ! ${w}`);
			}
		}

		console.log(
			`\nAplicação concluída: ${addedCount} adicionados, ${updatedCount} atualizados, ${removedCount} removidos.`
		);
	} finally {
		envCtx.close();
	}
}

async function main(): Promise<void> {
	const parsed = parseCliArgs(process.argv);
	if (parsed.command === 'help') {
		printHelp();
		return;
	}
	if (parsed.command === 'plan') {
		await runPlan(parsed);
		return;
	}
	await runApply(parsed);
}

main().catch((err: unknown) => {
	const msg = err instanceof Error ? err.message : String(err);
	console.error(`Erro: ${msg}`);
	process.exit(1);
});

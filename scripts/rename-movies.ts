#!/usr/bin/env node
/**
 * Padroniza pastas de filmes (não recursivo) para 'AAAA; Título Original; Título PT-BR' via TMDB.
 *
 * Como usar:
 *   # 1. Gerar plano TSV para revisão (sem renomear pastas)
 *   pnpm rename -- "E:\por ver" --plan rename-plan.tsv
 *
 *   # 2. Simular aplicação após revisar o TSV
 *   pnpm rename -- "E:\por ver" --apply rename-plan.tsv --dry-run
 *
 *   # 3. Aplicar de fato (offline, sem consultar a API)
 *   pnpm rename -- "E:\por ver" --apply rename-plan.tsv
 *
 *   # Ou rodar diretamente no modo interativo (ex.: para resolver casos em REVISAR)
 *   pnpm rename -- "E:\por ver"
 *   node scripts/rename-movies.ts "E:\por ver"
 *
 * Opções úteis:
 *   -n, --dry-run         Simula as renomeações sem alterar pastas no disco
 *   --api-key <chave>     Chave/token do TMDB (ou use TMDB_API_KEY no ambiente / .env)
 *   --limit <n>           Máximo de resultados exibidos por filme (padrão: 7)
 *   --log <caminho>       Arquivo de log JSONL (padrão: rename-movies.log na raiz)
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const IMDB_SUGGESTION_URL = 'https://v3.sg.media-imdb.com/suggestion/x/{query}.json';
const REQUEST_TIMEOUT_MS = 12_000;

export const STANDARD_PATTERN = /^\d{4}; [^;]+; [^;]+$/;

const CURRENT_YEAR = new Date().getFullYear();
const MIN_MOVIE_YEAR = 1888;
const MAX_MOVIE_YEAR = CURRENT_YEAR + 2;

const LEGACY_HYPHEN_RE = /^((?:18[89]\d|19\d{2}|20[0-3]\d))\s+-\s+(.+?)\s+-\s+(.+)$/;
const LEADING_SITE_PREFIX_RE =
	/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|me|to|tv|cc|io|mx|ag|am|lt|br)\s*[-–|:]\s*/i;
const INLINE_DOMAIN_RE =
	/(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|me|to|tv|cc|io|mx|ag|am|lt|br)\b/gi;
const PAREN_YEAR_RE = /\(\s*((?:18[89]\d|19\d{2}|20[0-3]\d))\s*\)/g;
const BRACKET_OR_PAREN_RE = /\[[^\]]*\]|\([^)]*\)/g;
const LEADING_INDEX_RE = /^\d{1,3}\.(?=[\p{Letter}0-9])/u;
const FOUR_DIGIT_YEAR_RE = /\b(18[89]\d|19\d{2}|20[0-3]\d)\b/g;

// Tokens técnicos / tags de release que marcam o fim do título.
const TECH_CUTOFF_RE =
	/(?:^|\s)(2160p|1080p|720p|480p|4k|uhd|bluray|blu-ray|brrip|bdrip|webrip|web-dl|webdl|hdrip|dvdrip|hdtv|x264|x265|h264|h265|hevc|avc|xvid|divx|ac3|aac|dts|5\s+1|7\s+1|2\s+0|dual|dublado|legendado|nacional|mp4|mkv|avi|repack|remastered|extended|unrated|directors?\s+cut|alternate\s+ending|by-[^\s]+|by\s+[a-z0-9_]+|mld|bludv|yts|rarbg|extreme)(?:\s|$)/i;
const STANDALONE_DC_RE = /(?<!^)\s+DC(?:\s|$)/;

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const USE_COLOR = Boolean(process.stdout.isTTY);

export interface TmdbMovie {
	id: number;
	title?: string;
	original_title?: string;
	release_date?: string;
	original_language?: string;
	vote_count?: number;
	vote_average?: number;
	popularity?: number;
	overview?: string;
}

interface TmdbSearchResponse {
	results?: TmdbMovie[];
}

interface TmdbFindResponse {
	movie_results?: TmdbMovie[];
}

interface ImdbSuggestionEntry {
	id?: string;
	qid?: string;
	l?: string;
	y?: number;
}

interface ImdbSuggestionResponse {
	d?: ImdbSuggestionEntry[];
}

export interface ParsedFolderName {
	queries: string[];
	year: number | null;
}

export interface ConfidenceResult {
	status: 'OK' | 'REVISAR';
	obs: string;
}

export interface SearchCandidatesResult {
	results: TmdbMovie[];
	source: string;
}

type ManualSearchParsed =
	| { mode: 'imdb'; value: string; year: null }
	| { mode: 'tmdb_id'; value: string; year: null }
	| { mode: 'query'; value: string; year: number | null };

interface RenameLogEntry {
	timestamp: string;
	directory: string;
	old_name: string;
	new_name: string;
	tmdb_id: number | null;
}

class HttpStatusError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = 'HttpStatusError';
		this.status = status;
	}
}

function ansi(code: string, text: string): string {
	return USE_COLOR ? `\x1b[${code}m${text}\x1b[0m` : text;
}

function isPlausibleYear(year: number): boolean {
	return year >= MIN_MOVIE_YEAR && year <= MAX_MOVIE_YEAR;
}

function stripQuotes(value: string): string {
	const trimmed = value.trim();
	if (
		trimmed.length >= 2 &&
		trimmed[0] === trimmed[trimmed.length - 1] &&
		(trimmed[0] === "'" || trimmed[0] === '"')
	) {
		return trimmed.slice(1, -1);
	}
	return trimmed;
}

export function readKeyFromDotenv(envPath: string, keyName = 'TMDB_API_KEY'): string | null {
	try {
		if (!fs.existsSync(envPath) || !fs.statSync(envPath).isFile()) {
			return null;
		}
		const content = fs.readFileSync(envPath, 'utf-8');
		for (const rawLine of content.split(/\r?\n/)) {
			let line = rawLine.trim();
			if (!line || line.startsWith('#')) continue;
			if (line.startsWith('export ')) {
				line = line.slice(7).trim();
			}
			const eqIdx = line.indexOf('=');
			if (eqIdx === -1) continue;
			const k = line.slice(0, eqIdx).trim();
			const v = line.slice(eqIdx + 1);
			if (k === keyName) {
				const val = stripQuotes(v);
				if (val) return val;
			}
		}
	} catch {
		return null;
	}
	return null;
}

export function loadApiKey(cliKey?: string): string {
	if (cliKey && cliKey.trim()) {
		return cliKey.trim();
	}

	const envVal = (process.env.TMDB_API_KEY ?? '').trim();
	if (envVal) {
		return envVal;
	}

	const candidates = [
		path.join(PROJECT_ROOT, '.env'),
		path.join(PROJECT_ROOT, '.env.local'),
		path.join(process.cwd(), '.env'),
		path.join(process.cwd(), '.env.local')
	];
	for (const candidate of candidates) {
		const found = readKeyFromDotenv(candidate);
		if (found) return found;
	}

	console.error(
		'Erro: TMDB_API_KEY não encontrada.\n' +
			'Informe via:\n' +
			'  1) Argumento: --api-key SUA_CHAVE\n' +
			"  2) Variável de ambiente: $env:TMDB_API_KEY = 'SUA_CHAVE'\n" +
			`  3) Arquivo .env em ${path.join(PROJECT_ROOT, '.env')} ou no diretório atual.`
	);
	process.exit(1);
}

function buildTmdbAuth(apiKey: string): {
	headers: Record<string, string>;
	queryParams: Record<string, string>;
} {
	if (apiKey.length > 40 || apiKey.startsWith('eyJ')) {
		return { headers: { Authorization: `Bearer ${apiKey}` }, queryParams: {} };
	}
	return { headers: {}, queryParams: { api_key: apiKey } };
}

export function sanitizeTitle(text: string): string {
	let cleaned = text.trim();
	cleaned = cleaned.replace(/(?<=\d):(?=\d)/g, '-');
	cleaned = cleaned.replace(/\s*:\s+/g, ' - ');
	cleaned = cleaned.replace(/:/g, '-');
	cleaned = cleaned.replace(/[/\\|]/g, '-');
	cleaned = cleaned.replace(/;/g, ',');
	cleaned = cleaned.replace(/[*?"<>]/g, '');
	cleaned = cleaned.replace(/\s+/g, ' ').trim();
	return cleaned;
}

export function sanitizeFolderName(name: string): string {
	const parts = name.split(';').map((p) => p.trim());
	if (parts.length === 3) {
		return formatFolderName(parts[0], parts[1], parts[2]);
	}
	let cleaned = name.trim();
	cleaned = cleaned.replace(/(?<=\d):(?=\d)/g, '-');
	cleaned = cleaned.replace(/\s*:\s+/g, ' - ');
	cleaned = cleaned.replace(/:/g, '-');
	cleaned = cleaned.replace(/[/\\|]/g, '-');
	cleaned = cleaned.replace(/[*?"<>]/g, '');
	return cleaned
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/[ .]+$/, '');
}

export function formatFolderName(year: string, origTitle: string, ptbrTitle: string): string {
	const trimmedYear = (year || '0000').trim().slice(0, 4) || '0000';
	const orig = sanitizeTitle(origTitle || ptbrTitle || '');
	const ptbr = sanitizeTitle(ptbrTitle || origTitle || '');
	return `${trimmedYear}; ${orig}; ${ptbr}`.replace(/[ .]+$/, '');
}

function cleanQueryFragment(fragment: string): string {
	return fragment
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^[ \-–_,.]+|[ \-–_,.]+$/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

export function parseFolderName(folderName: string): ParsedFolderName {
	const raw = folderName.trim();

	const legacyMatch = LEGACY_HYPHEN_RE.exec(raw);
	if (legacyMatch) {
		const yearVal = Number.parseInt(legacyMatch[1], 10);
		if (isPlausibleYear(yearVal)) {
			const part1 = cleanQueryFragment(legacyMatch[2]);
			const part2 = cleanQueryFragment(legacyMatch[3]);
			const queries = [...new Set([part1, part2].filter(Boolean))];
			return { queries, year: yearVal };
		}
	}

	let work = raw;

	// Prefixos quebrados como "ACESSE...HD-ELITE.ME] Toy.Story.4..."
	const firstClose = work.indexOf(']');
	const firstOpen = work.indexOf('[');
	if (firstClose !== -1 && (firstOpen === -1 || firstClose < firstOpen)) {
		work = work.slice(firstClose + 1).trim();
	}

	// Prefixos de sites no início ("COMANDO.TO - ", "LAPUMiA.Org - ")
	work = work.replace(LEADING_SITE_PREFIX_RE, '').trim();

	// Ano entre parênteses (preferir o último válido antes de remover blocos)
	let year: number | null = null;
	for (const match of work.matchAll(PAREN_YEAR_RE)) {
		const y = Number.parseInt(match[1], 10);
		if (isPlausibleYear(y)) {
			year = y;
		}
	}

	// Remover blocos entre [...] e (...)
	work = work.replace(BRACKET_OR_PAREN_RE, ' ');

	// Remover domínios inline (ex.: WWW.BLUDV.COM, TorrentDosFilmesHD.Net)
	work = work.replace(INLINE_DOMAIN_RE, ' ');

	// Remover índice numérico inicial de coleção (ex.: "36.Mulan...", "15.101.Dálmatas...")
	work = work.trimStart().replace(LEADING_INDEX_RE, '');

	// Trocar _ e . por espaço (mantendo hífens do título)
	work = work.replace(/[_ .]+/g, ' ').trim();

	// Cortar na primeira tag técnica
	let cutoffIdx: number | null = null;
	const techMatch = TECH_CUTOFF_RE.exec(work);
	if (techMatch) {
		const prefix = cleanQueryFragment(work.slice(0, techMatch.index));
		if (prefix) {
			cutoffIdx = techMatch.index;
		}
	}

	const dcMatch = STANDALONE_DC_RE.exec(work);
	if (dcMatch) {
		const dcPrefix = cleanQueryFragment(work.slice(0, dcMatch.index));
		if (dcPrefix && (cutoffIdx === null || dcMatch.index < cutoffIdx)) {
			cutoffIdx = dcMatch.index;
		}
	}

	if (cutoffIdx !== null) {
		work = work.slice(0, cutoffIdx).trim();
	}

	// Extrair ano solto caso não havia ano entre parênteses
	if (year === null) {
		const looseMatches = [...work.matchAll(FOUR_DIGIT_YEAR_RE)].filter((m) =>
			isPlausibleYear(Number.parseInt(m[1], 10))
		);
		for (let i = looseMatches.length - 1; i >= 0; i -= 1) {
			const match = looseMatches[i];
			const matchIdx = match.index ?? 0;
			const before = cleanQueryFragment(work.slice(0, matchIdx));
			if (before) {
				year = Number.parseInt(match[1], 10);
				work = before;
				break;
			}
		}
	}

	let cleaned = cleanQueryFragment(work);
	if (!cleaned) {
		cleaned = cleanQueryFragment(raw.replace(/[_.]/g, ' '));
	}

	return { queries: cleaned ? [cleaned] : [], year };
}

export function normalizeCompare(text: string): string {
	return text
		.normalize('NFKD')
		.replace(/\p{Mark}+/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();
}

export function hasNonLatinScript(text: string): boolean {
	for (const ch of text) {
		if (/\p{Letter}/u.test(ch) && !/\p{Script=Latin}/u.test(ch)) {
			return true;
		}
	}
	return false;
}

function longestCommonBlock(
	a: string,
	aStart: number,
	aEnd: number,
	b: string,
	bStart: number,
	bEnd: number
): { aIdx: number; bIdx: number; size: number } {
	let bestA = aStart;
	let bestB = bStart;
	let bestSize = 0;

	let prevRow = new Int32Array(bEnd - bStart + 1);
	for (let i = aStart; i < aEnd; i += 1) {
		const curRow = new Int32Array(bEnd - bStart + 1);
		const aChar = a[i];
		for (let j = bStart; j < bEnd; j += 1) {
			if (aChar === b[j]) {
				const len = prevRow[j - bStart] + 1;
				curRow[j - bStart + 1] = len;
				if (len > bestSize) {
					bestSize = len;
					bestA = i - len + 1;
					bestB = j - len + 1;
				}
			}
		}
		prevRow = curRow;
	}

	return { aIdx: bestA, bIdx: bestB, size: bestSize };
}

/** Equivalente a difflib.SequenceMatcher(None, a, b).ratio() do Python. */
export function sequenceSimilarity(a: string, b: string): number {
	const totalLen = a.length + b.length;
	if (totalLen === 0) return 1.0;
	if (a.length === 0 || b.length === 0) return 0.0;

	let matches = 0;
	const queue: Array<[number, number, number, number]> = [[0, a.length, 0, b.length]];

	while (queue.length > 0) {
		const [aStart, aEnd, bStart, bEnd] = queue.pop()!;
		const { aIdx, bIdx, size } = longestCommonBlock(a, aStart, aEnd, b, bStart, bEnd);
		if (size === 0) continue;
		matches += size;
		if (aStart < aIdx && bStart < bIdx) {
			queue.push([aStart, aIdx, bStart, bIdx]);
		}
		if (aIdx + size < aEnd && bIdx + size < bEnd) {
			queue.push([aIdx + size, aEnd, bIdx + size, bEnd]);
		}
	}

	return (2 * matches) / totalLen;
}

function extractMovieYear(movie: TmdbMovie): number | null {
	const rd = movie.release_date ?? '';
	if (rd.length >= 4 && /^\d{4}$/.test(rd.slice(0, 4))) {
		return Number.parseInt(rd.slice(0, 4), 10);
	}
	return null;
}

function bestTitleSimilarity(
	queries: string[],
	movie: TmdbMovie
): { bestQuery: string; bestSim: number } {
	const origTitle = movie.original_title ?? '';
	const ptbrTitle = movie.title ?? '';
	const normTitles = [normalizeCompare(ptbrTitle), normalizeCompare(origTitle)].filter(Boolean);

	let bestQuery = queries[0] ?? '';
	let bestSim = 0.0;
	for (const q of queries) {
		const nq = normalizeCompare(q);
		if (!nq || normTitles.length === 0) continue;
		const sim = Math.max(...normTitles.map((nt) => sequenceSimilarity(nq, nt)));
		if (sim > bestSim) {
			bestSim = sim;
			bestQuery = q;
		}
	}
	return { bestQuery, bestSim };
}

export function scoreMovie(movie: TmdbMovie, query: string, targetYear: number | null): number {
	const voteCount = movie.vote_count ?? 0;
	const popularity = movie.popularity ?? 0;
	let score = Math.log1p(voteCount) * 12.0 + Math.log1p(popularity) * 5.0;

	const movieYear = extractMovieYear(movie);
	if (targetYear !== null) {
		if (movieYear !== null) {
			const diff = Math.abs(movieYear - targetYear);
			if (diff === 0) score += 80.0;
			else if (diff === 1) score += 55.0;
			else if (diff === 2) score += 20.0;
			else if (diff > 5) score -= 15.0;
		} else {
			score -= 10.0;
		}
	}

	const normQ = normalizeCompare(query);
	if (normQ) {
		const titlePt = normalizeCompare(movie.title ?? '');
		const titleOrig = normalizeCompare(movie.original_title ?? '');
		const sim = Math.max(
			titlePt ? sequenceSimilarity(normQ, titlePt) : 0.0,
			titleOrig ? sequenceSimilarity(normQ, titleOrig) : 0.0
		);
		score += sim * 80.0;
		if (normQ === titlePt || normQ === titleOrig) {
			score += 30.0;
		}
	}

	return score;
}

export function assessConfidence(
	queries: string[],
	extractedYear: number | null,
	results: TmdbMovie[]
): ConfidenceResult {
	if (results.length === 0) {
		return { status: 'REVISAR', obs: 'sem resultados no TMDB/IMDb' };
	}

	const m1 = results[0];
	const m1Year = extractMovieYear(m1);
	const reasons: string[] = [];

	if (m1Year === null) {
		reasons.push('sem ano no TMDB');
	} else if (extractedYear === null) {
		reasons.push('ano ausente na pasta');
	} else if (extractedYear !== m1Year) {
		reasons.push(`ano difere (pasta: ${extractedYear}, TMDB: ${m1Year})`);
	}

	if (hasNonLatinScript(m1.original_title ?? '')) {
		reasons.push('título original não-latino');
	}

	const { bestQuery, bestSim } = bestTitleSimilarity(queries, m1);
	if (queries.length > 0 && bestSim < 0.75) {
		reasons.push('título distante da busca');
	}

	if (results.length >= 2) {
		const m2 = results[1];
		const m2Votes = m2.vote_count ?? 0;
		const gap = scoreMovie(m1, bestQuery, extractedYear) - scoreMovie(m2, bestQuery, extractedYear);
		if (gap < 25.0 && m2Votes >= 50) {
			reasons.push(`próximo de #2 (${proposedNameForMovie(m2)})`);
		}

		let bestCloserCand: TmdbMovie | null = null;
		let bestCloserSim = bestSim;
		for (const cand of results.slice(1, 5)) {
			if ((cand.vote_count ?? 0) < 50) continue;
			const { bestSim: candSim } = bestTitleSimilarity(queries, cand);
			const isCloser = (candSim === 1.0 && bestSim < 1.0) || candSim >= bestSim + 0.2;
			if (isCloser && candSim > bestCloserSim) {
				bestCloserSim = candSim;
				bestCloserCand = cand;
			}
		}
		if (bestCloserCand !== null) {
			reasons.push(
				`outro candidato com título mais próximo (${proposedNameForMovie(bestCloserCand)})`
			);
		}
	}

	const tag = `tmdb:${m1.id}`;
	if (reasons.length > 0) {
		return { status: 'REVISAR', obs: `${reasons.join(' | ')} [${tag}]` };
	}
	return { status: 'OK', obs: tag };
}

async function tmdbGet<T>(
	apiKey: string,
	endpointPath: string,
	params: Record<string, string | number> = {}
): Promise<T> {
	const { headers, queryParams } = buildTmdbAuth(apiKey);
	const url = new URL(`${TMDB_BASE_URL}${endpointPath}`);
	for (const [k, v] of Object.entries({ ...queryParams, ...params })) {
		url.searchParams.set(k, String(v));
	}

	const resp = await fetch(url, {
		headers,
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
	});
	if (!resp.ok) {
		throw new HttpStatusError(resp.status, `TMDB HTTP ${resp.status} ${resp.statusText}`);
	}
	return (await resp.json()) as T;
}

export async function searchTmdb(
	apiKey: string,
	query: string,
	year: number | null = null,
	limit = 7
): Promise<TmdbMovie[]> {
	if (!query.trim()) return [];

	const byId = new Map<number, TmdbMovie>();
	const baseParams: Record<string, string | number> = {
		query,
		language: 'pt-BR',
		include_adult: 'false'
	};

	const broadData = await tmdbGet<TmdbSearchResponse>(apiKey, '/search/movie', baseParams);
	for (const item of broadData.results ?? []) {
		if (typeof item.id === 'number') {
			byId.set(item.id, item);
		}
	}

	if (year !== null) {
		const yearData = await tmdbGet<TmdbSearchResponse>(apiKey, '/search/movie', {
			...baseParams,
			year
		});
		for (const item of yearData.results ?? []) {
			if (typeof item.id === 'number') {
				byId.set(item.id, item);
			}
		}
	}

	return [...byId.values()]
		.sort((a, b) => scoreMovie(b, query, year) - scoreMovie(a, query, year))
		.slice(0, limit);
}

export async function findByImdbId(apiKey: string, imdbId: string): Promise<TmdbMovie[]> {
	const data = await tmdbGet<TmdbFindResponse>(apiKey, `/find/${imdbId}`, {
		external_source: 'imdb_id',
		language: 'pt-BR'
	});
	return (data.movie_results ?? []).filter((m) => typeof m.id === 'number');
}

export async function findByTmdbId(apiKey: string, tmdbId: number): Promise<TmdbMovie[]> {
	try {
		const movie = await tmdbGet<TmdbMovie>(apiKey, `/movie/${tmdbId}`, { language: 'pt-BR' });
		return typeof movie.id === 'number' ? [movie] : [];
	} catch (err) {
		if (err instanceof HttpStatusError && err.status === 404) {
			return [];
		}
		throw err;
	}
}

export async function searchImdbFallback(
	apiKey: string,
	query: string,
	year: number | null = null,
	limit = 5
): Promise<TmdbMovie[]> {
	if (!query.trim()) return [];

	const url = IMDB_SUGGESTION_URL.replace('{query}', encodeURIComponent(query.trim()));
	const resp = await fetch(url, {
		headers: { 'User-Agent': 'Mozilla/5.0' },
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
	});
	if (!resp.ok) {
		throw new HttpStatusError(resp.status, `IMDb HTTP ${resp.status} ${resp.statusText}`);
	}
	const payload = (await resp.json()) as ImdbSuggestionResponse;

	const imdbIds: string[] = [];
	for (const entry of payload.d ?? []) {
		const eid = entry.id ?? '';
		const qid = entry.qid;
		if (eid.startsWith('tt') && (qid === 'movie' || qid === 'tvMovie' || qid === undefined)) {
			if (!imdbIds.includes(eid)) {
				imdbIds.push(eid);
			}
			if (imdbIds.length >= limit) break;
		}
	}

	const found = new Map<number, TmdbMovie>();
	for (const ttId of imdbIds) {
		const matches = await findByImdbId(apiKey, ttId);
		for (const movie of matches) {
			found.set(movie.id, movie);
		}
	}

	return [...found.values()]
		.sort((a, b) => scoreMovie(b, query, year) - scoreMovie(a, query, year))
		.slice(0, limit);
}

export async function searchCandidates(
	apiKey: string,
	queries: string[],
	year: number | null,
	limit = 7
): Promise<SearchCandidatesResult> {
	for (let idx = 0; idx < queries.length; idx += 1) {
		const q = queries[idx];
		const results = await searchTmdb(apiKey, q, year, limit);
		if (results.length > 0) {
			return {
				results,
				source: idx === 0 ? 'TMDB' : 'TMDB (título alternativo)'
			};
		}
	}

	for (const q of queries) {
		const results = await searchImdbFallback(apiKey, q, year, Math.min(5, limit));
		if (results.length > 0) {
			return { results, source: 'IMDb -> TMDB (fallback)' };
		}
	}

	return { results: [], source: 'sem resultados' };
}

export function parseManualSearch(rawInput: string): ManualSearchParsed {
	const text = rawInput.trim();
	if (/^tt\d{5,10}$/i.test(text)) {
		return { mode: 'imdb', value: text.toLowerCase(), year: null };
	}

	const tmdbMatch = /^tmdb:(\d{1,9})$/i.exec(text);
	if (tmdbMatch) {
		return { mode: 'tmdb_id', value: tmdbMatch[1], year: null };
	}

	const parenM = /\(\s*((?:18[89]\d|19\d{2}|20[0-3]\d))\s*\)\s*$/.exec(text);
	if (parenM) {
		const y = Number.parseInt(parenM[1], 10);
		if (isPlausibleYear(y)) {
			const q = cleanQueryFragment(text.slice(0, parenM.index));
			if (q) return { mode: 'query', value: q, year: y };
		}
	}

	const tailM = /\s+((?:18[89]\d|19\d{2}|20[0-3]\d))\s*$/.exec(text);
	if (tailM) {
		const y = Number.parseInt(tailM[1], 10);
		if (isPlausibleYear(y)) {
			const q = cleanQueryFragment(text.slice(0, tailM.index));
			if (q) return { mode: 'query', value: q, year: y };
		}
	}

	return { mode: 'query', value: text, year: null };
}

export function proposedNameForMovie(movie: TmdbMovie): string {
	const rd = movie.release_date ?? '';
	const year = rd.length >= 4 && /^\d{4}$/.test(rd.slice(0, 4)) ? rd.slice(0, 4) : '0000';
	const orig = movie.original_title || movie.title || '';
	const ptbr = movie.title || movie.original_title || '';
	return formatFolderName(year, orig, ptbr);
}

function printHeader(
	idx: number,
	total: number,
	folderName: string,
	queries: string[],
	year: number | null,
	source: string
): void {
	const queryStr = queries.length > 0 ? queries.join(' | ') : '(vazio)';
	const yearStr = year !== null ? String(year) : 'não detectado';
	console.log();
	console.log(ansi('36', '─'.repeat(72)));
	console.log(`${ansi('1;36', `[${idx}/${total}]`)} ${ansi('1;37', folderName)}`);
	console.log(
		`${ansi('2', 'Busca:')} ${ansi('33', queryStr)}  ` +
			`${ansi('2', 'Ano:')} ${ansi('33', yearStr)}  ` +
			`${ansi('2', 'Fonte:')} ${ansi('32', source)}`
	);
}

function printResults(results: TmdbMovie[]): void {
	if (results.length === 0) {
		console.log(
			ansi(
				'31',
				"Nenhum resultado encontrado. Use 'b' para buscar manualmente, 'e' para digitar o nome ou 'p' para pular."
			)
		);
		return;
	}

	results.forEach((movie, idx) => {
		const num = idx + 1;
		const proposed = proposedNameForMovie(movie);
		const lang = (movie.original_language ?? '?').toUpperCase();
		const votes = movie.vote_count ?? 0;
		const rating = movie.vote_average ?? 0.0;
		let overview = (movie.overview ?? '').replace(/\s+/g, ' ').trim();
		if (overview.length > 105) {
			overview = `${overview.slice(0, 102).trimEnd()}...`;
		}

		const numTag = ansi(num === 1 ? '1;32' : '1;36', `  [${num}] `);
		const titleTag = ansi(num === 1 ? '1;37' : '37', proposed);
		const metaTag = ansi('2', `  [${lang}, ★ ${rating.toFixed(1)} (${votes})]`);
		console.log(`${numTag}${titleTag}${metaTag}`);
		if (overview) {
			console.log(`      ${ansi('2', overview)}`);
		}
	});
}

function logRename(
	logPath: string,
	directory: string,
	oldName: string,
	newName: string,
	tmdbId: number | null
): void {
	const record: RenameLogEntry = {
		timestamp: new Date().toISOString().slice(0, 19),
		directory,
		old_name: oldName,
		new_name: newName,
		tmdb_id: tmdbId
	};
	try {
		fs.mkdirSync(path.dirname(logPath), { recursive: true });
		fs.appendFileSync(logPath, `${JSON.stringify(record)}\n`, 'utf-8');
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		console.error(`Aviso: não foi possível gravar log em ${logPath}: ${msg}`);
	}
}

export function safeRenameFolder(
	oldPath: string,
	newName: string,
	dryRun: boolean,
	logPath: string,
	tmdbId: number | null
): boolean {
	const parentDir = path.dirname(oldPath);
	const oldName = path.basename(oldPath);
	const targetPath = path.join(parentDir, newName);

	if (oldName === newName) {
		console.log('  -> Nome já é idêntico; nada a fazer.');
		return true;
	}

	const caseOnlyChange = oldName.toLowerCase() === newName.toLowerCase();
	if (fs.existsSync(targetPath) && !caseOnlyChange) {
		console.log(
			`  ! Colisão detectada: já existe uma pasta chamada '${newName}'. ` +
				'Escolha outra opção, edite ou pule.'
		);
		return false;
	}

	if (dryRun) {
		console.log(`  [DRY-RUN] ${oldName}  ->  ${newName}`);
		return true;
	}

	try {
		if (caseOnlyChange) {
			const tempPath = path.join(parentDir, `__tmp_rename_${process.pid}_${oldName}`);
			fs.renameSync(oldPath, tempPath);
			fs.renameSync(tempPath, targetPath);
		} else {
			fs.renameSync(oldPath, targetPath);
		}
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		console.log(`  ! Erro ao renomear '${oldName}' -> '${newName}': ${msg}`);
		return false;
	}

	logRename(logPath, parentDir, oldName, newName, tmdbId);
	console.log(`  -> Renomeado: ${oldName}  ->  ${newName}`);
	return true;
}

function scanPendingDirs(targetDir: string): {
	totalDirs: number;
	alreadyOk: number;
	pending: string[];
} {
	const entries = fs
		.readdirSync(targetDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

	const pending = entries
		.filter((name) => !STANDARD_PATTERN.test(name))
		.map((name) => path.join(targetDir, name));

	return {
		totalDirs: entries.length,
		alreadyOk: entries.length - pending.length,
		pending
	};
}

async function runInteractive(
	targetDir: string,
	apiKey: string,
	dryRun: boolean,
	limit: number,
	logPath: string
): Promise<number> {
	const { totalDirs, alreadyOk, pending } = scanPendingDirs(targetDir);

	console.log(`Pasta alvo: ${targetDir}`);
	console.log(
		`Subpastas encontradas: ${totalDirs} | ` +
			`Já padronizadas: ${alreadyOk} | A processar: ${pending.length}`
	);
	if (dryRun) {
		console.log('Modo DRY-RUN ativo: nenhuma pasta será renomeada.');
	}

	if (pending.length === 0) {
		console.log('Nenhuma pasta fora do padrão encontrada.');
		return 0;
	}

	let renamedCount = 0;
	let skippedCount = 0;

	const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
	let interrupted = false;
	rl.on('SIGINT', () => {
		interrupted = true;
		rl.close();
	});

	const ask = async (promptText: string): Promise<string | null> => {
		if (interrupted) return null;
		try {
			return (await rl.question(promptText)).trim();
		} catch {
			return null;
		}
	};

	try {
		for (let idx = 0; idx < pending.length; idx += 1) {
			const folderPath = pending[idx];
			const folderName = path.basename(folderPath);
			let { queries, year } = parseFolderName(folderName);
			let results: TmdbMovie[] = [];
			let source = '';

			try {
				const searched = await searchCandidates(apiKey, queries, year, limit);
				results = searched.results;
				source = searched.source;
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				console.log(`\n[${idx + 1}/${pending.length}] ${folderName}`);
				console.log(`  ! Erro de rede/API ao consultar TMDB/IMDb: ${msg}`);
				source = 'erro na busca';
			}

			while (true) {
				printHeader(idx + 1, pending.length, folderName, queries, year, source);
				printResults(results);

				const defaultHint = results.length > 0 ? 'Enter=1, ' : '';
				const promptText =
					results.length > 0
						? `Escolha [${defaultHint}1..${results.length}, b=buscar, e=editar, p=pular, q=sair]: `
						: 'Escolha [b=buscar, e=editar, p=pular, q=sair]: ';

				const choice = await ask(promptText);
				if (choice === null) {
					console.log('\nInterrompido pelo usuário.');
					console.log(`Resumo: ${renamedCount} renomeada(s), ${skippedCount} pulada(s).`);
					return 0;
				}

				const low = choice.toLowerCase();

				if (low === 'q') {
					console.log(`\nSaindo. Resumo: ${renamedCount} renomeada(s), ${skippedCount} pulada(s).`);
					return 0;
				}

				if (low === 'p') {
					skippedCount += 1;
					break;
				}

				if (low === 'b' || low.startsWith('b ')) {
					let manualTerm = choice.length > 1 ? choice.slice(1).trim() : '';
					if (!manualTerm) {
						const answer = await ask('Buscar (título [ano], tt1234567 ou tmdb:123): ');
						if (answer === null) {
							console.log('\nInterrompido pelo usuário.');
							return 0;
						}
						manualTerm = answer;
					}
					if (!manualTerm) continue;

					const parsed = parseManualSearch(manualTerm);
					try {
						if (parsed.mode === 'imdb') {
							results = await findByImdbId(apiKey, parsed.value);
							queries = [parsed.value];
							year = null;
							source = 'IMDb ID -> TMDB';
						} else if (parsed.mode === 'tmdb_id') {
							results = await findByTmdbId(apiKey, Number.parseInt(parsed.value, 10));
							queries = [`tmdb:${parsed.value}`];
							year = null;
							source = 'TMDB ID';
						} else {
							queries = [parsed.value];
							year = parsed.year;
							const searched = await searchCandidates(apiKey, queries, year, limit);
							results = searched.results;
							source = searched.source;
						}
					} catch (err) {
						const msg = err instanceof Error ? err.message : String(err);
						console.log(`  ! Erro na busca manual: ${msg}`);
					}
					continue;
				}

				if (low === 'e' || /^e\d+$/.test(low)) {
					const baseIdx = low.length > 1 ? Number.parseInt(low.slice(1), 10) : 1;
					const baseMovie = baseIdx >= 1 && baseIdx <= results.length ? results[baseIdx - 1] : null;
					const suggestion = baseMovie ? proposedNameForMovie(baseMovie) : folderName;
					console.log(`Sugestão atual: ${suggestion}`);

					const customName = await ask('Novo nome completo (Enter para cancelar edição): ');
					if (customName === null) {
						console.log('\nInterrompido pelo usuário.');
						return 0;
					}
					if (!customName) continue;

					const finalName = sanitizeFolderName(customName);
					if (!finalName) {
						console.log('  ! Nome inválido.');
						continue;
					}
					if (!STANDARD_PATTERN.test(finalName)) {
						const confirm = await ask(
							`  Aviso: '${finalName}' não segue 'AAAA; Original; PT-BR'. Confirmar mesmo assim? [s/N]: `
						);
						if (confirm === null) return 0;
						if (!['s', 'sim', 'y', 'yes'].includes(confirm.toLowerCase())) {
							continue;
						}
					}

					const tmdbId = baseMovie ? baseMovie.id : null;
					if (safeRenameFolder(folderPath, finalName, dryRun, logPath, tmdbId)) {
						renamedCount += 1;
						break;
					}
					continue;
				}

				let selectedIdx: number | null = null;
				if (choice === '' && results.length > 0) {
					selectedIdx = 1;
				} else if (/^\d+$/.test(choice)) {
					const num = Number.parseInt(choice, 10);
					if (num >= 1 && num <= results.length) {
						selectedIdx = num;
					}
				}

				if (selectedIdx !== null) {
					const movie = results[selectedIdx - 1];
					const finalName = proposedNameForMovie(movie);
					if (safeRenameFolder(folderPath, finalName, dryRun, logPath, movie.id)) {
						renamedCount += 1;
						break;
					}
					continue;
				}

				console.log('  Opção inválida. Tente novamente.');
			}
		}
	} finally {
		rl.close();
	}

	console.log(
		`\nConcluído! ${renamedCount} pasta(s) ` +
			`${dryRun ? 'seriam renomeadas' : 'renomeada(s)'}, ` +
			`${skippedCount} pulada(s).`
	);
	return 0;
}

export async function runPlan(
	targetDir: string,
	apiKey: string,
	planPath: string,
	limit: number
): Promise<number> {
	const { totalDirs, alreadyOk, pending } = scanPendingDirs(targetDir);
	console.log(`Pasta alvo: ${targetDir}`);
	console.log(
		`Subpastas encontradas: ${totalDirs} | ` +
			`Já padronizadas: ${alreadyOk} | A planejar: ${pending.length}`
	);

	if (pending.length === 0) {
		console.log('Nenhuma pasta fora do padrão encontrada.');
		return 0;
	}

	const revisarRows: Array<[string, string, string, string]> = [];
	const okRows: Array<[string, string, string, string]> = [];

	for (let idx = 0; idx < pending.length; idx += 1) {
		const folderPath = pending[idx];
		const folderName = path.basename(folderPath);
		const { queries, year } = parseFolderName(folderName);

		let results: TmdbMovie[] = [];
		let source: string;
		try {
			const searched = await searchCandidates(apiKey, queries, year, limit);
			results = searched.results;
			source = searched.source;
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			source = `erro de rede/API: ${msg}`;
		}

		let proposed = '';
		let status: 'OK' | 'REVISAR' = 'REVISAR';
		let obs: string;

		if (results.length > 0) {
			proposed = proposedNameForMovie(results[0]);
			const conf = assessConfidence(queries, year, results);
			status = conf.status;
			obs = source !== 'TMDB' ? `${source} | ${conf.obs}` : conf.obs;
		} else {
			obs = source === 'sem resultados' ? 'sem resultados no TMDB/IMDb' : source;
		}

		const safeObs = obs.replace(/[\t\r\n]/g, ' ');
		const row: [string, string, string, string] = [status, folderName, proposed, safeObs];
		if (status === 'OK') okRows.push(row);
		else revisarRows.push(row);

		console.log(
			`  [${idx + 1}/${pending.length}] ${status.padEnd(7)} | ${folderName} -> ${proposed || '(vazio)'}`
		);
	}

	const lines: string[] = [
		`# Plano de renomeação gerado em ${new Date().toISOString().slice(0, 19)}`,
		`# Pasta alvo: ${targetDir}`,
		'# Formato: TSV separado por TAB (STATUS<TAB>PASTA_ATUAL<TAB>PASTA_PROPOSTA<TAB>OBS)',
		'# Instruções:',
		'#   OK      -> será renomeada ao executar --apply',
		'#   REVISAR -> ignorada no --apply; edite PASTA_PROPOSTA e mude STATUS para OK, ou deixe para o modo interativo',
		'#   PULAR   -> ignorada no --apply (ou comente/apague a linha)',
		'STATUS\tPASTA_ATUAL\tPASTA_PROPOSTA\tOBS',
		`# --- REVISAR (${revisarRows.length}) ---`
	];
	for (const row of revisarRows) lines.push(row.join('\t'));
	lines.push(`# --- OK (${okRows.length}) ---`);
	for (const row of okRows) lines.push(row.join('\t'));

	fs.mkdirSync(path.dirname(planPath), { recursive: true });
	fs.writeFileSync(planPath, `${lines.join('\n')}\n`, 'utf-8');

	const selfRel = path.relative(process.cwd(), fileURLToPath(import.meta.url));
	console.log(
		`\nPlano salvo em: ${planPath}\n` +
			`Resumo: ${okRows.length} OK | ${revisarRows.length} REVISAR\n` +
			'Próximos passos:\n' +
			`  1) Revise '${planPath}' (os casos REVISAR estão no topo).\n` +
			`  2) Simule:  node "${selfRel}" "${targetDir}" --apply "${planPath}" --dry-run\n` +
			`  3) Aplique: node "${selfRel}" "${targetDir}" --apply "${planPath}"`
	);
	return 0;
}

export function runApply(
	targetDir: string,
	planPath: string,
	dryRun: boolean,
	logPath: string
): number {
	if (!fs.existsSync(planPath) || !fs.statSync(planPath).isFile()) {
		console.error(`Erro: arquivo de plano não encontrado: ${planPath}`);
		return 1;
	}

	const rawContent = fs.readFileSync(planPath, 'utf-8').replace(/^\uFEFF/, '');
	const rawLines = rawContent.split(/\r?\n/);

	const approved: Array<{
		lineNo: number;
		oldName: string;
		newName: string;
		tmdbId: number | null;
	}> = [];
	let skippedReview = 0;
	let skippedManual = 0;
	let malformed = 0;

	rawLines.forEach((rawLine, idx) => {
		const lineNo = idx + 1;
		const stripped = rawLine.trim();
		if (!stripped || stripped.startsWith('#')) return;
		if (stripped.toUpperCase().startsWith('STATUS\t')) return;

		const parts = rawLine.split('\t');
		if (parts.length < 3) {
			console.log(`  ! Linha ${lineNo} ignorada (esperado ao menos 3 colunas separadas por TAB).`);
			malformed += 1;
			return;
		}

		const status = parts[0].trim().toUpperCase();
		const oldName = parts[1].trim();
		const newName = sanitizeFolderName(parts[2].trim());
		const obs = parts.length > 3 ? parts[3].trim() : '';

		if (status === 'OK' || status === 'APLICAR' || status === 'APPLY') {
			if (!oldName || !newName) {
				console.log(`  ! Linha ${lineNo} marcada como OK mas sem PASTA_ATUAL/PASTA_PROPOSTA.`);
				malformed += 1;
				return;
			}
			const tmdbMatch = /tmdb:(\d+)/.exec(obs);
			const tmdbId = tmdbMatch ? Number.parseInt(tmdbMatch[1], 10) : null;
			approved.push({ lineNo, oldName, newName, tmdbId });
		} else if (status === 'REVISAR') {
			skippedReview += 1;
		} else if (status === 'PULAR' || status === 'SKIP') {
			skippedManual += 1;
		} else {
			console.log(`  ! Linha ${lineNo}: status desconhecido '${parts[0].trim()}'; ignorada.`);
			malformed += 1;
		}
	});

	const targetCounts = new Map<string, number>();
	for (const item of approved) {
		const key = item.newName.toLowerCase();
		targetCounts.set(key, (targetCounts.get(key) ?? 0) + 1);
	}
	const duplicateTargets = new Set(
		[...targetCounts.entries()].filter(([, count]) => count > 1).map(([key]) => key)
	);

	console.log(`Pasta alvo: ${targetDir}`);
	console.log(`Plano: ${planPath}`);
	if (dryRun) {
		console.log('Modo DRY-RUN ativo: nenhuma pasta será renomeada.');
	}

	let appliedCount = 0;
	let missingCount = 0;
	let collisionCount = 0;

	for (const { lineNo, oldName, newName, tmdbId } of approved) {
		if (duplicateTargets.has(newName.toLowerCase())) {
			console.log(
				`  ! Linha ${lineNo}: destino duplicado no plano '${newName}' ` +
					`para '${oldName}'; pulada.`
			);
			collisionCount += 1;
			continue;
		}

		const oldPath = path.join(targetDir, oldName);
		if (!fs.existsSync(oldPath) || !fs.statSync(oldPath).isDirectory()) {
			console.log(`  ! Linha ${lineNo}: pasta não encontrada '${oldName}'; pulada.`);
			missingCount += 1;
			continue;
		}

		if (safeRenameFolder(oldPath, newName, dryRun, logPath, tmdbId)) {
			appliedCount += 1;
		} else {
			collisionCount += 1;
		}
	}

	console.log(
		`\nConcluído! ${appliedCount} pasta(s) ` +
			`${dryRun ? 'seriam renomeadas' : 'renomeada(s)'} | ` +
			`REVISAR: ${skippedReview} | PULAR: ${skippedManual} | ` +
			`Ausentes: ${missingCount} | Colisões/Erros: ${collisionCount + malformed}`
	);
	if (skippedReview > 0) {
		console.log(
			`Dica: restaram ${skippedReview} pasta(s) em REVISAR. ` +
				'Você pode editá-las no plano ou rodar o script sem --plan/--apply para resolver interativamente.'
		);
	}
	return 0;
}

function printHelp(defaultLog: string): void {
	console.log(`Uso:
  pnpm rename -- <pasta> [--plan <arquivo.tsv> | --apply <arquivo.tsv>] [opções]
  node scripts/rename-movies.ts <pasta> [opções]

Padroniza pastas de filmes (não recursivo) para o formato 'AAAA; Título Original; Título PT-BR' via TMDB.

Argumentos:
  directory               Pasta contendo as subpastas de filmes (ex.: 'E:\\por ver').

Opções:
  -h, --help              Exibe esta mensagem de ajuda
  --plan <arquivo.tsv>    Gera um plano TSV em lote para revisão sem renomear nenhuma pasta
  --apply <arquivo.tsv>   Aplica as linhas 'OK' de um plano TSV revisado sem consultar a API
  -n, --dry-run           Simula as renomeações sem alterar nenhuma pasta no disco
  --api-key <chave>       Chave/token da API do TMDB (ou use TMDB_API_KEY no ambiente / .env)
  --limit <n>             Quantidade máxima de resultados exibidos por filme (padrão: 7)
  --log <caminho>         Caminho do arquivo de log JSONL (padrão: ${defaultLog})`);
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
	const defaultLog = path.join(PROJECT_ROOT, 'rename-movies.log');

	let parsed;
	try {
		parsed = parseArgs({
			args: argv,
			allowPositionals: true,
			options: {
				help: { type: 'boolean', short: 'h', default: false },
				plan: { type: 'string' },
				apply: { type: 'string' },
				'dry-run': { type: 'boolean', short: 'n', default: false },
				'api-key': { type: 'string' },
				limit: { type: 'string', default: '7' },
				log: { type: 'string', default: defaultLog }
			}
		});
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		console.error(`Erro nos argumentos: ${msg}`);
		printHelp(defaultLog);
		return 1;
	}

	const { values, positionals } = parsed;
	if (values.help) {
		printHelp(defaultLog);
		return 0;
	}

	if (values.plan && values.apply) {
		console.error('Erro: --plan e --apply não podem ser usados juntos.');
		return 1;
	}

	if (positionals.length !== 1) {
		console.error('Erro: informe exatamente 1 pasta alvo (ex.: "E:\\por ver").');
		printHelp(defaultLog);
		return 1;
	}

	const targetDir = path.resolve(positionals[0]);
	if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
		console.error(`Erro: diretório inválido ou inexistente: ${targetDir}`);
		return 1;
	}

	const parsedLimit = Number.parseInt(values.limit, 10);
	const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? parsedLimit : 7;
	const logPath = path.resolve(values.log);

	if (values.apply) {
		return runApply(targetDir, path.resolve(values.apply), values['dry-run'], logPath);
	}

	const apiKey = loadApiKey(values['api-key']);
	if (values.plan) {
		return runPlan(targetDir, apiKey, path.resolve(values.plan), limit);
	}

	return runInteractive(targetDir, apiKey, values['dry-run'], limit, logPath);
}

function isMainModule(): boolean {
	const entry = process.argv[1];
	if (!entry) return false;
	return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
	main()
		.then((code) => {
			process.exitCode = code;
		})
		.catch((err: unknown) => {
			const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
			console.error(`Erro fatal: ${msg}`);
			process.exitCode = 1;
		});
}

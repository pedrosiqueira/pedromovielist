import fs from 'node:fs';
import path from 'node:path';
import type { StatusId } from '../../src/lib/statuses.ts';

export interface ScannedMovie {
	fullPath: string;
	dirName: string;
	folderLabel: string;
	statusId: StatusId | null;
	year: number;
	originalTitle: string;
	ptTitle: string;
	hasVideo: boolean;
	videoFiles: string[];
}

export interface ScannedUnformatted {
	fullPath: string;
	dirName: string;
	folderLabel: string;
	statusId: StatusId | null;
	videoFiles: string[];
	guessedTitle: string;
	guessedYear: number | null;
	reason: string;
}

export interface ScannedNonMovie {
	fullPath: string;
	dirName: string;
	parentPath: string;
	reason: string;
}

export interface ScanStats {
	visitedDirs: number;
	ignoredAuxiliaryDirs: number;
	ignoredEmptyOrNonVideoDirs: number;
	warnings: string[];
}

export interface ScanResult {
	movies: ScannedMovie[];
	unformatted: ScannedUnformatted[];
	nonMovies: ScannedNonMovie[];
	coveredStatuses: Set<StatusId>;
	stats: ScanStats;
}

export interface ScanOptions {
	recursive?: boolean;
	maxDepth?: number;
	forcedStatusId?: StatusId | null;
}

const DEFAULT_MAX_DEPTH = 6;

const VIDEO_EXTENSIONS = new Set([
	'.mp4',
	'.mkv',
	'.avi',
	'.m4v',
	'.mov',
	'.wmv',
	'.webm',
	'.mpg',
	'.mpeg',
	'.ts',
	'.m2ts',
	'.flv',
	'.iso'
]);

const IGNORED_DIR_NAMES = new Set([
	'recycle bin',
	'system volume information',
	'git',
	'svn',
	'vscode',
	'node modules',
	'subs',
	'subtitles',
	'subtitle',
	'sub',
	'legenda',
	'legendas',
	'creditos',
	'credits',
	'other',
	'others',
	'extras',
	'extra',
	'bonus',
	'featurettes',
	'sample',
	'samples',
	'screenshots',
	'screens',
	'bdmv',
	'certificate',
	'video ts',
	'audio ts',
	'artwork',
	'posters',
	'trailers'
]);

const STATUS_FOLDER_MAP = new Map<string, StatusId | 'category'>([
	['por ver', 1],
	['por assistir', 1],
	['para assistir', 1],
	['to watch', 1],
	['unwatched', 1],
	['por obter', 2],
	['para baixar', 2],
	['to download', 2],
	['veria de novo', 3],
	['assistiria novamente', 3],
	['assistiria de novo', 3],
	['rewatch', 3],
	['favoritos', 3],
	['vistos', 4],
	['visto', 4],
	['assistido', 4],
	['assistidos', 4],
	['watched', 4],
	['familia', 'category']
]);

const EPISODE_FILE_PATTERN =
	/\b(s\d{1,2}e\d{1,2}|\d{1,2}x\d{2}|ep\.?\s*\d{1,3}|epis[oó]dio\s*\d+)\b/i;

const SEASON_DIR_PATTERN =
	/\b(s\d{1,2}|season\s*\d*|final\s+season|temporada\s*\d*|ovas?|parte\s*\d+)\b/i;

const STANDARD_MOVIE_PATTERN = /^(\d{4})\s*;\s*([^;]+?)(?:\s*;\s*(.+))?$/;

export function normalizeText(input: string): string {
	return String(input || '')
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/&/g, ' and ')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

export function cleanInputPath(rawPath: string): string {
	let cleaned = rawPath.trim().replace(/^"+|"+$/g, '');
	if (/^[a-zA-Z]:$/.test(cleaned)) {
		cleaned += path.sep;
	}
	return path.resolve(cleaned);
}

export function parseStandardMovieDirName(dirName: string): {
	year: number;
	originalTitle: string;
	ptTitle: string;
} | null {
	const match = dirName.trim().match(STANDARD_MOVIE_PATTERN);
	if (!match) return null;

	const year = Number.parseInt(match[1], 10);
	if (!Number.isInteger(year) || year < 1888 || year > 2035) {
		return null;
	}

	const originalTitle = match[2].trim();
	const ptTitle = (match[3] ?? match[2]).trim();
	if (!originalTitle) return null;

	return {
		year,
		originalTitle,
		ptTitle: ptTitle || originalTitle
	};
}

export function parseLooseMovieName(dirName: string): {
	guessedTitle: string;
	guessedYear: number | null;
} {
	const trimmed = dirName.trim();

	const parenMatch = trimmed.match(/^(.+?)\s*\((\d{4})\)(?:\s+.*)?$/);
	if (parenMatch) {
		const year = Number.parseInt(parenMatch[2], 10);
		if (year >= 1888 && year <= 2035) {
			return { guessedTitle: parenMatch[1].trim(), guessedYear: year };
		}
	}

	const prefixYearMatch = trimmed.match(/^(\d{4})\s*[-–.]\s*(.+)$/);
	if (prefixYearMatch) {
		const year = Number.parseInt(prefixYearMatch[1], 10);
		if (year >= 1888 && year <= 2035) {
			return { guessedTitle: prefixYearMatch[2].trim(), guessedYear: year };
		}
	}

	const cleaned = trimmed
		.replace(/\b(1080p|720p|2160p|4k|web-dl|webrip|bluray|bdrip|dvdrip|x264|x265|hevc)\b/gi, ' ')
		.replace(/[._]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

	return { guessedTitle: cleaned || trimmed, guessedYear: null };
}

function isIgnoredAuxiliaryDir(dirName: string): boolean {
	if (dirName.startsWith('.') || dirName.startsWith('$')) return true;
	const norm = normalizeText(dirName);
	return norm.length > 0 && IGNORED_DIR_NAMES.has(norm);
}

function isVideoFile(fileName: string): boolean {
	return VIDEO_EXTENSIONS.has(path.extname(fileName).toLowerCase());
}

function isSampleVideo(fileName: string): boolean {
	return /\bsample\b/i.test(path.basename(fileName, path.extname(fileName)));
}

export function scanMoviePaths(inputPaths: string[], options: ScanOptions = {}): ScanResult {
	const recursive = options.recursive ?? true;
	const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
	const forcedStatusId = options.forcedStatusId ?? null;

	const movies: ScannedMovie[] = [];
	const unformatted: ScannedUnformatted[] = [];
	const nonMovies: ScannedNonMovie[] = [];
	const coveredStatuses = new Set<StatusId>();
	const stats: ScanStats = {
		visitedDirs: 0,
		ignoredAuxiliaryDirs: 0,
		ignoredEmptyOrNonVideoDirs: 0,
		warnings: []
	};

	if (forcedStatusId !== null) {
		coveredStatuses.add(forcedStatusId);
	}

	const visitedRealPaths = new Set<string>();

	function visit(
		dirPath: string,
		inheritedStatus: StatusId | null,
		containerLabel: string,
		depth: number
	): number {
		let canonicalPath = dirPath;
		try {
			canonicalPath = fs.realpathSync(dirPath);
		} catch {
			// Ignore realpath failure and use resolved path
		}

		if (visitedRealPaths.has(canonicalPath)) {
			return 0;
		}
		visitedRealPaths.add(canonicalPath);
		stats.visitedDirs++;

		let dirents: fs.Dirent[];
		try {
			dirents = fs.readdirSync(dirPath, { withFileTypes: true });
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			stats.warnings.push(`Não foi possível ler "${dirPath}": ${msg}`);
			return 0;
		}

		const baseName = path.basename(dirPath);
		const normalizedBase = normalizeText(baseName);
		const mappedEntry = normalizedBase ? STATUS_FOLDER_MAP.get(normalizedBase) : undefined;

		const directAllVideos: string[] = [];
		const childDirs: string[] = [];

		for (const dirent of dirents) {
			if (dirent.isSymbolicLink()) continue;
			if (dirent.isDirectory()) {
				if (isIgnoredAuxiliaryDir(dirent.name)) {
					stats.ignoredAuxiliaryDirs++;
					continue;
				}
				childDirs.push(path.join(dirPath, dirent.name));
			} else if (dirent.isFile() && isVideoFile(dirent.name)) {
				directAllVideos.push(dirent.name);
			}
		}

		const directNonSampleVideos = directAllVideos.filter((name) => !isSampleVideo(name));
		const directVideos =
			directNonSampleVideos.length > 0
				? directNonSampleVideos
				: childDirs.length === 0
					? directAllVideos
					: [];

		// Rule 1: Standard movie folder (YYYY; Original; PT) -> stop recursing into its subfolders
		const parsedStandard = parseStandardMovieDirName(baseName);
		if (parsedStandard) {
			const effectiveStatus = forcedStatusId ?? inheritedStatus;
			const effectiveLabel = containerLabel || path.dirname(dirPath);
			movies.push({
				fullPath: dirPath,
				dirName: baseName,
				folderLabel: effectiveLabel,
				statusId: effectiveStatus,
				year: parsedStandard.year,
				originalTitle: parsedStandard.originalTitle,
				ptTitle: parsedStandard.ptTitle,
				hasVideo: directAllVideos.length > 0,
				videoFiles: directAllVideos
			});
			return 1;
		}

		// Rule 2: Unformatted folder containing direct video files -> stop recursing (ignores Subs/Subtitles inside)
		if (directVideos.length > 0) {
			const hasEpisodePattern = directVideos.some((name) => EPISODE_FILE_PATTERN.test(name));
			if (hasEpisodePattern || directVideos.length >= 3) {
				nonMovies.push({
					fullPath: dirPath,
					dirName: baseName,
					parentPath: path.dirname(dirPath),
					reason: 'Série/múltiplos episódios detectados'
				});
				return 1;
			}

			const { guessedTitle, guessedYear } = parseLooseMovieName(baseName);
			unformatted.push({
				fullPath: dirPath,
				dirName: baseName,
				folderLabel: containerLabel || path.dirname(dirPath),
				statusId: forcedStatusId ?? inheritedStatus,
				videoFiles: directVideos,
				guessedTitle,
				guessedYear,
				reason: "Contém vídeo mas pasta não segue padrão 'YYYY; Título Original; Título PT'"
			});
			return 1;
		}

		// Rule 3: TV series / season container (subfolders like Season 01 / S01 / Parte 1, no movie subdirs)
		if (depth > 0 && childDirs.length > 0) {
			const anyChildIsMovieOrStatus = childDirs.some((childPath) => {
				const childBase = path.basename(childPath);
				return (
					parseStandardMovieDirName(childBase) !== null ||
					STATUS_FOLDER_MAP.has(normalizeText(childBase))
				);
			});

			const anyChildLooksLikeSeason = childDirs.some((childPath) =>
				SEASON_DIR_PATTERN.test(path.basename(childPath))
			);

			if (!anyChildIsMovieOrStatus && anyChildLooksLikeSeason) {
				nonMovies.push({
					fullPath: dirPath,
					dirName: baseName,
					parentPath: path.dirname(dirPath),
					reason: 'Série/anime detectada (subpastas de temporadas/episódios)'
				});
				return 1;
			}
		}

		// Rule 4: Container folder -> recurse when allowed
		let nextStatus: StatusId | null = inheritedStatus;
		let nextLabel = containerLabel || dirPath;

		if (forcedStatusId !== null) {
			nextStatus = forcedStatusId;
			if (mappedEntry !== undefined || depth === 0) {
				nextLabel = dirPath;
			}
		} else if (mappedEntry === 'category') {
			nextStatus = null;
			nextLabel = dirPath;
		} else if (mappedEntry !== undefined) {
			nextStatus = mappedEntry;
			nextLabel = dirPath;
			coveredStatuses.add(mappedEntry);
		} else if (depth === 0) {
			nextLabel = dirPath;
		}

		if (depth > 0 && (!recursive || depth >= maxDepth)) {
			if (mappedEntry === undefined) {
				stats.ignoredEmptyOrNonVideoDirs++;
			}
			return 0;
		}

		let foundCount = 0;
		childDirs.sort((a, b) => a.localeCompare(b, 'pt-BR'));
		for (const childDir of childDirs) {
			foundCount += visit(childDir, nextStatus, nextLabel, depth + 1);
		}

		if (depth > 0 && mappedEntry === undefined && foundCount === 0) {
			stats.ignoredEmptyOrNonVideoDirs++;
		}

		return foundCount;
	}

	for (const rawInput of inputPaths) {
		const resolved = cleanInputPath(rawInput);
		if (!fs.existsSync(resolved)) {
			throw new Error(`Pasta não encontrada: "${resolved}"`);
		}
		const stat = fs.statSync(resolved);
		if (!stat.isDirectory()) {
			throw new Error(`Caminho não é uma pasta: "${resolved}"`);
		}
		visit(resolved, forcedStatusId, '', 0);
	}

	return {
		movies,
		unformatted,
		nonMovies,
		coveredStatuses,
		stats
	};
}

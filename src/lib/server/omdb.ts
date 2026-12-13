export interface OmdbRatings {
	imdbRating: number | null;
	metascore: number | null;
	tomatometer: number | null;
}

interface OmdbApiResponse {
	Response?: string;
	Error?: string;
	imdbRating?: string;
	Metascore?: string;
	Ratings?: Array<{ Source?: string; Value?: string }>;
}

function parseFloatRating(raw: string | undefined): number | null {
	if (!raw || raw === 'N/A') return null;
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseIntRating(raw: string | undefined): number | null {
	if (!raw || raw === 'N/A') return null;
	const parsed = Number.parseInt(raw, 10);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parseTomatometer(ratings: OmdbApiResponse['Ratings']): number | null {
	if (!ratings) return null;
	const rt = ratings.find((entry) => entry.Source === 'Rotten Tomatoes');
	if (!rt?.Value || rt.Value === 'N/A') return null;
	const match = rt.Value.match(/^(\d+)%$/);
	if (!match) return null;
	const parsed = Number.parseInt(match[1], 10);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export async function fetchOmdbRatings(
	imdbId: string | null | undefined,
	apiKey: string | undefined,
	timeoutMs = 8_000
): Promise<OmdbRatings | null> {
	if (!imdbId || !apiKey) return null;

	const url = new URL('https://www.omdbapi.com/');
	url.searchParams.set('i', imdbId.trim());
	url.searchParams.set('apikey', apiKey.trim());

	try {
		const response = await fetch(url, {
			signal: AbortSignal.timeout(timeoutMs)
		});
		if (!response.ok) {
			console.warn(`OMDb HTTP ${response.status} for ${imdbId}`);
			return null;
		}

		const data = (await response.json()) as OmdbApiResponse;
		if (data.Response === 'False') {
			return null;
		}

		return {
			imdbRating: parseFloatRating(data.imdbRating),
			metascore: parseIntRating(data.Metascore),
			tomatometer: parseTomatometer(data.Ratings)
		};
	} catch (err) {
		console.warn(`OMDb fetch failed for ${imdbId}:`, err);
		return null;
	}
}

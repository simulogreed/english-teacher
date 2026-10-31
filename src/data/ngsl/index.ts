import ngslTopWords from "./ngslTopWords.json";

/**
 * Official New General Service List (NGSL), top section, lemmatized headwords
 * in SFI-rank order (most frequent first). Vendored from
 * `mission/assets/ngsl/NGSL_12_stats.csv` (NGSL_12_stats.csv; downloaded
 * 2026-10-24 from https://www.newgeneralservicelist.com/s/NGSL_12_stats.csv).
 *
 * The full list has 2 809 unique lemmas; level profiles slice it into top-N
 * lists and cap the prompt words (see `src/lib/reader/level.ts`).
 */
export const NGSL_TOP_WORDS: readonly string[] = ngslTopWords.map((word) => word.toLowerCase());

export const NGSL_SOURCE_URL = "https://www.newgeneralservicelist.com/";

export const NGSL_LICENSE = "CC BY-SA 4.0";

export const NGSL_TOP_N_SIZE = 2809;

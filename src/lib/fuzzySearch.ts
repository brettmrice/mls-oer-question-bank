export interface VocabEntry {
  word: string;
  freq: number;
}

export class VocabularyIndex {
  readonly entries: VocabEntry[];
  readonly wordSet: Set<string>;
  readonly byLength: Map<number, VocabEntry[]>;

  constructor(raw: Array<[string, number]>) {
    this.entries = [];
    this.wordSet = new Set<string>();
    this.byLength = new Map<number, VocabEntry[]>();

    for (const [rawWord, rawFreq] of raw) {
      if (typeof rawWord !== 'string') continue;
      const word = rawWord.toLowerCase().trim();
      if (!word || this.wordSet.has(word)) continue;
      const freq = Number.isFinite(rawFreq) ? rawFreq : 1;
      const entry: VocabEntry = { word, freq };
      this.entries.push(entry);
      this.wordSet.add(word);

      const len = word.length;
      let bucket = this.byLength.get(len);
      if (!bucket) {
        bucket = [];
        this.byLength.set(len, bucket);
      }
      bucket.push(entry);
    }
  }
}

/**
 * Restricted Damerau-Levenshtein (optimal string alignment) distance with early exit.
 * Returns `maxDist + 1` if the distance exceeds `maxDist`.
 */
export function damerauLevenshteinWithin(a: string, b: string, maxDist: number): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  if (lenA === 0) return lenB <= maxDist ? lenB : maxDist + 1;
  if (lenB === 0) return lenA <= maxDist ? lenA : maxDist + 1;

  let prevPrev = new Int32Array(lenB + 1);
  let prev = new Int32Array(lenB + 1);
  let curr = new Int32Array(lenB + 1);

  for (let j = 0; j <= lenB; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);

    for (let j = 1; j <= lenB; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;

      let val = prev[j] + 1; // deletion
      const ins = curr[j - 1] + 1; // insertion
      if (ins < val) val = ins;
      const sub = prev[j - 1] + cost; // substitution
      if (sub < val) val = sub;

      if (
        i > 1 &&
        j > 1 &&
        ca === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === cb
      ) {
        const trans = prevPrev[j - 2] + 1; // transposition
        if (trans < val) val = trans;
      }

      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }

    if (rowMin > maxDist) {
      return maxDist + 1;
    }

    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[lenB] <= maxDist ? prev[lenB] : maxDist + 1;
}

export interface FuzzyMatch {
  word: string;
  freq: number;
  distance: number;
}

/**
 * Find vocabulary words within edit distance `maxDist` of `token`,
 * sorted by distance ASC then frequency DESC.
 */
export function findFuzzyMatches(
  token: string,
  vocab: VocabularyIndex,
  maxDist: number,
  limit = 8,
): FuzzyMatch[] {
  const lower = token.toLowerCase();
  const minLen = Math.max(2, lower.length - maxDist);
  const maxLen = lower.length + maxDist;
  const matches: FuzzyMatch[] = [];

  for (let len = minLen; len <= maxLen; len++) {
    const bucket = vocab.byLength.get(len);
    if (!bucket) continue;
    for (const entry of bucket) {
      const dist = damerauLevenshteinWithin(lower, entry.word, maxDist);
      if (dist <= maxDist) {
        matches.push({ word: entry.word, freq: entry.freq, distance: dist });
      }
    }
  }

  matches.sort((a, b) => a.distance - b.distance || b.freq - a.freq || a.word.localeCompare(b.word));
  return matches.slice(0, limit);
}

/**
 * Expand a single search token into `[originalToken, ...fuzzyMatches]` using:
 * - 1-3 chars: exact only (protects clinical acronyms like IgG, RBC, HIV)
 * - 4-6 chars: edit distance <= 1 (falls back to distance 2 for 6-char tokens if no dist 0/1 match)
 * - 7+ chars: edit distance <= 2
 */
export function expandSearchToken(
  token: string,
  vocab: VocabularyIndex | null,
  maxVariants = 5,
): string[] {
  const trimmed = token.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();

  if (!vocab || lower.length < 4) {
    return [trimmed];
  }

  const baseMaxDist = lower.length >= 7 ? 2 : 1;
  let matches = findFuzzyMatches(lower, vocab, baseMaxDist, maxVariants + 2);

  // If a 6-char token has no exact or distance-1 match (e.g. "bacilu" -> "bacillus"),
  // allow a distance-2 fallback.
  if (lower.length === 6 && matches.length === 0) {
    matches = findFuzzyMatches(lower, vocab, 2, maxVariants);
  }

  const out: string[] = [trimmed];
  const seen = new Set<string>([lower]);

  for (const m of matches) {
    if (seen.has(m.word)) continue;
    seen.add(m.word);
    out.push(m.word);
    if (out.length >= maxVariants) break;
  }

  return out;
}

export interface ActiveWordRange {
  activeWord: string;
  start: number;
  end: number;
}

/**
 * Extract the whitespace-delimited word currently under/before `cursorPos`.
 */
export function getActiveWordAtCursor(value: string, cursorPos: number): ActiveWordRange {
  const clamped = Math.max(0, Math.min(cursorPos, value.length));
  let start = clamped;
  while (start > 0 && !/\s/.test(value[start - 1])) {
    start--;
  }
  let end = clamped;
  while (end < value.length && !/\s/.test(value[end])) {
    end++;
  }
  return {
    activeWord: value.slice(start, end),
    start,
    end,
  };
}

/**
 * Return up to `limit` autocomplete word suggestions (prefix matches first, then fuzzy matches)
 * for the active word at `cursorPos`, starting at 2+ characters.
 */
export function getAutocompleteSuggestions(
  value: string,
  cursorPos: number,
  vocab: VocabularyIndex | null,
  limit = 8,
): ActiveWordRange & { suggestions: string[] } {
  const range = getActiveWordAtCursor(value, cursorPos);
  const lower = range.activeWord.toLowerCase();

  if (!vocab || lower.length < 2) {
    return { ...range, suggestions: [] };
  }

  const suggestions: string[] = [];
  const seen = new Set<string>();

  // Tier 1: Prefix matches (entries are already sorted by frequency DESC)
  for (const entry of vocab.entries) {
    if (entry.word.startsWith(lower)) {
      seen.add(entry.word);
      suggestions.push(entry.word);
      if (suggestions.length >= limit) {
        return { ...range, suggestions };
      }
    }
  }

  // Tier 2: Fuzzy matches (full word + misspelled prefix) when prefix matches don't fill the list
  if (lower.length >= 3 && suggestions.length < limit) {
    const maxDist = lower.length >= 6 ? 2 : 1;
    const fuzzy = findFuzzyMatches(lower, vocab, maxDist, limit * 2);
    for (const m of fuzzy) {
      if (seen.has(m.word)) continue;
      seen.add(m.word);
      suggestions.push(m.word);
      if (suggestions.length >= limit) break;
    }
  }

  // Tier 2b: Fuzzy prefix matches for mid-word typos (e.g. "baccil" -> "bacillus")
  if (lower.length >= 4 && suggestions.length < limit) {
    const prefixMaxDist = 1;
    for (const entry of vocab.entries) {
      if (seen.has(entry.word) || entry.word.length < lower.length - 1) continue;
      const pSame = entry.word.slice(0, lower.length);
      const pShort = entry.word.slice(0, lower.length - 1);
      if (
        damerauLevenshteinWithin(lower, pSame, prefixMaxDist) <= prefixMaxDist ||
        damerauLevenshteinWithin(lower, pShort, prefixMaxDist) <= prefixMaxDist
      ) {
        seen.add(entry.word);
        suggestions.push(entry.word);
        if (suggestions.length >= limit) break;
      }
    }
  }

  return { ...range, suggestions };
}

export function applyAutocompleteSuggestion(
  value: string,
  start: number,
  end: number,
  suggestion: string,
): { nextValue: string; nextCursorPos: number } {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const nextValue = `${before}${suggestion}${after}`;
  const nextCursorPos = start + suggestion.length;
  return { nextValue, nextCursorPos };
}

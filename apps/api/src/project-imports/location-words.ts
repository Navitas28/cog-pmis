import type { LocationLevelDef, VerticalPack } from "@pmis/shared";

/** A location named in a piece of text, of one node type of the pack. */
export interface LocationHit {
  nodeType: string;
  /** Same key, same location: "Ground floor" and "Ground Floor" share one. */
  key: string;
  /** The name the location gets. */
  name: string;
  /** The part of its code after the node type's prefix: "A" for Tower A, "G" for Ground floor. */
  shortCode: string;
  /** Position among locations of its type, bottom up; a string for identifiers ("A", "B"). */
  order: number | string;
  /** The words as the text wrote them. */
  raw: string;
  /** When the words look like a misspelling of a level, the location of that level ("Third floor" for "Tird floor"). */
  typoOf?: LocationLevelHit;
  /** True when misspelt words were taken as the level they likely mean (set by the classifier, not the matcher). */
  corrected?: boolean;
}

/** The location of a level of the pack, as a hit names it. */
export type LocationLevelHit = Pick<LocationHit, "key" | "name" | "shortCode" | "order">;

interface Token {
  word: string;
  raw: string;
  start: number;
  end: number;
}

const IDENTIFIER = /^([a-z]|\d{1,3}|[a-z]\d{1,2}|\d{1,2}[a-z])$/i;
const NUMBERED = /^(\d{1,3})(st|nd|rd|th)?$/i;
const capitalise = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function tokens(text: string): Token[] {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ word: m[0].toLowerCase(), raw: m[0], start: m.index, end: m.index + m[0].length }));
}

/** Edit distance with adjacent swaps (Damerau, optimal string alignment). */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}

/**
 * Finds the locations a text names, using only the words of the vertical pack's node types. Several locations of one
 * type may come back ("Ground floor to First Floor"); the caller picks.
 */
export class LocationWordMatcher {
  private readonly types: { key: string; markers: Set<string>; levels: LocationLevelDef[]; phrases: { words: string[]; level: number }[] }[];

  constructor(pack: VerticalPack) {
    this.types = pack.nodeTypes
      .filter((t) => t.words)
      .map((t) => {
        const levels = t.words!.levels ?? [];
        const phrases = levels.flatMap((l, level) => l.words.map((w) => ({ words: tokens(w).map((x) => x.word), level })));
        // Longest phrases first, so "lift machine room" wins over a shorter phrase inside it.
        phrases.sort((a, b) => b.words.length - a.words.length);
        return { key: t.key, markers: new Set(t.words!.markers.map((m) => m.toLowerCase())), levels, phrases };
      });
  }

  /** Whether the pack has any location words at all. */
  get empty(): boolean {
    return this.types.length === 0;
  }

  /** The node types a classification name stands for ("Tower" names the tower type through its marker). */
  typeNamed(name: string): string | null {
    const words = tokens(name).map((t) => t.word);
    return this.types.find((t) => words.some((w) => t.markers.has(w) || w === t.key))?.key ?? null;
  }

  /** Locations named in a text, in the order they appear. */
  find(text: string, onlyType?: string): LocationHit[] {
    const toks = tokens(text);
    const hits: LocationHit[] = [];
    for (const type of this.types) {
      if (onlyType && type.key !== onlyType) continue;
      const used = new Set<number>();
      const found: { at: number; hit: LocationHit }[] = [];
      const take = (from: number, to: number, hit: Omit<LocationHit, "nodeType" | "raw">) => {
        for (let k = from; k <= to; k++) used.add(k);
        found.push({ at: from, hit: { nodeType: type.key, raw: text.slice(toks[from]!.start, toks[to]!.end), ...hit } });
      };
      const level = (index: number): LocationLevelHit => {
        const l = type.levels[index]!;
        return { key: `${type.key}:level:${l.code}`, name: l.name, shortCode: l.code, order: index };
      };
      const numbered = (n: number, marker: string) => {
        const index = type.levels.findIndex((l) => l.number === n);
        return index >= 0 ? level(index) : { key: `${type.key}:number:${n}`, name: `${capitalise(marker)} ${n}`, shortCode: String(n), order: 1000 + n };
      };

      // Level words: "Basement", "Ground floor", "lift machine room".
      for (let i = 0; i < toks.length; i++) {
        if (used.has(i)) continue;
        const phrase = type.phrases.find((p) => p.words.every((w, k) => toks[i + k]?.word === w && !used.has(i + k)));
        if (!phrase) continue;
        const last = i + phrase.words.length - 1;
        const markerAfter = toks[last + 1] && type.markers.has(toks[last + 1]!.word) && !used.has(last + 1);
        if (markerAfter) take(i, last + 1, level(phrase.level));
        else if (type.levels[phrase.level]!.standalone) take(i, last, level(phrase.level));
      }
      // Markers: "Tower A", "Floor 3", "3rd floor", and a misspelt level word before one ("Tird floor").
      for (let i = 0; i < toks.length; i++) {
        if (used.has(i) || !type.markers.has(toks[i]!.word)) continue;
        const marker = toks[i]!.word;
        const next = toks[i + 1] && !used.has(i + 1) ? toks[i + 1]! : null;
        const prev = toks[i - 1] && !used.has(i - 1) ? toks[i - 1]! : null;
        if (type.levels.length) {
          const after = next && NUMBERED.exec(next.word);
          const before = prev && NUMBERED.exec(prev.word);
          if (after) take(i, i + 1, numbered(Number(after[1]), marker));
          else if (before) take(i - 1, i, numbered(Number(before[1]), marker));
          else if (prev && /^\p{L}{3,}$/u.test(prev.word)) {
            const guess = this.guess(type.levels, prev.word);
            if (guess !== null) {
              const words = `${prev.word} ${marker}`;
              take(i - 1, i, { key: `${type.key}:typo:${words}`, name: capitalise(words), shortCode: prev.word.toUpperCase(), order: guess, typoOf: level(guess) });
            }
          }
        } else if (next && IDENTIFIER.test(next.word)) {
          const id = next.raw.toUpperCase();
          take(i, i + 1, { key: `${type.key}:${marker}:${id}`, name: `${capitalise(marker)} ${id}`, shortCode: id, order: id });
        }
      }
      hits.push(...found.sort((a, b) => a.at - b.at).map((f) => f.hit));
    }
    return hits;
  }

  /** The level a misspelt word most likely means: a word it begins ("eleven" for "eleventh") or one a typo away. */
  private guess(levels: LocationLevelDef[], word: string): number | null {
    let best: { level: number; score: number } | null = null;
    levels.forEach((l, level) => {
      for (const w of l.words) {
        if (!/^\p{L}+$/u.test(w)) continue;
        const score = w.startsWith(word) ? w.length - word.length : distance(word, w) <= (w.length >= 7 ? 2 : 1) ? distance(word, w) : Infinity;
        if (score < (best?.score ?? Infinity)) best = { level, score };
      }
    });
    return (best as { level: number } | null)?.level ?? null;
  }
}

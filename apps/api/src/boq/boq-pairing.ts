/**
 * Pairing the items of a BOQ file with draft BOQ items whose codes differ (plan C7, shortcut 91): a project import
 * made the drafts with codes from the schedule's outline numbers ("1.2.3"), and the contract BOQ numbers them its own
 * way ("CON-3"). Pure and deterministic, so the dry run, the pairing screen and the commit see the same pairs.
 */

/** One row on either side: a file row (keyed by its code) or a draft item (keyed by its id). */
export interface PairingRow {
  key: string;
  code: string;
  name: string;
  /** The key of its parent on the same side, or null at the top. */
  parentKey: string | null;
}

export interface PairingInput {
  file: readonly PairingRow[];
  drafts: readonly PairingRow[];
  /** Pairs people made: kept as they are, before any other. Pairs naming a row that is not there are left out. */
  pinned?: readonly { fileKey: string; draftKey: string }[];
}

export interface ProposedPair {
  fileKey: string;
  draftKey: string;
  by: "manual" | "code" | "name";
  /** 0 to 1. */
  score: number;
  /** Why, for people. */
  reasons: string[];
}

/** A file row left unpaired because more than one candidate had its best score, or its best candidate was as good for another row. */
export interface AmbiguousRow {
  fileKey: string;
  /** The draft items it tied on, by code. */
  draftKeys: string[];
  score: number;
}

export interface PairingResult {
  pairs: ProposedPair[];
  ambiguous: AmbiguousRow[];
  unpairedFile: string[];
  unpairedDrafts: string[];
}

const codeKey = (code: string) => code.trim().toLowerCase();

/** The lowest score proposed as a pair; below it the rows are left for people to pair. */
export const MIN_PAIR_SCORE = 0.6;
/** Weight of the names in a score; the rest is whether the parents are paired with each other. */
const NAME_WEIGHT = 0.85;
/** A one-word name other than a number, found in a longer name but not at its start, counts this much of a match. */
const LONE_WORD = 0.5;
/** Added to a name score when the longer name starts with the shorter one. */
const AT_START = 0.05;
/** A near word (a typo, a plural) counts a little less than the same word, so the exact spelling wins a tie. */
const NEAR_WORD = 0.9;

/** Words that say nothing about which item it is. */
const STOP_WORDS = new Set(["a", "an", "the", "of", "in", "and", "for", "with", "by", "at", "on", "as", "per", "all", "to", "or", "from", "into", "etc"]);

/**
 * Words of a name: lower case, numbers kept whole ("1.5", "1:5:10") and trailing zeros dropped ("3.00" is "3"),
 * dotted abbreviations as one word ("P.C.C." is "pcc").
 */
export function nameWords(name: string): string[] {
  const plain = name
    .toLowerCase()
    .replace(/\b(?:[a-z]\.){2,}/g, (m) => `${m.replace(/\./g, "")} `)
    .replace(/&/g, " and ");
  const words = plain.match(/\d+(?:[.:]\d+)*|[a-z]+/g) ?? [];
  const out = words.map((w) => (/^\d+(\.\d+)?$/.test(w) ? String(Number(w)) : w));
  const meaningful = out.filter((w) => !STOP_WORDS.has(w));
  return meaningful.length ? meaningful : out;
}

/** Edit distance, stopping early once it is over `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]!);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** Words alike enough to be a typo or a plural of each other: letters only, at least 4 long. */
function near(a: string, b: string): boolean {
  if (!/^[a-z]+$/.test(a) || !/^[a-z]+$/.test(b) || Math.min(a.length, b.length) < 4) return false;
  return distance(a, b, Math.min(a.length, b.length) >= 8 ? 2 : 1) <= (Math.min(a.length, b.length) >= 8 ? 2 : 1);
}

/** How alike two names are, 0 to 1, with what matched. */
export interface NameSimilarity {
  score: number;
  /** Words of the shorter name found in the other (a near word counts NEAR_WORD). */
  matched: number;
  /** Words of the shorter name. */
  of: number;
  /** Near words, as "shorter ~ longer". */
  near: string[];
  /** The longer name starts with the shorter one's words, in order (a task name that is the head of a BOQ text). */
  atStart: boolean;
}

/**
 * Name similarity: the words of the shorter name looked up in the longer one (the same word, a near word, or two
 * words written as one, "hardrock" for "hard rock"), each word used once. The score is mostly how much of the shorter
 * name is found (a BOQ text often says much more than a schedule task name), and partly the share of both names,
 * with a little more when the longer name starts with the shorter one.
 */
export function nameSimilarity(a: string, b: string): NameSimilarity {
  let x = nameWords(a);
  let y = nameWords(b);
  if (x.length > y.length) [x, y] = [y, x];
  if (!x.length) return { score: 0, matched: 0, of: 0, near: [], atStart: false };
  const used = new Set<number>();
  let matched = 0;
  // Two words written as one are one word of the longer name.
  let joinedPairs = 0;
  const nearWords: string[] = [];
  const free = (j: number) => j < y.length && !used.has(j);
  for (const w of x) {
    const same = y.findIndex((v, j) => free(j) && v === w);
    if (same >= 0) {
      used.add(same);
      matched += 1;
      continue;
    }
    const joined = y.findIndex((v, j) => free(j) && free(j + 1) && v + y[j + 1] === w);
    if (joined >= 0) {
      used.add(joined).add(joined + 1);
      matched += 1;
      joinedPairs++;
      continue;
    }
    const alike = y.findIndex((v, j) => free(j) && near(w, v));
    if (alike >= 0) {
      used.add(alike);
      matched += NEAR_WORD;
      nearWords.push(`${w} ~ ${y[alike]}`);
    }
  }
  // One plain word somewhere in a longer text is weak evidence ("Slabs" in a concrete item's text); a number is not.
  const lone = x.length === 1 && y.length > 1 && /^[a-z]+$/.test(x[0]!) && !(y[0] === x[0] || near(x[0]!, y[0]!));
  const containment = (matched / x.length) * (lone ? LONE_WORD : 1);
  const dice = (2 * matched) / (x.length + y.length - joinedPairs);
  const atStart = y.length > x.length && x.every((w, i) => y[i] === w || near(w, y[i]!));
  return { score: Math.min(1, 0.7 * containment + 0.3 * dice + (atStart ? AT_START : 0)), matched, of: x.length, near: nearWords, atStart };
}

interface Candidate {
  file: PairingRow;
  draft: PairingRow;
  score: number;
  reasons: string[];
}

const nameReason = (name: NameSimilarity) => `Names match: ${words(name.matched)} of ${name.of} ${name.of === 1 ? "word" : "words"}${name.atStart ? ", at the start" : ""}${name.near.length ? ` (${name.near.join(", ")})` : ""}`;

const round2 = (n: number) => Math.round(n * 100) / 100;
const words = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * Pairs file rows with draft items one to one: the same code first, then by name, top down, so a row's parent is
 * paired before the row and repeated names ("upto 1.5 m depth" under three items) go to the draft under the paired
 * parent. A score is the name similarity plus a share for parents paired with each other (or both at the top); the
 * highest scores are taken first. A row whose best score is shared by two candidates is not paired (ambiguous); a
 * draft item with sub-items is never paired with a file row without them; and no pair crosses pairs already made: when
 * an ancestor on one side is paired, the other side's row must be under its partner.
 */
export function pairBoqItems(input: PairingInput): PairingResult {
  const pairs: ProposedPair[] = [];
  const ambiguous: AmbiguousRow[] = [];
  const fileToDraft = new Map<string, string>();
  const draftToFile = new Map<string, string>();
  const draftTaken = new Set<string>();
  const pair = (fileKey: string, draftKey: string) => {
    fileToDraft.set(fileKey, draftKey);
    draftToFile.set(draftKey, fileKey);
    draftTaken.add(draftKey);
  };
  const take = (p: ProposedPair) => {
    pairs.push(p);
    pair(p.fileKey, p.draftKey);
  };

  const draftsByKey = new Map(input.drafts.map((x) => [x.key, x]));
  const fileByKey = new Map(input.file.map((x) => [x.key, x]));
  for (const pin of input.pinned ?? []) {
    if (!fileByKey.has(pin.fileKey) || !draftsByKey.has(pin.draftKey) || fileToDraft.has(pin.fileKey) || draftTaken.has(pin.draftKey)) continue;
    // Scored once every pin is in, so a pin under a pinned parent counts it.
    take({ fileKey: pin.fileKey, draftKey: pin.draftKey, by: "manual", score: 0, reasons: [] });
  }

  const draftByCode = new Map(input.drafts.map((x) => [codeKey(x.code), x]));
  for (const row of input.file) {
    const draft = draftByCode.get(codeKey(row.code));
    if (draft && !fileToDraft.has(row.key) && !draftTaken.has(draft.key)) take({ fileKey: row.key, draftKey: draft.key, by: "code", score: 1, reasons: [`Same code ${row.code}`] });
  }

  // The name similarity and, for a share, whether the parents are paired with each other (or both at the top).
  const judge = (row: PairingRow, draft: PairingRow) => {
    const name = nameSimilarity(row.name, draft.name);
    const bothTop = !row.parentKey && !draft.parentKey;
    const parentsPaired = !!row.parentKey && !!draft.parentKey && fileToDraft.get(row.parentKey) === draft.parentKey;
    const score = round2(NAME_WEIGHT * name.score + (1 - NAME_WEIGHT) * (bothTop || parentsPaired ? 1 : 0));
    const reasons = [name.matched ? nameReason(name) : "Names share no word"];
    if (parentsPaired) reasons.push(`Parents paired: ${fileByKey.get(row.parentKey!)?.code} with ${draftsByKey.get(draft.parentKey!)?.code}`);
    if (bothTop) reasons.push("Both at the top");
    return { name, score, reasons };
  };
  for (const p of pairs) {
    if (p.by !== "manual") continue;
    const j = judge(fileByKey.get(p.fileKey)!, draftsByKey.get(p.draftKey)!);
    p.score = j.score;
    p.reasons = j.reasons;
  }

  const draftParents = new Set(input.drafts.flatMap((x) => (x.parentKey ? [x.parentKey] : [])));
  const fileParents = new Set(input.file.flatMap((x) => (x.parentKey ? [x.parentKey] : [])));
  const ancestors = (row: PairingRow, byKey: Map<string, PairingRow>) => {
    const out: string[] = [];
    for (let p = row.parentKey; p && out.length < 100 && !out.includes(p); p = byKey.get(p)?.parentKey ?? null) out.push(p);
    return out;
  };
  const depth = (row: PairingRow) => ancestors(row, fileByKey).length;
  // A pair keeps the trees apart: an ancestor of either side paired already must be paired with an ancestor of the other.
  const outside = (row: PairingRow, draft: PairingRow) => {
    const fileUp = ancestors(row, fileByKey);
    const draftUp = ancestors(draft, draftsByKey);
    return draftUp.some((a) => draftToFile.has(a) && !fileUp.includes(draftToFile.get(a)!)) || fileUp.some((a) => fileToDraft.has(a) && !draftUp.includes(fileToDraft.get(a)!));
  };
  const order = new Map(input.file.map((x, i) => [x.key, i]));
  const rounds = new Map<number, PairingRow[]>();
  for (const row of input.file) if (!fileToDraft.has(row.key)) rounds.set(depth(row), [...(rounds.get(depth(row)) ?? []), row]);

  for (const level of [...rounds.keys()].sort((a, b) => a - b)) {
    const candidates: Candidate[] = [];
    for (const row of rounds.get(level)!) {
      for (const draft of input.drafts) {
        if (draftTaken.has(draft.key)) continue;
        if (draftParents.has(draft.key) && !fileParents.has(row.key)) continue;
        if (outside(row, draft)) continue;
        const { name, score, reasons } = judge(row, draft);
        if (!name.matched || score < MIN_PAIR_SCORE) continue;
        candidates.push({ file: row, draft, score, reasons });
      }
    }
    candidates.sort((a, b) => b.score - a.score || order.get(a.file.key)! - order.get(b.file.key)! || a.draft.code.localeCompare(b.draft.code));
    const taken: ProposedPair[] = [];
    const blockedFile = new Set<string>();
    const free = (c: Candidate) => !fileToDraft.has(c.file.key) && !draftTaken.has(c.draft.key) && !blockedFile.has(c.file.key);
    for (const c of candidates) {
      if (!free(c)) continue;
      // Every free candidate with the same score reachable through a shared row: more than one is a tie.
      const tied = [c];
      for (let i = 0; i < tied.length; i++) {
        for (const o of candidates) {
          if (o.score !== c.score || tied.includes(o) || !free(o)) continue;
          if (tied.some((t) => t.file.key === o.file.key || t.draft.key === o.draft.key)) tied.push(o);
        }
      }
      if (tied.length > 1) {
        for (const fileKey of [...new Set(tied.map((t) => t.file.key))]) {
          ambiguous.push({ fileKey, draftKeys: tied.filter((t) => t.file.key === fileKey).sort((a, b) => a.draft.code.localeCompare(b.draft.code)).map((t) => t.draft.key), score: c.score });
          blockedFile.add(fileKey);
        }
        // Contested draft items wait for people too.
        for (const t of tied) draftTaken.add(t.draft.key);
        continue;
      }
      const p: ProposedPair = { fileKey: c.file.key, draftKey: c.draft.key, by: "name", score: c.score, reasons: c.reasons };
      pair(p.fileKey, p.draftKey);
      taken.push(p);
    }
    pairs.push(...taken.sort((a, b) => order.get(a.fileKey)! - order.get(b.fileKey)!));
  }

  const pairedFile = new Set(pairs.map((p) => p.fileKey));
  const pairedDrafts = new Set(pairs.map((p) => p.draftKey));
  ambiguous.sort((a, b) => order.get(a.fileKey)! - order.get(b.fileKey)!);
  return {
    pairs,
    ambiguous,
    unpairedFile: input.file.filter((x) => !pairedFile.has(x.key)).map((x) => x.key),
    unpairedDrafts: input.drafts.filter((x) => !pairedDrafts.has(x.key)).map((x) => x.key),
  };
}

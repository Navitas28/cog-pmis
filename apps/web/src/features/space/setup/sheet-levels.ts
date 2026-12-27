/**
 * Which levels a sheet shows, proposed from its name ("typical floor plan2,4,5,8,9 & 10", "Ground floor plan"). The person
 * confirms or changes it: a file name is a hint, not a fact.
 */
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const NAMED = ["basement", "stilt", "podium", "ground", "terrace", "roof", "mezzanine"];

/** The level numbers a name lists: "2,4 & 6", "2 to 5", "2-5", "first". Dates and sheet numbers (long runs) are dropped. */
export function levelNumbers(name: string): number[] {
  let text = name.toLowerCase().replace(/[.](dwg|dxf)$/, "").replace(/\d{1,2}([./])\d{1,2}\1\d{2,4}/g, " ").replace(/\d{3,}/g, " ");
  const out = new Set<number>();
  ORDINALS.forEach((w, i) => {
    if (new RegExp(`\\b${w}|${w}floor`).test(text)) out.add(i + 1);
  });
  text = text.replace(/(\d{1,2})\s*(?:to|-)\s*(\d{1,2})/g, (_, a: string, b: string) => {
    for (let n = Number(a); n <= Number(b) && n < 100; n++) out.add(n);
    return " ";
  });
  for (const m of text.matchAll(/\d{1,2}/g)) out.add(Number(m[0]));
  return [...out].sort((a, b) => a - b);
}

export function proposeLevels(sheetName: string, levels: readonly { id: string; name: string }[]): string[] {
  const name = sheetName.toLowerCase();
  const words = NAMED.filter((w) => name.includes(w));
  const numbers = levelNumbers(sheetName);
  return levels
    .filter((l) => {
      const level = l.name.toLowerCase();
      if (words.some((w) => level.includes(w))) return true;
      if (NAMED.some((w) => level.includes(w))) return false;
      const n = /\d+/.exec(level);
      return !!n && numbers.includes(Number(n[0]));
    })
    .map((l) => l.id);
}

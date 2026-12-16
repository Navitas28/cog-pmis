/**
 * The narration lexicon: how written narration is turned into words the voice reads well.
 * Captions keep the written form ("BOQ", "₹3.84 Cr", "1.1.a"); only the text sent to the voice changes.
 * Text normalisation, not custom pronunciations, because en-IN support for those is unconfirmed (docs/generate-video.md).
 * The rules follow the pronunciation list in docs/video-series.md, section 7.
 */

/**
 * How the voice is asked to say the company name. The product owner decided (16 December 2026) that the voice reads
 * the plain word correctly ("cog-nec-TO"), so it is sent as written; a respelling would go here, and only here.
 */
export const COGNECTO_SPOKEN = "Cognecto";

export const LEXICON: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bCognecto\b/g, COGNECTO_SPOKEN],
  // Amounts in the app's short Indian form: "₹3.84 Cr" is "3.84 crore rupees", "₹12.5 L" is "12.5 lakh rupees".
  [/₹\s?([\d.,]+)\s?Cr\b/g, "$1 crore rupees"],
  [/₹\s?([\d.,]+)\s?L\b/g, "$1 lakh rupees"],
  [/₹\s?([\d.,]+)/g, "$1 rupees"],
  // A header that names its currency: "Rate (Rs)".
  [/\(Rs\)/g, "in rupees"],
  // Chainage: "0+000" is "kilometre 0", "3+850" is "3 plus 850" (docs/video-series.md, section 7).
  [/\b(\d+)\+000\b/g, "kilometre $1"],
  [/\b(\d+)\+(\d{3})\b/g, "$1 plus $2"],
  // Item codes are read in parts: "1.1.a" is "one point one point a", never a decimal.
  [/\b(\d+)\.(\d+)\.([a-z])\b/g, "$1 point $2 point $3"],
  // Video numbers: "video 3.4" is "video three point four".
  [/\bvideo (\d+)\.(\d+)\b/g, "video $1 point $2"],
  // Measurement and variation numbers: "M-001" is "M one", "V-002" is "V two".
  [/\b([MV])-0*(\d+)\b/g, "$1 $2"],
  // A running bill is also called an R A bill.
  [/\bRA bill/g, "R A bill"],
  [/\bBOQs\b/g, "B O Qs"],
  [/\bBOQ\b/g, "B O Q"],
  [/\bQS\b/g, "Q S"],
  [/\bMS Project\b/g, "M S Project"],
  [/\bRCC\b/g, "R C C"],
  [/\bPCC\b/g, "P C C"],
  [/\bWBS\b/g, "W B S"],
  [/\bMPX\b/g, "M P X"],
  [/\bP6\b/g, "P six"],
  [/\bXER\b/g, "X E R"],
  // Road layers.
  [/\bGSB\b/g, "G S B"],
  [/\bWMM\b/g, "W M M"],
  [/\bDBM\b/g, "D B M"],
  [/\bBC\b/g, "B C"],
  [/\bKML\b/g, "K M L"],
  [/\bLHS\b/g, "left side"],
  [/\bRHS\b/g, "right side"],
  // "Item No." would be read as the word "no".
  [/\bItem No\./g, "Item Number"],
];

/** The words the voice reads for a line of narration. */
export function speakable(text: string) {
  return LEXICON.reduce((t, [pattern, replacement]) => t.replace(pattern, replacement), text);
}

/** Changes whenever a rule changes, so cached clips made with older rules are not reused. */
export const LEXICON_VERSION = LEXICON.map(([p, r]) => `${p.source}/${p.flags}=>${r}`).join("\n");

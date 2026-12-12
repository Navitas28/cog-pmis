/**
 * Phone numbers for phone login (ADR 0016). Stored and compared in E.164 form: "+" and 8 to 15 digits, for example +919845012345.
 * A number typed without a country code is read as an Indian mobile number, the first market.
 */

export const PHONE_E164 = /^\+[1-9]\d{7,14}$/;

/** Digits a one-time code has. */
export const OTP_LENGTH = 6;

/**
 * Turns what a person typed into E.164, or null when it is not a phone number.
 * Accepts spaces, dashes, dots and brackets; "+91 98450 12345", "098450 12345", "919845012345" and "9845012345" are the same number.
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  if (!/^[+\d\s\-.()]+$/.test(trimmed)) return null;
  const plus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (plus) return PHONE_E164.test(`+${digits}`) ? `+${digits}` : null;
  const indian = /^(?:0|91)?([6-9]\d{9})$/.exec(digits);
  if (indian) return `+91${indian[1]}`;
  return null;
}

/** "+919845012345" as "+91 98450 12345"; other countries as "+<country and number>" unchanged. */
export function formatPhone(e164: string): string {
  const indian = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return indian ? `+91 ${indian[1]} ${indian[2]}` : e164;
}

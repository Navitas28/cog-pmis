import { type CountryCode, getCountries, getCountryCallingCode, getExampleNumber, isSupportedCountry, parsePhoneNumberFromString } from "libphonenumber-js/mobile";
import examples from "libphonenumber-js/mobile/examples";

/**
 * Phone numbers for phone login (ADR 0016). Stored and compared in E.164 form: "+" and 8 to 15 digits, for example +919845012345.
 * A number typed without a country code is read in the country picked next to it, India by default, the first market.
 * Parsing and validation come from libphonenumber-js with its mobile metadata, so only numbers that can get an SMS pass.
 */

export const PHONE_E164 = /^\+[1-9]\d{7,14}$/;

/** Digits a one-time code has. */
export const OTP_LENGTH = 6;

export const DEFAULT_PHONE_COUNTRY = "IN";

/** A country a phone number can be picked in: its ISO 3166 code and calling code, India first, then by code. */
export interface PhoneCountry {
  code: string;
  dial: string;
}

export const PHONE_COUNTRIES: readonly PhoneCountry[] = getCountries()
  .map((code) => ({ code, dial: getCountryCallingCode(code) as string }))
  .sort((a, b) => (a.code === DEFAULT_PHONE_COUNTRY ? -1 : b.code === DEFAULT_PHONE_COUNTRY ? 1 : a.code.localeCompare(b.code)));

/** The country with this ISO code, or India when it is not one. */
export function phoneCountry(code: string | null | undefined): PhoneCountry {
  return PHONE_COUNTRIES.find((c) => c.code === code) ?? PHONE_COUNTRIES[0]!;
}

/**
 * Turns what a person typed into E.164, or null when it is not a mobile number.
 * Accepts spaces, dashes, dots and brackets. A number starting with "+" or "00" carries its own country code;
 * anything else is read in `country`: "055 818 6685" in the United Arab Emirates is +971558186685, and in India
 * "+91 98450 12345", "098450 12345", "919845012345" and "9845012345" are the same number.
 */
export function normalizePhone(input: string, country: string = DEFAULT_PHONE_COUNTRY): string | null {
  const trimmed = input.trim();
  if (!/^[+\d\s\-.()]+$/.test(trimmed)) return null;
  const typed = trimmed.replace(/^00/, "+");
  const parsed = parsePhoneNumberFromString(typed, isSupportedCountry(country) ? (country as CountryCode) : DEFAULT_PHONE_COUNTRY);
  if (!parsed?.isValid()) return null;
  return PHONE_E164.test(parsed.number) ? parsed.number : null;
}

/** The country code ("AE") of an E.164 number, or null when it is not a valid one. */
export function phoneCountryOf(e164: string): string | null {
  return parsePhoneNumberFromString(e164)?.country ?? null;
}

/** "+919845012345" as "+91 98450 12345", "+971558186685" as "+971 55 818 6685"; anything unreadable unchanged. */
export function formatPhone(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}

/** An example mobile number of the country as people there write it ("050 123 4567" in the Emirates), or null. */
export function phoneExample(country: string): string | null {
  const code = phoneCountry(country).code;
  if (code === DEFAULT_PHONE_COUNTRY) return "98450 12345";
  return getExampleNumber(code as CountryCode, examples)?.formatNational() ?? null;
}

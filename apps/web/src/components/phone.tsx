import { DEFAULT_PHONE_COUNTRY, PHONE_COUNTRIES, phoneCountry, phoneExample } from "@pmis/shared";
import { ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";

const STORAGE_KEY = "pmis.phoneCountry";

/** The country last picked for a phone number on this device, India until one is picked. */
export function useRememberedPhoneCountry(): [string, (code: string) => void] {
  const [country, setCountry] = useState(() => {
    try {
      return phoneCountry(localStorage.getItem(STORAGE_KEY) ?? DEFAULT_PHONE_COUNTRY).code;
    } catch {
      return DEFAULT_PHONE_COUNTRY;
    }
  });
  const remember = (code: string) => {
    setCountry(code);
    try {
      localStorage.setItem(STORAGE_KEY, code);
    } catch {
      // Storage blocked: the pick holds for this page only.
    }
  };
  return [country, remember];
}

/**
 * The country a phone number is typed in, shown as its calling code ("+971"); the list names each country.
 * A native select under the label, so keyboard, screen readers and phones get the platform picker.
 */
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
/** The English name of a country by its ISO code. */
export const countryName = (code: string) => countryNames.of(code) ?? code;

export function PhoneCountrySelect({ value, onChange, className }: { value: string; onChange: (code: string) => void; className?: string }) {
  const country = phoneCountry(value);
  // India first, the rest by name.
  const options = useMemo(() => {
    const [first, ...rest] = PHONE_COUNTRIES;
    return [first!, ...rest.sort((a, b) => countryName(a.code).localeCompare(countryName(b.code)))];
  }, []);
  return (
    <div className={cn("relative flex shrink-0 items-center gap-1.5 focus-within:border-brand-500 focus-within:ring-3 focus-within:ring-brand-100", className)}>
      <span className="tabular text-[0.9375rem] text-ink" aria-hidden>
        +{country.dial}
      </span>
      <ChevronDown className="size-4 text-slate-400" aria-hidden />
      <select
        aria-label={`Country code: ${countryName(country.code)}`}
        value={country.code}
        onChange={(e) => onChange(e.target.value)}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {options.map((c) => (
          <option key={c.code} value={c.code}>
            {countryName(c.code)} (+{c.dial})
          </option>
        ))}
      </select>
    </div>
  );
}

/** The hint inside a phone field: an example mobile number of the country, as people there write it. */
export function phonePlaceholder(country: string) {
  return phoneExample(country) ?? "Mobile number";
}

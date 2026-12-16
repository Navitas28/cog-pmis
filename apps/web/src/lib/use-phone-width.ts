import { useEffect, useState } from "react";

/** Below Tailwind's md breakpoint (768 px): a phone held upright, where wide layouts do not fit. */
const PHONE_QUERY = "(max-width: 767px)";

/**
 * Whether the screen is phone width, kept up to date as it turns or resizes. For layouts that change shape on a
 * phone (the navigation menu, the measurement rows); a change of spacing alone is a Tailwind class instead.
 */
export function usePhoneWidth() {
  // Rendered on the server (tests), there is no screen: the wide layout.
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return phone;
}

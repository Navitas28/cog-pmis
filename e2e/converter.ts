/** Set by e2e/global-setup.ts when the schedule converter does not answer. Plain values only: playwright.config.ts imports this file. */
export const CONVERTER_ABSENT = "E2E_CONVERTER_ABSENT";

/** The schedule converter the end-to-end API uses (ADR 0025): the docker compose service unless E2E_CONVERTER_URL moves it. */
export const converterUrl = () => (process.env.E2E_CONVERTER_URL || "http://localhost:9095").replace(/\/+$/, "");

/** The CAD converter the end-to-end API uses (ADR 0037): the docker compose service unless E2E_CAD_CONVERTER_URL moves it. */
export const cadConverterUrl = () => (process.env.E2E_CAD_CONVERTER_URL || "http://localhost:9096").replace(/\/+$/, "");

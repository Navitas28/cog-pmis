import { Logger } from "@nestjs/common";
import { type GstDetails, mapGstDetails } from "./gst-details";

/**
 * A lookup that gave no details. `message` is for people; `retryable` says whether asking again later can help;
 * `aboutGstin` says the provider found the GSTIN itself wanting (no such registration), not the key, the plan or the line.
 */
export class GstLookupError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly aboutGstin = false,
  ) {
    super(message);
    this.name = "GstLookupError";
  }
}

/** How long an answer is reused, so the dry run and the commit of one import ask the provider once (ADR 0035). */
const CACHE_MS = 60 * 60 * 1000;
const CACHE_MAX = 2000;

/**
 * The GSTIN lookup (ADR 0035): `GET https://{host}/getGSTDetailsUsingGST/{gstin}` with the provider's key in the
 * `x-rapidapi-key` and `x-rapidapi-host` headers, answering `{ success, data, message, generatedTimeStamp }`. Behind
 * this one class so another provider is a change here only. A GSTIN is public information, so nothing about the
 * tenant is sent. Answers are kept for an hour, per process, and so is the provider's "no such registration"; other failures are not kept.
 */
export class GstLookupClient {
  private readonly log = new Logger("GstLookup");
  /** Answers by GSTIN: the details, or the provider's "no such registration" (the only failure that says something about the GSTIN). */
  private readonly cache = new Map<string, { at: number; result: GstDetails | GstLookupError }>();

  constructor(private readonly config: { apiKey: string | null; host: string; timeoutMs: number }) {}

  /** Whether a key is set at all. */
  get configured(): boolean {
    return !!this.config.apiKey;
  }

  /** The details of a GSTIN. Throws GstLookupError, never anything else. */
  async lookup(gstin: string): Promise<GstDetails> {
    if (!this.config.apiKey) throw new GstLookupError("The GST lookup is not set up.", false);
    const hit = this.cache.get(gstin);
    if (hit && Date.now() - hit.at < CACHE_MS) {
      if (hit.result instanceof GstLookupError) throw hit.result;
      return hit.result;
    }

    let status: number;
    let text: string;
    try {
      const res = await fetch(`https://${this.config.host}/getGSTDetailsUsingGST/${encodeURIComponent(gstin)}`, {
        headers: { accept: "application/json", "x-rapidapi-key": this.config.apiKey, "x-rapidapi-host": this.config.host },
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      this.log.warn(`GST lookup unreachable: ${(e as Error).name}`);
      throw new GstLookupError("The GST lookup did not answer in time.", true);
    }
    if (status === 401 || status === 403) {
      // The gateway says why in `message` ("You are not subscribed to this API."); it holds no data of ours.
      let why = "";
      try {
        const m = (JSON.parse(text) as { message?: unknown }).message;
        if (typeof m === "string") why = ` ${m.slice(0, 120)}`;
      } catch {
        /* a refusal without a JSON body */
      }
      throw new GstLookupError(`The GST lookup refused the key.${why}`, false);
    }
    if (status === 429) throw new GstLookupError("The GST lookup limit for this plan is used up.", true);
    // The provider answers an unknown GSTIN with HTTP 200 and `success: false` (below). A 400 or 404 is a wrong path or
    // host, not a fact about the GSTIN, so it is never kept against a party.
    if (status === 400 || status === 404) throw new GstLookupError(`The GST lookup does not accept this request (${status}). Check GST_LOOKUP_API_HOST.`, false);
    if (status >= 400) throw new GstLookupError(`The GST lookup failed (${status}).`, true);

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new GstLookupError("The GST lookup answered with something unreadable.", true);
    }
    const o = body as { success?: unknown; data?: unknown; message?: unknown };
    if (o?.success === false) {
      const error = new GstLookupError(typeof o.message === "string" && o.message.trim() ? o.message.trim() : "No registration was found for this GSTIN.", false, true);
      this.remember(gstin, error);
      throw error;
    }
    const details = mapGstDetails(o?.data ?? body, gstin);
    if (!details) {
      // Names the keys only, never values, so the shape can be fixed without logging anyone's data.
      const keys = o?.data && typeof o.data === "object" ? Object.keys(o.data as object).join(",") : "none";
      this.log.warn(`GST lookup answer not recognised, data keys: ${keys}`);
      throw new GstLookupError("The GST lookup answered, but without the registration's name.", false);
    }
    this.remember(gstin, details);
    return details;
  }

  private remember(gstin: string, result: GstDetails | GstLookupError) {
    if (this.cache.size >= CACHE_MAX) this.cache.clear();
    this.cache.set(gstin, { at: Date.now(), result });
  }
}

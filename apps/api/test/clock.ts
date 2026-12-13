/**
 * Moves the JavaScript clock of the test process to an instant, and keeps it running from there: `new Date()` and
 * `Date.now()` read the moved time; dates built from a value are untouched. Returns a function that puts the real
 * clock back. Postgres keeps its own clock, so only use it where "now" is read in the API, such as "today at the site".
 */
export function moveClockTo(instant: string): () => void {
  const RealDate = globalThis.Date;
  const offset = RealDate.parse(instant) - RealDate.now();
  if (Number.isNaN(offset)) throw new Error(`Not an instant: ${instant}`);
  class MovedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...(args as [string | number | Date]));
    }
    static override now() {
      return RealDate.now() + offset;
    }
  }
  globalThis.Date = MovedDate as DateConstructor;
  return () => {
    globalThis.Date = RealDate;
  };
}

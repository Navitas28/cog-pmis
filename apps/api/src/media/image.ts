import exifr from "exifr";
import sharp from "sharp";

/** Image types accepted as photos, recognised by their first bytes (the browser's declared type is not trusted). */
export const IMAGE_TYPES: { mime: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { mime: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", ext: "png", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/webp", ext: "webp", test: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
];

export const imageTypeOf = (bytes: Buffer) => IMAGE_TYPES.find((t) => t.test(bytes)) ?? null;
export const isImageMime = (mime: string) => IMAGE_TYPES.some((t) => t.mime === mime);

/** Derived sizes, longest side in pixels. Thumbnails for lists and map pins, previews for the viewer. */
export const VARIANTS = { thumb: { size: 480, quality: 76 }, preview: { size: 1920, quality: 82 } } as const;
export type Variant = keyof typeof VARIANTS;

/** Refuse images above this many pixels before decoding them (decompression bombs). */
const MAX_PIXELS = 120_000_000;

export interface ImageFacts {
  width: number;
  height: number;
  takenAt: Date | null;
  lat: number | null;
  lon: number | null;
  variants: Record<Variant, Buffer>;
}

/**
 * Reads when and where a photo was taken from its EXIF data and renders the thumbnail and preview.
 * Variants are turned upright by the EXIF orientation and carry no metadata; the original is kept as uploaded.
 * EXIF times without an offset are read in the project's timezone.
 */
export async function processImage(bytes: Buffer, timeZone: string, now = new Date()): Promise<ImageFacts> {
  const meta = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).metadata();
  if (!meta.width || !meta.height) throw new Error("Unreadable image");
  const upright = (meta.orientation ?? 1) >= 5;
  const exif = await readExif(bytes, timeZone, now);
  const render = async (v: Variant) =>
    sharp(bytes, { limitInputPixels: MAX_PIXELS })
      .rotate()
      .resize({ width: VARIANTS[v].size, height: VARIANTS[v].size, fit: "inside", withoutEnlargement: true })
      .webp({ quality: VARIANTS[v].quality })
      .toBuffer();
  const [thumb, preview] = await Promise.all([render("thumb"), render("preview")]);
  return { width: upright ? meta.height : meta.width, height: upright ? meta.width : meta.height, ...exif, variants: { thumb, preview } };
}

async function readExif(bytes: Buffer, timeZone: string, now: Date) {
  let raw: Record<string, unknown> | undefined;
  try {
    raw = await exifr.parse(bytes, {
      gps: true,
      reviveValues: false,
      pick: ["DateTimeOriginal", "OffsetTimeOriginal", "CreateDate", "OffsetTime", "GPSLatitude", "GPSLongitude", "GPSLatitudeRef", "GPSLongitudeRef"],
    });
  } catch {
    raw = undefined;
  }
  const lat = typeof raw?.latitude === "number" ? raw.latitude : null;
  const lon = typeof raw?.longitude === "number" ? raw.longitude : null;
  const validGps = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
  const takenAt = exifTime(raw?.DateTimeOriginal ?? raw?.CreateDate, raw?.OffsetTimeOriginal ?? raw?.OffsetTime, timeZone);
  const plausible = takenAt && takenAt.getUTCFullYear() >= 2000 && takenAt.getTime() <= now.getTime() + 86_400_000;
  return {
    takenAt: plausible ? takenAt : null,
    lat: validGps ? Math.round(lat * 1e6) / 1e6 : null,
    lon: validGps ? Math.round(lon * 1e6) / 1e6 : null,
  };
}

/** "2026:12:10 14:03:22" with an optional "+05:30" offset; without one, the wall time is read in `timeZone`. */
export function exifTime(value: unknown, offset: unknown, timeZone: string): Date | null {
  const m = typeof value === "string" ? /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(value) : null;
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  if (Number.isNaN(wall)) return null;
  const o = typeof offset === "string" ? /^([+-])(\d{2}):?(\d{2})$/.exec(offset.trim()) : null;
  if (o) return new Date(wall - (o[1] === "-" ? -1 : 1) * (Number(o[2]) * 60 + Number(o[3])) * 60_000);
  // Wall time in a zone: correct by the zone's offset at that moment, twice to settle across DST changes.
  let utc = wall - zoneOffset(wall, timeZone);
  utc = wall - zoneOffset(utc, timeZone);
  return new Date(utc);
}

function zoneOffset(ms: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!) - Math.floor(ms / 1000) * 1000;
}

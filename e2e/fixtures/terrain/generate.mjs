/**
 * Writes the terrain fixtures the 3D space tests serve instead of the real tile hosts (e2e/space-helpers.ts):
 * a 2 x 2 block of Terrarium elevation tiles and a 2 x 2 block of imagery tiles. Each block is periodic, so any tile
 * (x mod 2, y mod 2) joins its neighbours without a seam, whatever area and zoom the scene asks for.
 * The relief is smooth rolling ground around 780 m, like the plateau SH-17 crosses, with about 60 m between low and high.
 * Run with `node e2e/fixtures/terrain/generate.mjs` from the repo root; the PNGs are committed.
 */
import sharp from "sharp";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const TILE = 256;
const BLOCK = 2 * TILE;
const TAU = Math.PI * 2;

/** Height in metres at a pixel of the 2 x 2 block, periodic over the block. */
function heightAt(px, py) {
  const u = px / BLOCK;
  const v = py / BLOCK;
  return 780 + 22 * Math.sin(TAU * u) * Math.cos(TAU * v) + 8 * Math.sin(TAU * 2 * (u + v)) + 4 * Math.cos(TAU * 3 * (u - v));
}

async function write(name, pixels, channels) {
  await sharp(pixels, { raw: { width: TILE, height: TILE, channels } })
    .png({ compressionLevel: 9, palette: channels === 3 && name.startsWith("imagery") })
    .toFile(path.join(dir, name));
}

for (let ty = 0; ty < 2; ty++) {
  for (let tx = 0; tx < 2; tx++) {
    const terrain = Buffer.alloc(TILE * TILE * 3);
    const imagery = Buffer.alloc(TILE * TILE * 3);
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const h = heightAt(tx * TILE + x, ty * TILE + y);
        // Terrarium: height = R * 256 + G + B / 256 - 32768. Whole metres keep the files small.
        const t = Math.round(h) + 32768;
        const i = (y * TILE + x) * 3;
        terrain[i] = Math.floor(t / 256);
        terrain[i + 1] = t % 256;
        terrain[i + 2] = 0;
        // Imagery: dry fields, a little darker in the hollows, in a few flat tones (a small palette PNG).
        const shade = Math.round(((h - 750) / 60) * 4) / 4;
        imagery[i] = Math.round(150 + 40 * shade);
        imagery[i + 1] = Math.round(140 + 30 * shade);
        imagery[i + 2] = Math.round(100 + 20 * shade);
      }
    }
    await write(`terrarium-${tx}-${ty}.png`, terrain, 3);
    await write(`imagery-${tx}-${ty}.png`, imagery, 3);
  }
}

/**
 * Building the 3D model from a drawing (docs/plans/drawing-driven-3d.md, phase 1): one sheet that shows every building,
 * a box round each, the outline traced inside it, and one placement of the whole sheet on the map. Nothing is traced on
 * the map and no coordinates are typed.
 */
import { z } from "zod";
import type { SpaceModel } from "./space.js";
import { toLonLat, type Origin } from "./space-frame.js";

const finite = z.number().refine(Number.isFinite, "A number");
const point = z.tuple([finite, finite]);
const uuid = z.string().uuid();
const levelHeightM = z.number().min(2).max(10);

export const fromDrawingBlockInput = z.object({
  columnNodeId: uuid,
  groundLevelNodeId: uuid,
  /** [minX, minY, maxX, maxY] in drawing units: the part of the sheet that is this building. */
  box: z.tuple([finite, finite, finite, finite]).refine((b) => b[2] > b[0] && b[3] > b[1], "The box is empty"),
  /** The outline in drawing units, not closed. */
  ring: z.array(point).min(3).max(500),
  /** The levels that show the traced sheet. Left out, a sheet already there keeps its levels and a new one goes on the ground level. */
  levelNodeIds: z.array(uuid).min(1).max(200).optional(),
});
export type FromDrawingBlockInput = z.infer<typeof fromDrawingBlockInput>;

/** Another sheet of the set, lined up with the traced one by how far it draws the same site (phase 2). */
export const fromDrawingSheetInput = z.object({
  fileId: uuid,
  versionId: uuid,
  /** Add to a point of the traced sheet to get the same spot on this one, in drawing units. */
  shift: point,
  levels: z
    .array(
      z.object({
        columnNodeId: uuid,
        levelNodeIds: z.array(uuid).min(1).max(200),
        /** The outline this sheet draws for the building, in this sheet's units, not closed. Left out, its levels take the building's outline. */
        ring: z.array(point).min(3).max(500).optional(),
      }),
    )
    .min(1)
    .max(50),
});
export type FromDrawingSheetInput = z.infer<typeof fromDrawingSheetInput>;

export const fromDrawingInput = z.object({
  fileId: uuid,
  versionId: uuid,
  metresPerUnit: z.number().positive().max(1000),
  /** The drawing point that sits at `anchor` on the map; the sheet turns round it. */
  pivot: point,
  anchor: z.object({ lon: z.number().min(-180).max(180), lat: z.number().min(-85).max(85) }),
  /** Degrees anticlockwise from "the top of the sheet is north". */
  rotationDeg: z.number().min(-360).max(360),
  groundLevelHeightM: levelHeightM,
  typicalLevelHeightM: levelHeightM,
  belowGroundLevelHeightM: levelHeightM,
  blocks: z
    .array(fromDrawingBlockInput)
    .min(1)
    .max(50)
    .refine((b) => new Set(b.map((x) => x.columnNodeId)).size === b.length, "One box for each building"),
  sheets: z.array(fromDrawingSheetInput).max(30).default([]),
});
export type FromDrawingInput = z.infer<typeof fromDrawingInput>;

export interface FromDrawingResponse {
  model: SpaceModel;
  /** Placements that could not be carried over to the new outlines and were removed: place those drawings again. */
  removed: { columnName: string; fileName: string }[];
  /** Columns whose room shapes were removed with the old position: save their room mapping again. */
  roomsCleared: string[];
  /** Columns where a level lost the outline a drawing had given it, because the building's outline changed or its drawing no longer gives one. */
  outlinesRemoved: string[];
}

/** Where a drawing point lands on the map. The screen previews and the API stores with this one function. */
export function drawingToLonLat(o: { pivot: readonly [number, number]; anchor: Origin; rotationDeg: number; metresPerUnit: number }, p: readonly [number, number]): [number, number] {
  const r = (o.rotationDeg * Math.PI) / 180;
  const x = (p[0] - o.pivot[0]) * o.metresPerUnit;
  const y = (p[1] - o.pivot[1]) * o.metresPerUnit;
  return toLonLat(o.anchor, [Math.cos(r) * x - Math.sin(r) * y, Math.sin(r) * x + Math.cos(r) * y]) as [number, number];
}

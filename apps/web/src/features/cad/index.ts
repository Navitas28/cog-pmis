/** Public surface of the CAD feature (ADR 0038): the design pages and the 3D space import from here, never the other way round. */
export { CadViewer2D, type CadViewer2DProps } from "./view2d/CadViewer2D";
export { useCadDrawing, type CadDrawingState } from "./worker/useCadDrawing";
export { RegionIndex } from "./drawing/pick";
export { fitBox, fitView } from "./drawing/fit";
export type { CadMarker } from "./view2d/PickLayer";

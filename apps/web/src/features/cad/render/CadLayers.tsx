import { DoubleSide } from "three";
import type { LayerBatch } from "../drawing/build";
import { geometryOf } from "./geometry-cache";

/**
 * One line batch and one fill batch per layer (ADR 0038), so switching a layer is one `visible` flag. Positions are
 * x, y pairs; z is left to the GPU's default of 0. Nothing is frustum culled: the bounding sphere of a 2D attribute
 * would be computed wrongly, and a drawing is always in view or very far from it.
 */
export function CadLayers({ batches, visible, depth = false }: { batches: LayerBatch[]; visible: readonly boolean[]; /** Test depth, so a plan on a level is hidden by what is in front of it; the flat viewer draws everything. */ depth?: boolean }) {
  return (
    <>
      {batches.map((b) => (
        <Batch key={b.layer} batch={b} visible={visible[b.layer] ?? true} depth={depth} />
      ))}
    </>
  );
}

/** Picking is done on the drawing's own index (drawing/pick.ts), never by raycasting these meshes. */
const NO_RAY = () => null;

function Batch({ batch, visible, depth }: { batch: LayerBatch; visible: boolean; depth: boolean }) {
  const { lines, fills } = geometryOf(batch);
  return (
    <group visible={visible}>
      {fills && (
        <mesh geometry={fills} renderOrder={0} frustumCulled={false} raycast={NO_RAY}>
          <meshBasicMaterial vertexColors transparent opacity={0.55} side={DoubleSide} depthTest={depth} depthWrite={false} polygonOffset={depth} polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
        </mesh>
      )}
      {lines && (
        <lineSegments geometry={lines} renderOrder={1} frustumCulled={false} raycast={NO_RAY}>
          <lineBasicMaterial vertexColors depthTest={depth} depthWrite={false} />
        </lineSegments>
      )}
    </group>
  );
}

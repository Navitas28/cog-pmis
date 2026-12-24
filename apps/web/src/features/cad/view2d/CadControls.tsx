import { MapControls } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type { OrthographicCamera, PerspectiveCamera } from "three";
import type { MapControls as MapControlsImpl } from "three-stdlib";
import type { View } from "../drawing/fit";

/**
 * Pan with the mouse, zoom to the cursor with the wheel (ADR 0038); no rotation, since a drawing is flat. `view` is
 * the view to show now: a new object moves the camera there (the first fit, "Fit", an area). Zoom is limited around
 * the fit zoom so the person cannot lose the drawing.
 */
export function CadControls({ view, fitZoom, onSettled }: { view: View; fitZoom: number; onSettled: () => void }) {
  const { camera, invalidate, size } = useThree();
  const controls = useRef<MapControlsImpl>(null);

  useEffect(() => {
    if (!size.width || !size.height) return;
    applyView(camera, controls.current, view);
    invalidate();
    // The view is ready after the frame that draws it.
    const id = requestAnimationFrame(() => requestAnimationFrame(onSettled));
    return () => cancelAnimationFrame(id);
  }, [view, size.width, size.height, camera, invalidate, onSettled]);

  return <MapControls ref={controls} makeDefault enableRotate={false} zoomToCursor screenSpacePanning minZoom={fitZoom / 50} maxZoom={fitZoom * 20000} zoomSpeed={1.2} />;
}

/** Moves the camera (and the controls' pivot) to `view`. */
function applyView(camera: OrthographicCamera | PerspectiveCamera, controls: MapControlsImpl | null, view: View) {
  camera.zoom = view.zoom;
  camera.position.set(view.cx, view.cy, 10);
  camera.updateProjectionMatrix();
  if (controls) {
    controls.target.set(view.cx, view.cy, 0);
    controls.update();
  }
}

import { Text } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CadText } from "@pmis/shared";
import { onWhite } from "../drawing/palette";

const FONT = "/fonts/Roboto-Regular.ttf";
/** A text smaller than this on screen is not drawn: it would be a smudge. */
const MIN_PX = 6;
/** At most this many texts at once, the biggest first; each is a mesh. */
const MAX_TEXTS = 350;

interface View {
  x: number;
  y: number;
  zoom: number;
}

/**
 * Texts of the drawing (ADR 0038), only those that are on screen and big enough to read, re-chosen when the view stops
 * moving. Drawing fonts are ignored: everything is Roboto (shortcut 156).
 */
export function CadTexts({ texts, visible, layerColors }: { texts: CadText[]; visible: readonly boolean[]; layerColors: readonly string[] }) {
  const { camera, size } = useThree();
  const last = useRef<View>({ x: NaN, y: NaN, zoom: NaN });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [view, setView] = useState<View | null>(null);

  // Frames only run when something changed: each one checks whether the camera moved and, if so, settles after a pause.
  useFrame(() => {
    const v = { x: camera.position.x, y: camera.position.y, zoom: camera.zoom };
    const l = last.current;
    if (v.x === l.x && v.y === l.y && v.zoom === l.zoom) return;
    last.current = v;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setView(v), 120);
  });
  useEffect(() => () => clearTimeout(timer.current), []);

  const shown = useMemo(() => {
    if (!view) return [];
    const halfW = size.width / 2 / view.zoom;
    const halfH = size.height / 2 / view.zoom;
    const out: CadText[] = [];
    for (const t of texts) {
      if (!(visible[t.l] ?? true)) continue;
      if (t.h * view.zoom < MIN_PX) continue;
      if (Math.abs(t.x - view.x) > halfW * 1.1 || Math.abs(t.y - view.y) > halfH * 1.1) continue;
      out.push(t);
    }
    return out.sort((a, b) => b.h - a.h).slice(0, MAX_TEXTS);
  }, [texts, visible, view, size.width, size.height]);

  return (
    <>
      {shown.map((t, i) => {
        const [r, g, b] = onWhite(t.rgb ?? layerColors[t.l] ?? "#222222");
        return (
          <Text
            key={`${i}-${t.x}-${t.y}`}
            font={FONT}
            position={[t.x, t.y, 0]}
            rotation={[0, 0, (t.r * Math.PI) / 180]}
            fontSize={t.h}
            color={`rgb(${r},${g},${b})`}
            anchorX={t.ax ?? "left"}
            anchorY={t.ay ?? "bottom"}
            maxWidth={t.h * 60}
            renderOrder={2}
            material-depthTest={false}
            material-toneMapped={false}
          >
            {t.s}
          </Text>
        );
      })}
    </>
  );
}

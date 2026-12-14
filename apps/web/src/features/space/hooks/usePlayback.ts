import { useCallback, useEffect, useRef, useState } from "react";

/** Time each frame (a month) shows during playback; the scene blends the colours across it. */
export const PLAY_STEP_MS = 700;

/**
 * Replays the timeline: while playing, steps to the next frame every PLAY_STEP_MS and stops on the last one. Play
 * pressed on the last frame starts again from the first.
 */
export function usePlayback(frames: string[], at: string | null, onStep: (date: string) => void) {
  const [playing, setPlaying] = useState(false);
  const step = useRef(onStep);
  // The frame shown when the timer fires, which may be newer than the render that set the timer.
  const current = useRef(at);
  useEffect(() => {
    step.current = onStep;
    current.current = at;
  });

  const index = at === null ? -1 : frames.indexOf(at);
  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => {
      const i = current.current === null ? -1 : frames.indexOf(current.current);
      const next = frames[i + 1];
      if (next) step.current(next);
      if (i + 2 >= frames.length) setPlaying(false);
    }, PLAY_STEP_MS);
    return () => clearTimeout(t);
  }, [playing, index, frames]);

  const toggle = useCallback(() => {
    if (playing) return setPlaying(false);
    if (!frames.length) return;
    if (index >= frames.length - 1) step.current(frames[0]!);
    setPlaying(true);
  }, [playing, index, frames]);
  const stop = useCallback(() => setPlaying(false), []);
  return { playing, toggle, stop };
}

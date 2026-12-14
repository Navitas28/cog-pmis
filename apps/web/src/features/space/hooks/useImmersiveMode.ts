import { useCallback, useEffect } from "react";
import { setImmersive, useImmersive } from "@/components/immersive";

/**
 * Immersive mode of the 3D space: the app sidebar hides (the shell's layout state) and the browser goes full screen
 * when it allows it. Leaving full screen (Esc in the browser) leaves immersive mode too; so does leaving the page.
 * The whole document goes full screen, not the canvas, so drawers and dialogs (rendered at the body) still show.
 */
export function useImmersiveMode(): [boolean, (on?: boolean) => void] {
  const on = useImmersive();

  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setImmersive(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      setImmersive(false);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  const toggle = useCallback(
    (next?: boolean) => {
      const want = next ?? !on;
      setImmersive(want);
      if (want && !document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => undefined);
      if (!want && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    },
    [on],
  );
  return [on, toggle];
}

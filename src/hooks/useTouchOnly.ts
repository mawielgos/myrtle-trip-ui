import { useEffect, useState } from "react";

// Native HTML drag-and-drop is unreliable with a touch-only pointer.
// Keep the existing mouse workflow when the primary pointer supports hover.
const query = "(hover: none) and (pointer: coarse)";

export function useTouchOnly(): boolean {
  const [touchOnly, setTouchOnly] = useState(() =>
    typeof window.matchMedia === "function" && window.matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setTouchOnly(media.matches);
    update();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }
    // Older Safari exposes only the legacy media-query listener.
    media.addListener?.(update);
    return () => media.removeListener?.(update);
  }, []);
  return touchOnly;
}

import { useCallback } from "react";

export type SoundCue = "lever" | "spin" | "stop" | "result";
const sources: Partial<Record<SoundCue, string>> = {};

export function useSound() {
  return useCallback((cue: SoundCue) => {
    window.dispatchEvent(new CustomEvent("lumia:sound", { detail: cue }));
    const source = sources[cue];
    if (source) void new Audio(source).play().catch(() => {});
  }, []);
}

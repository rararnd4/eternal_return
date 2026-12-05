import { gradeStyle, slotLabel, type ItemMode } from "./config";
import { slots, type Character, type Item, type Named } from "./data/types";

export type MachineId = "character" | "traits" | ItemMode;
export type Phase = { machine: MachineId; lever: boolean; spinning: boolean[]; settling: boolean[] };
export const traitLabels = ["핵심", "주 보조 1", "주 보조 2", "부 보조 1", "부 보조 2"];
const gear = { labels: slots.map(slot => slotLabel[slot]), glyphs: ["╱", "▱", "⌂", "◫", "⟟"] };
export const machineInfo = {
  character: { title: "실험체", color: "#54ebea", labels: ["실험체"], glyphs: ["◎"] },
  traits: { title: "특성", color: "#ba91ff", labels: traitLabels, glyphs: ["✧", "◇", "◇", "◈", "◈"] },
  early: { ...gear, title: "초반템", color: gradeStyle.Epic.color },
  late: { ...gear, title: "후반템", color: gradeStyle.Legend.color },
} satisfies Record<MachineId, { title: string; color: string; labels: string[]; glyphs: string[] }>;

export function reelColor(value: Named | null, fallback: string) {
  return value && "grade" in value ? gradeStyle[(value as Item).grade].color : fallback;
}

export const weaponLabel = (type: string, character?: Character | null) =>
  character?.weaponProfiles?.[type]?.name ??
  type.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2");

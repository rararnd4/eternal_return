import type { Grade, Slot } from "./data/types.ts";

export const itemModes = ["early", "late"] as const;
export type ItemMode = (typeof itemModes)[number];
export const modeGrades: Record<ItemMode, readonly Grade[]> = {
  early: ["Epic"],
  late: ["Legend"],
};
export const gradeStyle: Record<Grade, { label: string; color: string }> = {
  Common: { label: "일반", color: "#aab3c3" },
  Uncommon: { label: "고급", color: "#6ce398" },
  Rare: { label: "희귀", color: "#66a5ff" },
  Epic: { label: "영웅", color: "#cb8bff" },
  Legend: { label: "전설", color: "#fbd275" },
  Mythic: { label: "초월", color: "#ff7084" },
};
export const slotLabel: Record<Slot, string> = {
  weapon: "무기", chest: "옷", head: "머리", arm: "팔", leg: "다리",
};

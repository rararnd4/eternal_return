import { itemModes, modeGrades, type ItemMode } from "./config.ts";
import { slots, type Catalog, type Character, type Item, type Trait } from "./data/types.ts";

export type Reel<T> = [T | null, T | null, T | null, T | null, T | null];
export type Draw = { character: Character | null; weaponType: string | null; traits: Reel<Trait> } & Record<ItemMode, Reel<Item>>;
export type Locks = { character: boolean; traits: boolean[] } & Record<ItemMode, boolean[]>;
export type RandomIndex = (length: number) => number;
export const emptyReels = <T>(): Reel<T> => [null, null, null, null, null];
export const emptyDraw = (): Draw => ({ character: null, weaponType: null, traits: emptyReels(), early: emptyReels(), late: emptyReels() });

export function cryptoIndex(length: number, cryptoSource: Pick<Crypto, "getRandomValues"> = globalThis.crypto): number {
  const range = 2 ** 32;
  if (!Number.isInteger(length) || length < 1 || length > range) throw new RangeError("Invalid random range");
  const limit = range - (range % length);
  const values = new Uint32Array(1);
  do cryptoSource.getRandomValues(values); while (values[0] >= limit);
  return values[0] % length;
}

function pick<T>(pool: readonly T[], index: RandomIndex, message: string): T {
  if (!pool.length) throw new Error(message);
  return pool[index(pool.length)];
}

export function canEquip(item: Item, character: Character | null, weaponType: string | null, mode: ItemMode): boolean {
  if (!modeGrades[mode].includes(item.grade)) return false;
  if (item.only && (!character || !item.only.includes(character.code))) return false;
  if (character && item.except?.includes(character.code)) return false;
  return item.slot !== "weapon" ||
    (weaponType !== null && item.weaponType === weaponType && !!character?.weapons.includes(weaponType));
}

export function drawCharacter(catalog: Catalog, draw: Draw, locks: Locks, index: RandomIndex): Draw {
  if (locks.character && draw.character) return draw;
  const pool = catalog.characters.map(character => ({
    character,
    weapons: character.weapons.filter(weaponType => itemModes.every(mode => draw[mode].every((item, i) =>
      !locks[mode][i] || !item || canEquip(item, character, weaponType, mode),
    ))),
  })).filter(candidate => candidate.weapons.length);
  const { character, weapons } = pick(pool, index, "잠긴 장비를 모두 사용할 수 있는 실험체가 없습니다.");
  const weaponType = pick(weapons, index, "이 실험체에 사용 가능한 무기군이 없습니다.");
  const next = { ...draw, character, weaponType };
  for (const mode of itemModes) {
    const items: Reel<Item> = [...draw[mode]];
    items.forEach((item, i) => { if (item && !canEquip(item, character, weaponType, mode)) items[i] = null; });
    next[mode] = items;
  }
  return next;
}

export function drawTraits(traits: Trait[], previous: Reel<Trait>, locks: boolean[], index: RandomIndex): Reel<Trait> {
  const groups = [...new Set(traits.map(trait => trait.group))];
  const locked = previous.map((trait, i) => locks[i] ? trait : null);
  const matchesLock = (trait: Trait, i: number) => !locked[i] || locked[i].code === trait.code;
  function supportPairs(group: string, start: number) {
    const pool = traits.filter(trait => trait.group === group && trait.tier !== "Core");
    return pool.filter(trait => trait.tier === "Sub1" && matchesLock(trait, start)).flatMap(first =>
      pool.filter(second => second.tier === "Sub2" && second.code !== first.code && matchesLock(second, start + 1))
        .map(second => [first, second] as const),
    );
  }
  const plans = groups.flatMap(main => groups.filter(sub => sub !== main).map(sub => ({
    cores: traits.filter(trait => trait.group === main && trait.tier === "Core" && matchesLock(trait, 0)),
    mainPairs: supportPairs(main, 1),
    subPairs: supportPairs(sub, 3),
  }))).filter(plan => plan.cores.length && plan.mainPairs.length && plan.subPairs.length);
  const cores = [...new Map(plans.flatMap(plan => plan.cores).map(trait => [trait.code, trait])).values()];
  const core = pick(cores, index, "특성 조합을 만들 수 없습니다. 잠금을 확인하세요.");
  const { mainPairs, subPairs } = pick(plans.filter(plan => plan.cores.includes(core)), index, "부 계열을 뽑을 수 없습니다.");
  return [core, ...pick(mainPairs, index, "주 계열 보조 특성을 뽑을 수 없습니다."),
    ...pick(subPairs, index, "부 계열 보조 특성을 뽑을 수 없습니다.")];
}

export function drawItems(items: Item[], character: Character | null, weaponType: string | null, mode: ItemMode, previous: Reel<Item>, locks: boolean[], index: RandomIndex): Reel<Item> {
  if (!character || !weaponType) throw new Error("장비를 뽑기 전에 실험체와 무기군을 뽑아주세요.");
  const result = emptyReels<Item>();
  slots.forEach((slot, i) => {
    const locked = locks[i] && previous[i];
    if (locked) {
      if (locked.slot !== slot || !canEquip(locked, character, weaponType, mode)) throw new Error("현재 조건에 맞지 않는 잠긴 장비가 있습니다.");
      result[i] = locked;
    } else {
      result[i] = pick(items.filter(item => item.slot === slot && canEquip(item, character, weaponType, mode)), index, "현재 실험체와 장비 단계에 맞는 후보가 없습니다.");
    }
  });
  return result;
}

const setKey = { early: "e", late: "l" } as const;

export function encodeDraw(draw: Draw): string {
  const params = new URLSearchParams();
  if (draw.character) params.set("c", String(draw.character.code));
  if (draw.weaponType) params.set("w", draw.weaponType);
  if (draw.traits.some(Boolean)) params.set("t", draw.traits.map(value => value?.code ?? "").join(","));
  for (const mode of itemModes) {
    if (draw[mode].some(Boolean)) params.set(setKey[mode], draw[mode].map(value => value?.code ?? "").join(","));
  }
  return params.toString();
}

export function decodeDraw(search: string, catalog: Catalog): Draw {
  const params = new URLSearchParams(search);
  const legacyMode = params.get("m") === "early" ? "early" : "late";
  const lookup = <T extends { code: number }>(values: T[], code: string | null | undefined) =>
    values.find(value => String(value.code) === code) ?? null;
  const character = lookup(catalog.characters, params.get("c"));
  const draw = { ...emptyDraw(), character };
  const traitCodes = params.get("t")?.split(",") ?? [];
  const codes = (mode: ItemMode) => (params.get(setKey[mode]) ?? (mode === legacyMode ? params.get("i") : null))?.split(",") ?? [];
  const sets = { early: codes("early"), late: codes("late") };
  const sharedWeapon = itemModes.map(mode => lookup(catalog.items, sets[mode][0]))
    .find(value => value?.slot === "weapon" && character?.weapons.includes(value.weaponType ?? ""));
  const requested = params.get("w") ?? sharedWeapon?.weaponType;
  draw.weaponType = character?.weapons.find(type => type === requested) ?? character?.weapons[0] ?? null;
  slots.forEach((slot, i) => {
    draw.traits[i] = lookup(catalog.traits, traitCodes[i]);
    for (const mode of itemModes) {
      const item = lookup(catalog.items, sets[mode][i]);
      if (character && item?.slot === slot && canEquip(item, character, draw.weaponType, mode)) draw[mode][i] = item;
    }
  });
  if (draw.traits.some(Boolean)) {
    try { drawTraits(catalog.traits, draw.traits, draw.traits.map(Boolean), () => 0); }
    catch { draw.traits.fill(null); }
  }
  return draw;
}

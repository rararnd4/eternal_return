import { readFileSync } from "node:fs";
import { deepStrictEqual, equal, ok, throws } from "node:assert/strict";
import { test } from "node:test";
import { modeGrades } from "../src/config.ts";
import { slots, type Catalog, type Trait } from "../src/data/types.ts";
import { canEquip, cryptoIndex, decodeDraw, drawCharacter, drawItems, drawTraits, emptyDraw, encodeDraw } from "../src/roulette.ts";

const catalog: Catalog = JSON.parse(readFileSync(new URL("../src/data/catalog.json", import.meta.url), "utf8"));
const index = () => 0;
const unlocked = [false, false, false, false, false];

test("cinematic catalog carries weapon-specific clues and legendary recipe details", () => {
  const aya = catalog.characters.find(character => character.code === 2);
  deepStrictEqual(aya?.weaponProfiles?.Pistol, { name: "권총", range: "원거리 딜러", combatStyle: "스킬 증폭" });
  const ironFist = catalog.items.find(item => item.code === 110504);
  equal(ironFist?.grade, "Legend");
  ok(ironFist?.recipe?.includes("미스릴"));
  ok(ironFist.rareMaterials?.includes("미스릴"));
  equal(ironFist.specialAbility, "충전 - 섬광");
});

test("crypto sampler rejects the biased tail", () => {
  let calls = 0;
  const sample = { getRandomValues(buffer: Uint32Array) {
    buffer[0] = calls++ === 0 ? 0xffffffff : 8;
    return buffer;
  } } as Pick<Crypto, "getRandomValues">;
  equal(cryptoIndex(3, sample), 2);
  equal(calls, 2);
  throws(() => cryptoIndex(0), RangeError);
});

test("trait slots keep the core, support groups and locks", () => {
  for (const core of catalog.traits.filter(value => value.tier === "Core")) {
    const previous = emptyDraw().traits;
    previous[0] = core;
    const result = drawTraits(catalog.traits, previous, [true], index);
    equal(result[0], core);
    equal(result[0]?.tier, "Core");
    ok(result.slice(1).every(trait => trait?.tier === "Sub1" || trait?.tier === "Sub2"));
    equal(result[1]?.group, core.group);
    equal(result[2]?.group, core.group);
    equal(result[3]?.group, result[4]?.group);
    ok(result[3]?.group !== core.group);
    deepStrictEqual(result.map(trait => trait?.tier), ["Core", "Sub1", "Sub2", "Sub1", "Sub2"]);
    equal(new Set(result.map(trait => trait?.code)).size, 5);
    const reroll = drawTraits(catalog.traits, result, [false, true, false, false, true], n => n - 1);
    equal(reroll[1], result[1]);
    equal(reroll[4], result[4]);
    equal(reroll[2]?.group, result[1]?.group);
    equal(reroll[3]?.group, result[4]?.group);
  }
});

test("both groups require Sub1 first and Sub2 second, including locked slots", () => {
  const core: Trait = { code: 1, name: "Core", group: "Havoc", tier: "Core" };
  const supports: Trait[] = (["Havoc", "Chaos"] as const).flatMap((group, g) =>
    (["Sub1", "Sub1", "Sub2", "Sub2"] as const).map((tier, i) => ({
      code: 10 + g * 4 + i, name: group + i, group, tier,
    })),
  );
  const traits = [core, ...supports];
  const first = drawTraits(traits, emptyDraw().traits, unlocked, index);
  const last = drawTraits(traits, emptyDraw().traits, unlocked, n => n - 1);
  deepStrictEqual(first.slice(1).map(trait => trait?.tier), ["Sub1", "Sub2", "Sub1", "Sub2"]);
  deepStrictEqual(last.slice(1).map(trait => trait?.tier), ["Sub1", "Sub2", "Sub1", "Sub2"]);
  equal(new Set(last.map(trait => trait?.code)).size, 5);
  deepStrictEqual(drawTraits(traits, last, [true, true, true, true, true], index), last);
  const oneLockedPerPair = drawTraits(traits, [null, supports[0], null, null, supports[6]],
    [false, true, false, false, true], index);
  equal(oneLockedPerPair[1], supports[0]);
  equal(oneLockedPerPair[4], supports[6]);
  throws(() => drawTraits(traits, [core, supports[0], supports[0], null, null], [true, true, true], index));
  throws(() => drawTraits(traits, [core, supports[2], supports[0], null, null], [true, true, true], index));
});

test("every mastery weapon type supports an Epic early set and a Legend late set", () => {
  deepStrictEqual(modeGrades, { early: ["Epic"], late: ["Legend"] });
  for (const character of catalog.characters) {
    for (const weaponType of character.weapons) for (const mode of ["early", "late"] as const) {
      const items = drawItems(catalog.items, character, weaponType, mode, emptyDraw()[mode], unlocked, index);
      deepStrictEqual(items.map(item => item?.slot), slots);
      equal(items[0]?.weaponType, weaponType);
      ok(items.every(item => item && modeGrades[mode].includes(item.grade) && canEquip(item, character, weaponType, mode)));
      equal(drawItems(catalog.items, character, weaponType, mode, items, [true], n => n - 1)[0], items[0]);
    }
  }
  throws(() => drawItems(catalog.items, null, null, "late", emptyDraw().late, unlocked, index));
});

test("character reroll honors a locked weapon and discards incompatible unlocked gear", () => {
  const character = catalog.characters[0];
  const weaponType = character.weapons[0];
  const early = drawItems(catalog.items, character, weaponType, "early", emptyDraw().early, unlocked, index);
  const late = drawItems(catalog.items, character, weaponType, "late", emptyDraw().late, unlocked, index);
  const state = { ...emptyDraw(), character, weaponType, early, late };
  const locks = { character: false, traits: unlocked, early: unlocked, late: unlocked };
  for (const mode of ["early", "late"] as const) {
    const locked = drawCharacter(catalog, state, { ...locks, [mode]: [true] }, n => n - 1);
    equal(locked[mode][0], state[mode][0]);
    equal(locked.weaponType, weaponType);
  }
  const unlockedResult = drawCharacter(catalog, state, locks, n => n - 1);
  for (const mode of ["early", "late"] as const) {
    ok(unlockedResult[mode].every(item => !item || canEquip(item, unlockedResult.character, unlockedResult.weaponType, mode)));
  }
});

test("character draw selects a mastery weapon type and a subject lock preserves both", () => {
  const character = catalog.characters.find(value => value.weapons.length > 1)!;
  const pool = { ...catalog, characters: [character] };
  const locks = { character: false, early: unlocked, late: unlocked, traits: unlocked };
  const first = drawCharacter(pool, emptyDraw(), locks, index);
  const last = drawCharacter(pool, emptyDraw(), locks, n => n - 1);
  equal(first.weaponType, character.weapons[0]);
  equal(last.weaponType, character.weapons.at(-1));
  deepStrictEqual(drawCharacter(pool, last, { ...locks, character: true }, index), last);
});

test("share links restore the draw and discard invalid slot codes", () => {
  const character = catalog.characters[0];
  const traits = drawTraits(catalog.traits, emptyDraw().traits, unlocked, index);
  const weaponType = character.weapons.at(-1)!;
  const early = drawItems(catalog.items, character, weaponType, "early", emptyDraw().early, unlocked, index);
  const late = drawItems(catalog.items, character, weaponType, "late", emptyDraw().late, unlocked, index);
  const draw = { character, weaponType, traits, early, late };
  deepStrictEqual(decodeDraw(encodeDraw(draw), catalog), draw);
  const params = new URLSearchParams(encodeDraw(draw));
  const legacy = new URLSearchParams({ c: String(character.code), m: "early", i: params.get("e")! });
  equal(decodeDraw(legacy.toString(), catalog).weaponType, weaponType);
  deepStrictEqual(decodeDraw(legacy.toString(), catalog).early, early);
  deepStrictEqual(decodeDraw(legacy.toString(), catalog).late, emptyDraw().late);
  params.delete("w");
  equal(decodeDraw(params.toString(), catalog).weaponType, weaponType);
  params.set("w", character.weapons[0]);
  equal(decodeDraw(params.toString(), catalog).early[0], null);
  equal(decodeDraw(params.toString(), catalog).late[0], null);
  params.set("e", String(early[1]?.code));
  ok(decodeDraw(params.toString(), catalog).early.every(item => !item));
});

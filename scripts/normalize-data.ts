import { mkdir, rename, writeFile } from "node:fs/promises";
import { grades, type Catalog, type Grade, type Item, type Named, type Slot, type Trait } from "../src/data/types.ts";
import { verifiedItemEffects } from "./verified-item-effects.ts";

type Row = Record<string, unknown>;
const armorSlots = new Map<string, Slot>([
  ["Chest", "chest"], ["Head", "head"], ["Arm", "arm"], ["Leg", "leg"],
]);
const uniqueOptions = {
  uniqueAttackRange: ["공격 사거리", "m"], uniqueHpHealedIncreaseRatio: ["받는 치유 증가", "%"],
  uniqueCooldownLimit: ["쿨다운 감소 상한", "%"], uniqueTenacity: ["강인함", "%"],
  uniqueMoveSpeed: ["이동 속도", ""], uniquePenetrationDefense: ["방어 관통", ""],
  uniquePenetrationDefenseRatio: ["방어 관통", "%"], uniqueLifeSteal: ["모든 피해 흡혈", "%"],
  uniqueSkillAmpRatio: ["스킬 증폭", "%"],
} as const;

function rowsFor(tables: Map<string, unknown[]>, table: string): Row[] {
  const rows = tables.get(table);
  if (!rows?.length || !rows.every(row => row && typeof row === "object" && !Array.isArray(row))) {
    throw new Error(`Missing or invalid rows in ${table}.`);
  }
  return rows as Row[];
}

function codeOf(row: Row): number {
  if (typeof row.code !== "number" || !Number.isSafeInteger(row.code) || row.code <= 0) {
    throw new Error("Unexpected API row code.");
  }
  return row.code;
}

function characterIds(value: unknown): number[] {
  if (value === 0 || value === "") return [];
  if (typeof value !== "number" && typeof value !== "string") throw new Error("Invalid item character restriction.");
  const values = String(value).split(",").map(part => Number(part.trim()));
  if (values.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error("Invalid item character code.");
  return values;
}

export async function writeCatalog(tables: Map<string, unknown[]>, traitTables: string[], source: string) {
  const names = new Map<string, string>();
  for (const line of source.split(/\r?\n/u)) {
    const divider = line.indexOf("┃");
    if (divider > 0) names.set(line.slice(0, divider).trim(), line.slice(divider + 1).trim());
  }
  function named(row: Row, prefix: string): Named {
    const code = codeOf(row);
    const name = names.get(`${prefix}/Name/${code}`);
    if (!name) throw new Error(`Missing Korean name for ${prefix}/Name/${code}.`);
    return { code, name };
  }
  const mastery = new Map(rowsFor(tables, "CharacterMastery").map(row => [codeOf(row), row]));
  const masteryStats = new Map(rowsFor(tables, "MasteryStat").map(row => [`${row.characterCode}:${row.type}`, row]));
  const rareMaterialIds = new Set(rowsFor(tables, "ItemMisc")
    .filter(row => row.miscItemType === "Material" && row.markingType === "Unique").map(codeOf));
  const characters = rowsFor(tables, "Character").map(row => {
    const subject = named(row, "Character");
    const entry = mastery.get(subject.code);
    if (!entry) throw new Error(`Missing mastery for character ${subject.code}.`);
    const weapons = [...new Set(["weapon1", "weapon2", "weapon3", "weapon4"].map(field => {
      const weapon = entry[field];
      if (typeof weapon !== "string") throw new Error(`Invalid ${field} for character ${subject.code}.`);
      return weapon;
    }).filter(weapon => weapon !== "None" && weapon !== ""))];
    if (!weapons.length) throw new Error(`Missing weapon types for character ${subject.code}.`);
    const weaponProfiles = Object.fromEntries(weapons.map(type => {
      const stat = masteryStats.get(`${subject.code}:${type}`);
      const options = [stat?.firstOption, stat?.secondOption, stat?.thirdOption];
      const option = options.find(value => value === "SkillAmpRatio" || value === "IncreaseBasicAttackDamageRatio");
      const role = names.get(`CharArchetype/${row.charArcheType1}`);
      const description = names.get(`WeaponType/Desc/${type}`);
      const ranged = description?.includes("원거리 무기") || (!description?.includes("근거리 무기") && row.weaponRangeType === "Range");
      const range = ranged && [row.charArcheType1, row.charArcheType2].includes("Marksman") ? "원거리 딜러" : ranged ? "원거리" : "근거리";
      return [type, {
        name: names.get(`WeaponType/${type}`) ?? type,
        range,
        combatStyle: (option && names.get(`StatType/${option}`)) || role,
      }];
    }));
    return { ...subject, weapons, weaponProfiles };
  });

  // Related Trait tables may include metadata. Trait is the observed table with reel rows.
  const traitTable = traitTables.find(table => table === "Trait");
  if (!traitTable) throw new Error("The confirmed Trait table is absent from the hash.");
  const traits: Trait[] = rowsFor(tables, traitTable).flatMap(row => {
    const { traitGroup: group, traitType: tier } = row;
    if (row.active !== true || (tier !== "Core" && tier !== "Sub1" && tier !== "Sub2")) return [];
    if (typeof group !== "string" || !group || group === "None" || group === "Cobalt") return [];
    return [{ ...named(row, "Trait"), group, tier }];
  });

  function gear(table: string, type: "Weapon" | "Armor"): Item[] {
    return rowsFor(tables, table).flatMap(row => {
      if (row.itemType !== type || row.modeType !== 0 || row.showInItemBook !== true || row.consumable === true) return [];
      const slot = type === "Weapon" ? "weapon" : armorSlots.get(String(row.armorType));
      if (!slot || !grades.includes(row.itemGrade as Grade)) throw new Error(`Unexpected slot or grade in ${table}: ${codeOf(row)}.`);
      const item: Item = { ...named(row, "Item"), slot, grade: row.itemGrade as Grade };
      if (item.grade === "Legend") {
        const recipeIds = [row.makeMaterial1, row.makeMaterial2].filter((value): value is number => typeof value === "number" && value > 0);
        const materialName = (id: number) => names.get(`Item/Name/${id}`) ?? `재료 #${id}`;
        item.recipe = recipeIds.map(materialName);
        item.rareMaterials = recipeIds.filter(id => rareMaterialIds.has(id)).map(materialName);
        item.uniqueStats = Object.entries(uniqueOptions).flatMap(([field, [label, unit]]) => {
          const value = row[field];
          if (typeof value !== "number" || value === 0) return [];
          const amount = Number((unit === "%" ? value * 100 : value).toFixed(2));
          return [`${label} ${amount > 0 ? "+" : ""}${amount}${unit}`];
        });
        item.specialAbility = verifiedItemEffects.get(item.name);
      }
      if (type === "Weapon") {
        if (typeof row.weaponType !== "string" || !row.weaponType || row.weaponType === "None") return [];
        item.weaponType = row.weaponType;
      }
      switch (row.itemUsableType) {
        case "Only":
        case "ONLY":
          item.only = characterIds(row.itemUsableValueList);
          break;
        case "EXCEPT":
          item.except = characterIds(row.itemUsableValueList);
          break;
        case "ALL":
        case "WeaponTypeAvailableCharacter":
          break;
        default:
          throw new Error(`Unknown equipment eligibility for item ${item.code}.`);
      }
      return [item];
    });
  }
  const catalog: Catalog = { characters, traits, items: [...gear("ItemWeapon", "Weapon"), ...gear("ItemArmor", "Armor")] };
  for (const entries of [catalog.characters, catalog.traits, catalog.items]) {
    if (!entries.length || new Set(entries.map(entry => entry.code)).size !== entries.length) {
      throw new Error("Normalized catalog is empty or contains duplicate codes.");
    }
  }
  const directory = new URL("../src/data/", import.meta.url);
  await mkdir(directory, { recursive: true });
  const temporary = new URL(`catalog.${process.pid}.tmp`, directory);
  await writeFile(temporary, `${JSON.stringify(catalog, null, 2)}\n`, { flag: "wx" });
  await rename(temporary, new URL("catalog.json", directory));
  console.log(`Catalog written: ${characters.length} characters, ${traits.length} traits, ${catalog.items.length} items.`);
}

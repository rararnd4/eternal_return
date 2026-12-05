import { existsSync, readFileSync } from "node:fs";
import { writeCatalog } from "./normalize-data.ts";
import { resolve } from "node:path";

const API_BASE_URL = "https://open-api.bser.io/";
const API_KEY_HEADER = "x-api-key";
const MAX_429_RETRIES = 3;
const SAMPLE_SIZE = 3;

const REQUIRED_TABLES = [
  "Character",
  "CharacterMastery",
  "ItemWeapon",
  "ItemArmor",
] as const;

type ApiEnvelope = {
  code?: unknown;
  message?: unknown;
  data?: unknown;
};

type L10nPrefixSummary = {
  count: number;
  exampleKey: string;
};

function loadDotEnv(filePath = resolve(process.cwd(), ".env")): void {
  if (!existsSync(filePath)) {
    return;
  }

  const lines = readFileSync(filePath, "utf8").split(/\r?\n/u);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
    const separatorIndex = normalized.indexOf("=");
    if (separatorIndex < 1) {
      continue;
    }

    const key = normalized.slice(0, separatorIndex).trim();
    let value = normalized.slice(separatorIndex + 1).trim();

    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function parseRetryAfter(value: string | null, attempt: number): number {
  if (!value) {
    return 1_000 * 2 ** attempt;
  }

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1_000);
  }

  const retryAt = Date.parse(value);
  if (Number.isFinite(retryAt)) {
    return Math.max(0, retryAt - Date.now());
  }

  return 1_000 * 2 ** attempt;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

async function request(urlOrPath: string, apiKey: string): Promise<Response> {
  const url = new URL(urlOrPath, API_BASE_URL);
  const isOfficialApi = url.origin === new URL(API_BASE_URL).origin;
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Expected an HTTPS download URL without credentials.");
  }

  for (let attempt = 0; attempt <= MAX_429_RETRIES; attempt += 1) {
    const response = await fetch(url, {
      headers: isOfficialApi ? { [API_KEY_HEADER]: apiKey } : undefined,
      redirect: isOfficialApi ? "error" : "follow",
    });

    if (response.status !== 429) {
      if (!response.ok) {
        throw new Error(
          `Request failed: HTTP ${response.status} (${url.origin}${url.pathname})`,
        );
      }

      return response;
    }

    if (attempt === MAX_429_RETRIES) {
      throw new Error(
        `Rate limited after ${MAX_429_RETRIES + 1} attempts (${url.pathname}).`,
      );
    }

    const delay = parseRetryAfter(response.headers.get("retry-after"), attempt);
    console.warn(
      `[429] ${url.pathname}: waiting ${delay}ms before retry ${attempt + 1}/${MAX_429_RETRIES}.`,
    );
    await wait(delay);
  }

  throw new Error("Unreachable request state.");
}

async function requestEnvelope(urlOrPath: string, apiKey: string): Promise<ApiEnvelope> {
  const response = await request(urlOrPath, apiKey);
  const payload: unknown = await response.json();

  if (!payload || typeof payload !== "object" || !("data" in payload)) {
    throw new Error(`Unexpected API envelope from ${new URL(urlOrPath, API_BASE_URL).pathname}.`);
  }

  return payload as ApiEnvelope;
}

function extractTableNames(data: unknown): string[] {
  if (Array.isArray(data) && data.every((entry) => typeof entry === "string")) {
    return [...new Set(data)].sort((left, right) => left.localeCompare(right));
  }

  if (data && typeof data === "object" && !Array.isArray(data)) {
    return Object.keys(data).sort((left, right) => left.localeCompare(right));
  }

  throw new Error(
    `Unknown /v2/data/hash data shape. First values:\n${JSON.stringify(
      Array.isArray(data) ? data.slice(0, SAMPLE_SIZE) : data,
      null,
      2,
    )}`,
  );
}

function extractRows(tableName: string, data: unknown): unknown[] {
  if (!Array.isArray(data)) {
    throw new Error(
      `${tableName} data is not an array. Received:\n${JSON.stringify(data, null, 2).slice(0, 2_000)}`,
    );
  }

  return data;
}

function printTableSample(tableName: string, rows: unknown[]): void {
  console.log(`\n=== ${tableName} (${rows.length} rows; first ${Math.min(SAMPLE_SIZE, rows.length)}) ===`);
  console.log(JSON.stringify(rows.slice(0, SAMPLE_SIZE), null, 2));
}

function getL10nPath(data: unknown): string {
  if (!data || typeof data !== "object" || !("l10Path" in data)) {
    throw new Error(
      `Korean l10n response has no data.l10Path. Received:\n${JSON.stringify(data, null, 2)}`,
    );
  }

  const l10Path = (data as { l10Path?: unknown }).l10Path;
  if (typeof l10Path !== "string" || l10Path.length === 0) {
    throw new Error(`data.l10Path is not a non-empty string: ${JSON.stringify(l10Path)}`);
  }

  return l10Path;
}

function summarizeL10nPrefixes(source: string): {
  prefixes: Map<string, L10nPrefixSummary>;
  parsedLineCount: number;
  skippedLineCount: number;
} {
  const prefixes = new Map<string, L10nPrefixSummary>();
  let parsedLineCount = 0;
  let skippedLineCount = 0;

  for (const line of source.split(/\r?\n/u)) {
    if (!line.trim()) {
      continue;
    }

    const separatorIndex = line.indexOf("┃");
    if (separatorIndex <= 0) {
      skippedLineCount += 1;
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const finalSlashIndex = key.lastIndexOf("/");
    const prefix = finalSlashIndex > 0 ? key.slice(0, finalSlashIndex) : key;
    const current = prefixes.get(prefix);

    if (current) {
      current.count += 1;
    } else {
      prefixes.set(prefix, { count: 1, exampleKey: key });
    }

    parsedLineCount += 1;
  }

  return { prefixes, parsedLineCount, skippedLineCount };
}

function printL10nPrefixes(source: string): void {
  const { prefixes, parsedLineCount, skippedLineCount } = summarizeL10nPrefixes(source);
  const sortedPrefixes = [...prefixes.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  );

  console.log(
    `\n=== Korean l10n key prefixes (${sortedPrefixes.length} prefixes, ${parsedLineCount} parsed lines, ${skippedLineCount} skipped lines) ===`,
  );

  for (const [prefix, summary] of sortedPrefixes) {
    console.log(`${prefix} (${summary.count}) — e.g. ${summary.exampleKey}`);
  }
}

async function main(): Promise<void> {
  loadDotEnv();

  const apiKey = process.env.ER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "ER_API_KEY is missing. Copy .env.example to .env and set ER_API_KEY before running this script.",
    );
  }

  console.log("Fetching Eternal Return table names...");
  const hashEnvelope = await requestEnvelope("/v2/data/hash", apiKey);
  const tableNames = extractTableNames(hashEnvelope.data);
  const traitTables = tableNames.filter((tableName) =>
    tableName.toLocaleLowerCase("en-US").includes("trait"),
  );

  console.log(`Found ${tableNames.length} tables.`);
  console.log(`Trait tables: ${traitTables.length > 0 ? traitTables.join(", ") : "(none)"}`);

  const missingTables = REQUIRED_TABLES.filter((tableName) => !tableNames.includes(tableName));
  if (missingTables.length > 0) {
    console.warn(`Required tables missing from hash: ${missingTables.join(", ")}`);
  }

  const tablesToInspect = [
    ...REQUIRED_TABLES.filter((tableName) => tableNames.includes(tableName)),
    ...traitTables,
  ];

  const schema = process.argv.includes("--schema");
  const cinematicSchema = process.argv.includes("--cinematic-schema");
  if (cinematicSchema) console.log("Tables:", tableNames);
  if (cinematicSchema || process.argv.includes("--write")) tablesToInspect.push("MasteryStat", "ItemMisc");
  if (cinematicSchema) tablesToInspect.push("CharacterAttributes", "ItemSpecial", "WeaponTypeInfo", "ItemSearchOptionV2");
  const tables = new Map<string, unknown[]>();
  for (const tableName of [...new Set(tablesToInspect)]) {
    const envelope = await requestEnvelope(`/v2/data/${encodeURIComponent(tableName)}`, apiKey);
    const rows = extractRows(tableName, envelope.data);
    tables.set(tableName, rows);
    if (!schema && !cinematicSchema && !process.argv.includes("--write")) printTableSample(tableName, rows);
  }

  console.log("\nFetching Korean localization path...");
  const l10nEnvelope = await requestEnvelope("/v1/l10n/Korean", apiKey);
  const l10Path = getL10nPath(l10nEnvelope.data);
  const l10nResponse = await request(l10Path, apiKey);
  const l10nSource = await l10nResponse.text();
  if (cinematicSchema) {
    const entries = l10nSource.split(/\r?\n/u);
    const examples = entries.filter(line => /^(?:Item\/Name\/\d+┃(?:아이언 피스트|생명의 나무|운석|미스릴|포스 코어|혈액 샘플)$|.*(?:WeaponType|CharArcheType|WeaponRangeType).{0,25}┃|.*┃(?:충전[ -–:]*섬광|권총)$)/iu.test(line));
    console.log(examples.slice(0, 100));
    console.log("Named effects:", entries.filter(line => /┃.{0,50}(?:충전\s*[-–]\s*섬광|전자기 충격|기민한 대처)/u.test(line)).map(line => line.slice(0, 150)).slice(0, 55));
    const ids = examples.flatMap(line => line.match(/^Item\/Name\/(\d+)/u)?.[1] ?? []);
    for (const [table, rows] of tables) {
      if (table === "CharacterAttributes" || table === "WeaponTypeInfo" || table === "ItemSpecial") {
        console.log(table, rows.slice(0, 4));
      }
      if (table === "MasteryStat" || table === "ItemSearchOptionV2") {
        const values = rows as Record<string, unknown>[];
        if (table === "MasteryStat") {
          console.log("Mastery options", [...new Set(values.flatMap(row => [row.firstOption, row.secondOption, row.thirdOption]))]);
          console.log("Mastery labels", entries.filter(line => /┃(?:기본 공격 증폭|스킬 증폭|맞춤형 능력치)$|^.*┃혈액 샘플$/u.test(line)).slice(0, 30));
        } else {
          const tags = [...new Set(values.flatMap(row => [row.tag1, row.tag2, row.tag3]))].map(String);
          console.log("Item tags", tags);
          console.log("Tag labels", entries.filter(line => /^.*(?:Ex_|Main_).*┃/u.test(line)).slice(0, 80));
          console.log("Specific item tags", values.filter(row => ids.includes(String(row.code)) || row.tag3 !== "Ex_None").slice(0, 32));
        }
      }
      if (!table.startsWith("Item")) continue;
      const items = rows as Record<string, unknown>[];
      console.log(table, items.filter(row => ids.includes(String(row.code))).map(row => Object.fromEntries(
        Object.entries(row).filter(([, value]) => value !== 0 && value !== false && value !== ""),
      )));
    }
    console.log("Associated l10n keys", entries.filter(line => ids.some(id => new RegExp(`/${id}(?:/|┃)`, "u").test(line))).map(line => line.slice(0, 240)).slice(0, 90));
  } else if (schema) {
    const entries = l10nSource.split(/\r?\n/u);
    for (const [name, rows] of tables) {
      const firstCodes = (rows as { code: number }[]).slice(0, 3).map(row => row.code);
      console.log(name, Object.keys(rows[0] as object));
      for (const field of ["itemType", "modeType", "itemGrade", "armorType", "itemUsableType", "consumable", "showInItemBook", "traitGroup", "traitType", "active"]) {
        const values = [...new Set((rows as Record<string, unknown>[]).map(row => row[field]))].filter(value => value !== undefined);
        if (values.length) console.log(field, values);
      }
      if (name === "ItemWeapon" || name === "ItemArmor") {
        const groups = new Map<string, number>();
        for (const row of rows as Record<string, unknown>[]) {
          const key = JSON.stringify([row.modeType, row.itemUsableType, row.itemUsableValueList]);
          groups.set(key, (groups.get(key) ?? 0) + 1);
        }
        console.log("item restrictions", [...groups]);
      }
      if (name === "Trait") {
        const groups = new Map<string, number>();
        for (const row of rows as Record<string, unknown>[]) {
          if (!row.active) continue;
          const key = JSON.stringify([row.traitGroup, row.traitType]);
          groups.set(key, (groups.get(key) ?? 0) + 1);
        }
        console.log("active traits", [...groups]);
      }
      if (name !== "CharacterMastery") {
        for (const code of firstCodes) {
          const suffix = new RegExp(`(?:^|[^0-9])${code}(?:$|[^0-9])`, "u");
          console.log(code, entries.map(line => line.split("┃")[0].trim()).filter(key =>
            suffix.test(key) && (/trait|item|name|캐릭터|특성|아이템/iu.test(key)) && (code > 100 || /character/iu.test(key)),
          ).slice(0, 22));
        }
      }
    }
  } else if (process.argv.includes("--write")) {
    await writeCatalog(tables, traitTables, l10nSource);
  } else {
    printL10nPrefixes(l10nSource);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\nData inspection failed:\n${message}`);
  process.exitCode = 1;
});

// Validates everything in content/ before dev/deploy: `npm run check`.
import { readFileSync, existsSync } from "node:fs";
import { PARTS, parseParts, parseLextale, checkSettings, checkChests, checkCheers } from "../src/content.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const readJson = (p) => {
  try {
    return JSON.parse(read(p));
  } catch (e) {
    console.error(`✗ ${p} is not valid JSON: ${e.message}`);
    process.exit(1);
  }
};

const { items, errors } = parseParts(PARTS.map((p) => read(`content/study/${p}.tsv`)));
const lextale = parseLextale(read("content/lextale/en.tsv"));
errors.push(...lextale.errors);
const settings = readJson("content/study/settings.json");
const chests = readJson("content/motivation/chests.json");
const cheers = readJson("content/motivation/cheers.json");

errors.push(...checkSettings(settings, items.length), ...checkChests(chests), ...checkCheers(cheers));

const warnings = [];
for (const chest of chests.chests || []) {
  if (chest.at > settings.target) warnings.push(`chest "${chest.id}" unlocks at ${chest.at}, above the target of ${settings.target}`);
  for (const r of chest.rewards || []) {
    if (r.media?.src && !existsSync(new URL(`../public${r.media.src}`, import.meta.url)))
      warnings.push(`reward "${r.id}": media file public${r.media.src} does not exist yet`);
  }
}

for (const w of warnings) console.warn(`! ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`✗ ${e}`);
  process.exit(1);
}
console.log(`✓ content OK: ${items.length} items, ${lextale.items.length} LexTALE items, ${chests.chests.length} chests, ${cheers.messages.length} cheer messages`);

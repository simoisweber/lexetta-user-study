// Parsing + validation of the editable content in content/. Shared by the Worker
// and scripts/check-content.mjs, so whatever passes `npm run check` also works live.

const LOOKS = ["wood", "silver", "gold", "diamond"];
export const ANIMATIONS = ["cowboy", "rocket", "confetti", "skier", "cat", "ufo", "dino", "whale", "snackrain", "train", "disco", "balloon"];

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Locate the n-th whole-word, case-insensitive occurrence of `word` in `sentence`.
export function findWord(sentence, word, occurrence = 1) {
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?![\\p{L}\\p{N}])`, "giu");
  let m, n = 0;
  while ((m = re.exec(sentence))) {
    if (++n === occurrence) return { start: m.index, end: m.index + m[0].length };
  }
  return null;
}

// Each part file (content/study/part1.tsv, part2.tsv): header row with columns id, sentence, word and
// optionally occurrence. Ids get the part name as prefix, so the same file can be used for several parts.
export const PARTS = ["part1", "part2"];
export const PART_SIZE = 100;

export function parseParts(tsvs) {
  const errors = [];
  const parts = PARTS.map((name, i) => {
    const r = parseItems(tsvs[i], name);
    errors.push(...r.errors);
    if (r.items.length !== PART_SIZE) errors.push(`${name}.tsv: needs exactly ${PART_SIZE} items, has ${r.items.length}`);
    return r.items;
  });
  return { parts, items: parts.flat(), errors };
}

export function parseItems(tsv, part) {
  const file = `${part}.tsv`;
  const errors = [];
  const lines = tsv.replace(/^\uFEFF/, "").split(/\r?\n/);
  const header = lines[0].split("\t").map((h) => h.trim().toLowerCase());
  const col = (name) => header.indexOf(name);
  for (const need of ["id", "sentence", "word"]) {
    if (col(need) < 0) errors.push(`${file}: header is missing the "${need}" column`);
  }
  if (errors.length) return { items: [], errors };

  const items = [];
  const seen = new Set();
  lines.slice(1).forEach((line, i) => {
    if (!line.trim() || line.startsWith("#")) return;
    const cells = line.split("\t");
    const where = `${file} line ${i + 2}`;
    const id = (cells[col("id")] || "").trim();
    const sentence = (cells[col("sentence")] || "").trim();
    const word = (cells[col("word")] || "").trim();
    const occurrence = col("occurrence") >= 0 ? parseInt(cells[col("occurrence")] || "1", 10) || 1 : 1;
    if (!id || !sentence || !word) return errors.push(`${where}: id, sentence and word are required`);
    if (seen.has(id)) return errors.push(`${where}: duplicate id "${id}"`);
    const span = findWord(sentence, word, occurrence);
    if (!span) return errors.push(`${where}: "${word}" (occurrence ${occurrence}) not found in the sentence`);
    seen.add(id);
    items.push({ id: `${part}/${id}`, sentence, word, start: span.start, end: span.end });
  });
  if (!items.length) errors.push(`${file}: no items`);
  return { items, errors };
}

// content/lextale/en.tsv: the LexTALE items in their official, fixed order. Header row with columns
// item and word (1 = word, 0 = nonword); the first LEXTALE_DUMMIES rows are warm-up items that don't count.
export const LEXTALE_DUMMIES = 3;
const LEXTALE_WORDS = 40;
const LEXTALE_NONWORDS = 20;

export function parseLextale(tsv) {
  const file = "lextale/en.tsv";
  const lines = tsv.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("#"));
  const header = lines[0].split("\t").map((h) => h.trim().toLowerCase());
  if (header.indexOf("item") < 0 || header.indexOf("word") < 0) return { items: [], errors: [`${file}: header needs "item" and "word" columns`] };
  const errors = [];
  const items = lines.slice(1).map((line, idx) => {
    const cells = line.split("\t");
    const item = (cells[header.indexOf("item")] || "").trim();
    const word = (cells[header.indexOf("word")] || "").trim();
    if (!item || !["0", "1"].includes(word)) errors.push(`${file}: row ${idx + 1} needs an item and word 0 or 1`);
    return { idx, item, word: word === "1" };
  });
  const scored = items.slice(LEXTALE_DUMMIES);
  const words = scored.filter((it) => it.word).length;
  if (items.length !== LEXTALE_DUMMIES + LEXTALE_WORDS + LEXTALE_NONWORDS || words !== LEXTALE_WORDS)
    errors.push(`${file}: needs ${LEXTALE_DUMMIES} dummies, then ${LEXTALE_WORDS} words and ${LEXTALE_NONWORDS} nonwords (has ${items.length} items, ${words} scored words)`);
  return { items, errors };
}

// % correct av (Lemhöfer & Broersma, 2012): mean of % words correct and % nonwords correct, dummies excluded.
// `answers` maps item idx to true (= "yes, it's a word") or false.
export function lextaleScore(items, answers) {
  let words = 0, nonwords = 0;
  for (const it of items.slice(LEXTALE_DUMMIES)) {
    if (answers.get(it.idx) !== it.word) continue;
    if (it.word) words++;
    else nonwords++;
  }
  return Math.round(((words / LEXTALE_WORDS) * 100 + (nonwords / LEXTALE_NONWORDS) * 100) / 2 * 100) / 100;
}

export function checkSettings(s, itemCount) {
  const errors = [];
  if (!Number.isInteger(s.minimum) || s.minimum < 1) errors.push("settings.json: minimum must be a positive integer");
  if (!Number.isInteger(s.target) || s.target < s.minimum) errors.push("settings.json: target must be an integer >= minimum");
  if (itemCount < s.target) errors.push(`settings.json: target is ${s.target} but the part files only have ${itemCount} items`);
  if (!["shuffle", "fixed"].includes(s.order)) errors.push('settings.json: order must be "shuffle" or "fixed"');
  if (!Array.isArray(s.scale) || s.scale.length < 2) errors.push("settings.json: scale needs at least 2 entries");
  else if (new Set(s.scale.map((x) => x.value)).size !== s.scale.length || s.scale.some((x) => !Number.isInteger(x.value)))
    errors.push("settings.json: every scale entry needs a unique integer value");
  if (!s.profile || !Array.isArray(s.profile.languages)) errors.push("settings.json: profile needs a languages list");
  if (!s.lextale || !Array.isArray(s.lextale.intro) || !s.lextale.intro.length) errors.push("settings.json: lextale needs an intro list");
  return errors;
}

export function checkChests(c) {
  const errors = [];
  const ids = new Set();
  const rewardIds = new Set();
  if (!Array.isArray(c.chests) || !c.chests.length) return ["chests.json: needs a non-empty chests list"];
  for (const chest of c.chests) {
    const where = `chests.json chest "${chest.id}"`;
    if (!chest.id || ids.has(chest.id)) errors.push(`${where}: missing or duplicate id`);
    ids.add(chest.id);
    if (!Number.isInteger(chest.at) || chest.at < 1) errors.push(`${where}: "at" must be a positive integer`);
    if (!LOOKS.includes(chest.look)) errors.push(`${where}: look must be one of ${LOOKS.join(", ")}`);
    if (!["one", "all"].includes(chest.pick)) errors.push(`${where}: pick must be "one" or "all"`);
    if (!Array.isArray(chest.rewards) || !chest.rewards.length) errors.push(`${where}: needs at least one reward`);
    for (const r of chest.rewards || []) {
      if (!r.id || rewardIds.has(r.id)) errors.push(`${where}: reward id "${r.id}" missing or used twice`);
      rewardIds.add(r.id);
      if (!r.title) errors.push(`${where}: reward "${r.id}" needs a title`);
      if (r.weight !== undefined && !(r.weight > 0)) errors.push(`${where}: reward "${r.id}" weight must be > 0`);
      if (r.media && (!["video", "image"].includes(r.media.type) || !r.media.src))
        errors.push(`${where}: reward "${r.id}" media needs type (video|image) and src`);
    }
  }
  return errors;
}

export function checkCheers(c) {
  const errors = [];
  if (!Number.isInteger(c.every) || c.every < 1) errors.push("cheers.json: every must be a positive integer");
  if (!Array.isArray(c.messages) || !c.messages.length) errors.push("cheers.json: needs at least one message");
  if (!Array.isArray(c.animations) || !c.animations.length) errors.push("cheers.json: needs at least one animation");
  for (const a of c.animations || []) {
    if (!ANIMATIONS.includes(a)) errors.push(`cheers.json: unknown animation "${a}" (available: ${ANIMATIONS.join(", ")})`);
  }
  return errors;
}

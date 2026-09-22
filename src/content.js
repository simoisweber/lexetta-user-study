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

export function checkSettings(s, itemCount) {
  const errors = [];
  if (!Number.isInteger(s.minimum) || s.minimum < 1) errors.push("settings.json: minimum must be a positive integer");
  if (!Number.isInteger(s.target) || s.target < s.minimum) errors.push("settings.json: target must be an integer >= minimum");
  if (itemCount < s.target) errors.push(`settings.json: target is ${s.target} but the part files only have ${itemCount} items`);
  if (!["shuffle", "fixed"].includes(s.order)) errors.push('settings.json: order must be "shuffle" or "fixed"');
  if (!Array.isArray(s.scale) || s.scale.length < 2) errors.push("settings.json: scale needs at least 2 entries");
  else if (new Set(s.scale.map((x) => x.value)).size !== s.scale.length || s.scale.some((x) => !Number.isInteger(x.value)))
    errors.push("settings.json: every scale entry needs a unique integer value");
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

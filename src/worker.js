import part1Tsv from "../content/study/part1.tsv";
import part2Tsv from "../content/study/part2.tsv";
import lextaleTsv from "../content/lextale/en.tsv";
import settings from "../content/study/settings.json";
import chestsConfig from "../content/motivation/chests.json";
import cheers from "../content/motivation/cheers.json";
import { parseParts, parseLextale, lextaleScore } from "./content.js";

const { parts: PARTS, items: ITEMS } = parseParts([part1Tsv, part2Tsv]);
const ITEM_BY_ID = new Map(ITEMS.map((it) => [it.id, it]));
const { items: LEXTALE } = parseLextale(lextaleTsv);
const CHESTS = [...chestsConfig.chests].sort((a, b) => a.at - b.at);
const SCALE_VALUES = new Set(settings.scale.map((s) => s.value));

const SESSION_DAYS = 180;
const PBKDF2_ITERATIONS = 100_000; // Workers' maximum for PBKDF2

// ---------- helpers ----------

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const randomHex = (bytes) => toHex(crypto.getRandomValues(new Uint8Array(bytes)));
const sha256 = async (s) => toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  return toHex(bits);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function readJson(request) {
  // Requiring a JSON content type means plain cross-site form posts can't hit the API (CSRF).
  if (!(request.headers.get("content-type") || "").includes("application/json")) {
    throw new HttpError(415, "JSON erwartet");
  }
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "Ungültiges JSON");
  }
}

function getCookie(request, name) {
  const m = (request.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
}

function sessionCookie(request, token, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

// Part 1 comes before part 2; within each part a deterministic per-user shuffle, so everyone gets
// their own order but it never changes for them.
function orderFor(userId) {
  if (settings.order === "fixed") return ITEMS;
  let seed = 0;
  for (const ch of userId) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) | 0;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return PARTS.flatMap((part) => {
    const order = [...part];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  });
}

const publicItem = (it) => it && { id: it.id, sentence: it.sentence, word: it.word, start: it.start, end: it.end };

// ---------- auth ----------

async function currentUser(request, env) {
  const token = getCookie(request, "sid");
  if (!token) return null;
  return env.DB.prepare(
    `SELECT u.id, u.username, u.consent_at, u.profile_at, u.lextale_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > datetime('now')`
  ).bind(await sha256(token)).first();
}

async function requireUser(request, env) {
  const user = await currentUser(request, env);
  if (!user) throw new HttpError(401, "Bitte meld dich an");
  return user;
}

async function startSession(request, env, userId) {
  const token = randomHex(32);
  await env.DB.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, datetime('now', ?))`)
    .bind(await sha256(token), userId, `+${SESSION_DAYS} days`).run();
  return sessionCookie(request, token, SESSION_DAYS * 86400);
}

function cleanUsername(raw) {
  const username = String(raw || "").trim().replace(/\s+/g, " ");
  if (!/^[\p{L}\p{N}_. -]{2,24}$/u.test(username)) {
    throw new HttpError(422, "Nickname: 2–24 Zeichen, erlaubt sind Buchstaben, Zahlen, Leerzeichen, Punkte, Binde- und Unterstriche");
  }
  return username;
}

async function register(request, env) {
  const body = await readJson(request);
  const username = cleanUsername(body.username);
  const password = String(body.password || "");
  if (password.length < 4) throw new HttpError(422, "Das Passwort braucht mindestens 4 Zeichen");
  if (env.INVITE_CODE && String(body.invite || "").trim().toLowerCase() !== env.INVITE_CODE.trim().toLowerCase()) {
    throw new HttpError(403, "Der Einladungscode stimmt nicht");
  }
  const id = crypto.randomUUID();
  const salt = randomHex(16);
  const pwHash = await hashPassword(password, salt);
  try {
    await env.DB.prepare(`INSERT INTO users (id, username, pw_hash, pw_salt) VALUES (?, ?, ?, ?)`)
      .bind(id, username, pwHash, salt).run();
  } catch (e) {
    if (String(e.message).includes("UNIQUE")) throw new HttpError(409, "Den Nickname gibt's schon. Wolltest du dich vielleicht anmelden?");
    throw e;
  }
  return json({ ok: true }, 200, { "set-cookie": await startSession(request, env, id) });
}

async function login(request, env) {
  const body = await readJson(request);
  const user = await env.DB.prepare(`SELECT id, pw_hash, pw_salt FROM users WHERE username = ?`)
    .bind(String(body.username || "").trim().replace(/\s+/g, " ")).first();
  // Hash even for unknown users so response time doesn't reveal which nicknames exist.
  const hash = await hashPassword(String(body.password || ""), user ? user.pw_salt : "00".repeat(16));
  if (!user || !timingSafeEqual(hash, user.pw_hash)) throw new HttpError(401, "Nickname oder Passwort stimmt nicht");
  return json({ ok: true }, 200, { "set-cookie": await startSession(request, env, user.id) });
}

async function logout(request, env) {
  const token = getCookie(request, "sid");
  if (token) await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(await sha256(token)).run();
  return json({ ok: true }, 200, { "set-cookie": sessionCookie(request, "", 0) });
}

// ---------- study ----------

async function progress(env, user) {
  const [done, opened, tickets] = await env.DB.batch([
    env.DB.prepare(`SELECT item_id FROM annotations WHERE user_id = ?`).bind(user.id),
    env.DB.prepare(`SELECT chest_id, rewards FROM chests WHERE user_id = ?`).bind(user.id),
    env.DB.prepare(`SELECT number, reward_id FROM lottery_tickets WHERE user_id = ?`).bind(user.id),
  ]);
  const doneIds = new Set(done.results.map((r) => r.item_id));
  const next = orderFor(user.id).find((it) => !doneIds.has(it.id)) || null;
  const openedMap = new Map(opened.results.map((r) => [r.chest_id, JSON.parse(r.rewards)]));
  const ticketMap = new Map(tickets.results.map((t) => [t.reward_id, t.number]));
  const count = doneIds.size;
  return {
    user: { username: user.username, consented: !!user.consent_at, profiled: !!user.profile_at, lextaleDone: !!user.lextale_at },
    count,
    total: ITEMS.length,
    next: publicItem(next),
    chests: CHESTS.map((c) => ({
      id: c.id,
      unlocked: count >= c.at,
      opened: openedMap.has(c.id),
      rewards: openedMap.has(c.id) ? openedMap.get(c.id).map((r) => presentReward(c, r, ticketMap)) : null,
    })),
  };
}

// Current wording from chests.json, falling back to the snapshot taken when the chest was opened.
function presentReward(chest, stored, ticketMap) {
  const cfg = chest.rewards.find((r) => r.id === stored.id) || stored;
  return {
    id: stored.id,
    emoji: cfg.emoji || "🎁",
    title: cfg.title,
    text: cfg.text || "",
    media: cfg.media || null,
    ticket: ticketMap.get(stored.id) ?? null,
  };
}

async function consent(request, env) {
  const user = await requireUser(request, env);
  await env.DB.prepare(`UPDATE users SET consent_at = COALESCE(consent_at, datetime('now')) WHERE id = ?`).bind(user.id).run();
  return json({ ok: true });
}

async function saveProfile(request, env) {
  const user = await requireUser(request, env);
  if (!user.consent_at) throw new HttpError(403, "Bitte stimm zuerst der Teilnahme zu");
  const body = await readJson(request);
  const age = Number(body.age);
  if (!Number.isInteger(age) || age < 16 || age > 99) throw new HttpError(422, "Bitte gib dein Alter an (16–99)");
  const language = String(body.native_language || "").trim().replace(/\s+/g, " ");
  if (language.length < 1 || language.length > 60) throw new HttpError(422, "Bitte gib deine Muttersprache an");
  await env.DB.prepare(`UPDATE users SET age = ?, native_language = ?, profile_at = datetime('now') WHERE id = ?`)
    .bind(age, language, user.id).run();
  return json(await progress(env, { ...user, profile_at: "now" }));
}

// The whole test is submitted at once and scored here, so the word/nonword key never reaches the browser.
async function submitLextale(request, env) {
  const user = await requireUser(request, env);
  if (!user.profile_at) throw new HttpError(403, "Bitte füll zuerst die Fragen zu dir aus");
  if (user.lextale_at) throw new HttpError(409, "Den Test hast du schon gemacht");
  const body = await readJson(request);
  const answers = new Map();
  const rts = new Map();
  for (const a of Array.isArray(body.answers) ? body.answers : []) {
    if (!Number.isInteger(a?.idx) || !LEXTALE[a.idx] || typeof a.answer !== "boolean") continue;
    answers.set(a.idx, a.answer);
    rts.set(a.idx, Number.isFinite(a.rt_ms) ? Math.max(0, Math.min(Math.round(a.rt_ms), 3_600_000)) : null);
  }
  if (answers.size !== LEXTALE.length) throw new HttpError(422, "Der Test ist noch nicht vollständig");
  const score = lextaleScore(LEXTALE, answers);
  await env.DB.batch([
    ...LEXTALE.map((it) => env.DB.prepare(
      `INSERT OR REPLACE INTO lextale_responses (user_id, idx, item, is_word, answer, rt_ms) VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(user.id, it.idx, it.item, it.word ? 1 : 0, answers.get(it.idx) ? 1 : 0, rts.get(it.idx))),
    env.DB.prepare(`UPDATE users SET lextale_score = ?, lextale_at = datetime('now') WHERE id = ? AND lextale_at IS NULL`)
      .bind(score, user.id),
  ]);
  return json({ score, ...(await progress(env, { ...user, lextale_at: "now" })) });
}

async function annotate(request, env) {
  const user = await requireUser(request, env);
  if (!user.lextale_at) throw new HttpError(403, "Bitte mach zuerst den kurzen Wortschatztest");
  const body = await readJson(request);
  const item = ITEM_BY_ID.get(String(body.item_id));
  if (!item) throw new HttpError(422, "Unbekannter Eintrag");
  const rating = Number(body.rating);
  if (!SCALE_VALUES.has(rating)) throw new HttpError(422, "Ungültige Bewertung");
  const rt = Number.isFinite(body.rt_ms) ? Math.max(0, Math.min(Math.round(body.rt_ms), 3_600_000)) : null;
  await env.DB.prepare(
    `INSERT INTO annotations (user_id, item_id, rating, rt_ms, sentence, word, word_start) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, item_id) DO UPDATE SET rating = excluded.rating, rt_ms = excluded.rt_ms, updated_at = datetime('now')`
  ).bind(user.id, item.id, rating, rt, item.sentence, item.word, item.start).run();
  return json(await progress(env, user));
}

// Take back the most recent answer so it can be rated again.
async function undo(request, env) {
  const user = await requireUser(request, env);
  const last = await env.DB.prepare(
    `SELECT item_id, rating FROM annotations WHERE user_id = ? ORDER BY rowid DESC LIMIT 1`
  ).bind(user.id).first();
  if (!last) throw new HttpError(409, "Da gibt's nichts zum Rückgängigmachen");
  await env.DB.prepare(`DELETE FROM annotations WHERE user_id = ? AND item_id = ?`).bind(user.id, last.item_id).run();
  const state = await progress(env, user);
  const item = ITEM_BY_ID.get(last.item_id);
  if (item) state.next = { ...publicItem(item), previous: last.rating };
  return json(state);
}

function draw(chest) {
  if (chest.pick === "all") return chest.rewards;
  const total = chest.rewards.reduce((s, r) => s + (r.weight ?? 1), 0);
  let x = (crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * total;
  for (const r of chest.rewards) {
    x -= r.weight ?? 1;
    if (x < 0) return [r];
  }
  return [chest.rewards[chest.rewards.length - 1]];
}

async function openChest(request, env, chestId) {
  const user = await requireUser(request, env);
  const chest = CHESTS.find((c) => c.id === chestId);
  if (!chest) throw new HttpError(404, "Diese Truhe gibt's nicht");
  const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM annotations WHERE user_id = ?`).bind(user.id).first();
  if (n < chest.at) throw new HttpError(403, `Bewerte noch ${chest.at - n} Wörter, dann kannst du die Truhe öffnen`);

  const snapshot = draw(chest).map((r) => ({ id: r.id, emoji: r.emoji, title: r.title, text: r.text, media: r.media, lottery: !!r.lottery }));
  // DO NOTHING keeps the first draw if the chest was already opened (e.g. double tap, second device).
  await env.DB.prepare(`INSERT INTO chests (user_id, chest_id, rewards) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`)
    .bind(user.id, chest.id, JSON.stringify(snapshot)).run();
  const row = await env.DB.prepare(`SELECT rewards FROM chests WHERE user_id = ? AND chest_id = ?`).bind(user.id, chest.id).first();
  const rewards = JSON.parse(row.rewards);
  const lottery = rewards.filter((r) => r.lottery || chest.rewards.find((c) => c.id === r.id)?.lottery);
  if (lottery.length) {
    await env.DB.batch(lottery.map((r) =>
      env.DB.prepare(`INSERT INTO lottery_tickets (user_id, chest_id, reward_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`)
        .bind(user.id, chest.id, r.id)));
  }
  const tickets = await env.DB.prepare(`SELECT number, reward_id FROM lottery_tickets WHERE user_id = ?`).bind(user.id).all();
  const ticketMap = new Map(tickets.results.map((t) => [t.reward_id, t.number]));
  return json({ id: chest.id, rewards: rewards.map((r) => presentReward(chest, r, ticketMap)) });
}

async function leaderboard(request, env) {
  await requireUser(request, env);
  if (!cheers.leaderboard) return json({ enabled: false, rows: [] });
  const { results } = await env.DB.prepare(
    `SELECT u.username, COUNT(a.item_id) AS count FROM users u JOIN annotations a ON a.user_id = u.id
     GROUP BY u.id ORDER BY count DESC, MAX(a.rowid) ASC LIMIT 20`
  ).all();
  return json({ enabled: true, rows: results });
}

function publicConfig(env) {
  return {
    title: settings.title,
    question: settings.question,
    scale: settings.scale,
    intro: settings.intro,
    consent: settings.consent,
    profile: settings.profile,
    // Items only; whether each one is a real word stays on the server.
    lextale: { lead: settings.lextale.lead, intro: settings.lextale.intro, items: LEXTALE.map((it) => it.item) },
    minimum: settings.minimum,
    target: settings.target,
    total: ITEMS.length,
    needsInvite: !!env.INVITE_CODE,
    cheers: { every: cheers.every, animations: cheers.animations, messages: cheers.messages, leaderboard: !!cheers.leaderboard },
    // Only the outside of each chest; what's inside stays on the server until it's opened.
    chests: CHESTS.map(({ id, at, name, look }) => ({ id, at, name, look })),
  };
}

// ---------- admin ----------

function requireAdmin(request, env) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : new URL(request.url).searchParams.get("token") || "";
  if (!env.ADMIN_TOKEN || !timingSafeEqual(token, env.ADMIN_TOKEN)) throw new HttpError(401, "Admin-Token erforderlich");
}

async function adminOverview(request, env) {
  requireAdmin(request, env);
  const [users, chests, tickets] = await env.DB.batch([
    env.DB.prepare(
      `SELECT u.id, u.username, u.created_at, u.consent_at, u.age, u.native_language, u.lextale_score, COUNT(a.item_id) AS count, MAX(a.updated_at) AS last_active
       FROM users u LEFT JOIN annotations a ON a.user_id = u.id GROUP BY u.id ORDER BY count DESC`
    ),
    env.DB.prepare(`SELECT user_id, chest_id, rewards, opened_at FROM chests`),
    env.DB.prepare(`SELECT number, user_id, reward_id FROM lottery_tickets ORDER BY number`),
  ]);
  const ticketsByUser = new Map();
  for (const t of tickets.results) {
    if (!ticketsByUser.has(t.user_id)) ticketsByUser.set(t.user_id, new Map());
    ticketsByUser.get(t.user_id).set(t.reward_id, t.number);
  }
  const rewardsByUser = new Map();
  for (const c of chests.results) {
    const chest = CHESTS.find((x) => x.id === c.chest_id) || { rewards: [] };
    const list = JSON.parse(c.rewards).map((r) => ({ chest: c.chest_id, opened_at: c.opened_at,
      ...presentReward(chest, r, ticketsByUser.get(c.user_id) || new Map()) }));
    rewardsByUser.set(c.user_id, [...(rewardsByUser.get(c.user_id) || []), ...list]);
  }
  return json({
    minimum: settings.minimum,
    target: settings.target,
    total: ITEMS.length,
    chests: CHESTS.map(({ id, at, name }) => ({ id, at, name })),
    users: users.results.map((u) => ({ ...u, rewards: rewardsByUser.get(u.id) || [] })),
    tickets: tickets.results.map((t) => ({ ...t, username: users.results.find((u) => u.id === t.user_id)?.username })),
  });
}

const csvCell = (v) => (v == null ? "" : /[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

async function adminCsv(request, env) {
  requireAdmin(request, env);
  const { results } = await env.DB.prepare(
    `SELECT a.user_id, u.username, u.age, u.native_language, u.lextale_score, a.item_id, a.word, a.word_start, a.sentence, a.rating, a.rt_ms, a.created_at, a.updated_at
     FROM annotations a JOIN users u ON u.id = a.user_id ORDER BY u.username, a.rowid`
  ).all();
  const cols = ["user_id", "username", "age", "native_language", "lextale_score", "item_id", "word", "word_start", "sentence", "rating", "rt_ms", "created_at", "updated_at"];
  return csvResponse("annotations", cols, results);
}

async function adminLextaleCsv(request, env) {
  requireAdmin(request, env);
  const { results } = await env.DB.prepare(
    `SELECT r.user_id, u.username, r.idx, r.item, r.is_word, r.answer, (r.is_word = r.answer) AS correct, r.rt_ms
     FROM lextale_responses r JOIN users u ON u.id = r.user_id ORDER BY u.username, r.idx`
  ).all();
  return csvResponse("lextale", ["user_id", "username", "idx", "item", "is_word", "answer", "correct", "rt_ms"], results);
}

function csvResponse(name, cols, rows) {
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n");
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}

async function adminResetPassword(request, env) {
  requireAdmin(request, env);
  const body = await readJson(request);
  const password = String(body.password || "");
  if (password.length < 4) throw new HttpError(422, "Das Passwort braucht mindestens 4 Zeichen");
  const user = await env.DB.prepare(`SELECT id FROM users WHERE username = ?`).bind(String(body.username || "").trim()).first();
  if (!user) throw new HttpError(404, "Diesen Nickname gibt's nicht");
  const salt = randomHex(16);
  await env.DB.batch([
    env.DB.prepare(`UPDATE users SET pw_hash = ?, pw_salt = ? WHERE id = ?`).bind(await hashPassword(password, salt), salt, user.id),
    env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(user.id),
  ]);
  return json({ ok: true });
}

// ---------- routing ----------

async function route(request, env) {
  const { pathname } = new URL(request.url);
  const m = request.method;
  if (m === "GET" && pathname === "/api/config") return json(publicConfig(env));
  if (m === "POST" && pathname === "/api/register") return register(request, env);
  if (m === "POST" && pathname === "/api/login") return login(request, env);
  if (m === "POST" && pathname === "/api/logout") return logout(request, env);
  if (m === "GET" && pathname === "/api/me") return json(await progress(env, await requireUser(request, env)));
  if (m === "POST" && pathname === "/api/consent") return consent(request, env);
  if (m === "POST" && pathname === "/api/profile") return saveProfile(request, env);
  if (m === "POST" && pathname === "/api/lextale") return submitLextale(request, env);
  if (m === "POST" && pathname === "/api/annotate") return annotate(request, env);
  if (m === "POST" && pathname === "/api/undo") return undo(request, env);
  if (m === "GET" && pathname === "/api/leaderboard") return leaderboard(request, env);
  const chest = pathname.match(/^\/api\/chests\/([\w-]+)\/open$/);
  if (m === "POST" && chest) return openChest(request, env, chest[1]);
  if (m === "GET" && pathname === "/api/admin/overview") return adminOverview(request, env);
  if (m === "GET" && pathname === "/api/admin/annotations.csv") return adminCsv(request, env);
  if (m === "GET" && pathname === "/api/admin/lextale.csv") return adminLextaleCsv(request, env);
  if (m === "POST" && pathname === "/api/admin/reset-password") return adminResetPassword(request, env);
  throw new HttpError(404, "Nicht gefunden");
}

export default {
  async fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await route(request, env);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Am Server ist was schiefgelaufen" }, 500);
    }
  },
};

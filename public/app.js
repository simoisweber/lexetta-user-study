// Wörterjagd: the participant-facing app. Plain JS, no build step.
// All wording for the study comes from /api/config (content/study/settings.json),
// chest names and cheer messages from content/motivation/.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $("#app");
const fx = $("#fx");

let config = null;
let me = null;

// ---------- utilities ----------

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? {} : {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Keine Verbindung. Schau, ob dein Internet geht, und probier's nochmal.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || `Da ist was schiefgelaufen (${res.status})`);
  return data;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const vibrate = (p) => { try { navigator.vibrate?.(p); } catch {} };
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function mount(tplId) {
  const node = $(`#${tplId}`).content.firstElementChild.cloneNode(true);
  app.replaceChildren(node);
  $$("[data-bind=title]", node).forEach((el) => (el.textContent = config.title));
  window.scrollTo(0, 0);
  return node;
}

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), ms);
}

function chestSvg(look, extraClass = "") {
  return `<svg class="chest look-${look} ${extraClass}" viewBox="-4 -4 128 112" aria-hidden="true">
    <ellipse cx="60" cy="102" rx="50" ry="5" fill="#000" opacity=".15"/>
    <g class="base">
      <rect x="14" y="52" width="92" height="48" rx="6" fill="var(--body)"/>
      <path d="M14 68h92M14 84h92" stroke="var(--dark)" stroke-width="2.5" opacity=".45"/>
      <rect x="26" y="52" width="10" height="48" fill="var(--band)"/>
      <rect x="84" y="52" width="10" height="48" fill="var(--band)"/>
      <rect x="14" y="52" width="92" height="48" rx="6" fill="none" stroke="var(--dark)" stroke-width="3"/>
    </g>
    <g class="lid">
      <path d="M12 54V38C12 22 30 14 60 14S108 22 108 38V54Z" fill="var(--body)"/>
      <path d="M12 38H108" stroke="var(--dark)" stroke-width="2.5" opacity=".45"/>
      <path d="M26 54V20.5Q31 18.8 36 17.8V54Z M84 54V17.8Q89 18.8 94 20.5V54Z" fill="var(--band)"/>
      <path d="M12 54V38C12 22 30 14 60 14S108 22 108 38V54Z" fill="none" stroke="var(--dark)" stroke-width="3" stroke-linejoin="round"/>
      <rect x="10" y="50" width="100" height="7" rx="3" fill="var(--dark)"/>
    </g>
    <g class="lock">
      <rect x="51" y="46" width="18" height="22" rx="4" fill="var(--lock)" stroke="var(--dark)" stroke-width="2.5"/>
      <circle cx="60" cy="55" r="3" fill="var(--dark)"/>
      <rect x="58.8" y="56" width="2.4" height="6" rx="1" fill="var(--dark)"/>
    </g>
    <path class="sparkle" d="M104 6l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/>
    <path class="sparkle" d="M8 22l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5z"/>
    <path class="sparkle" d="M112 60l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5z"/>
  </svg>`;
}

const chestCfg = (id) => config.chests.find((c) => c.id === id);
const chestState = (id) => me.chests.find((c) => c.id === id);
const unopened = () => me.chests.filter((c) => c.unlocked && !c.opened);

// ---------- boot ----------

async function boot() {
  try {
    config = await api("/api/config");
  } catch (e) {
    app.innerHTML = `<main class="screen auth"><div class="card"><p>${esc(e.message)}</p>
      <button class="btn primary big" onclick="location.reload()">Nochmal probieren</button></div></main>`;
    return;
  }
  document.title = config.title;
  try {
    me = await api("/api/me");
  } catch (e) {
    if (e.status !== 401) toast(e.message);
    return showAuth();
  }
  proceed();
}

// Every participant goes through consent, the profile questions and LexTALE once, in that order.
function proceed() {
  if (!me.user.consented) showIntro();
  else if (!me.user.profiled) showProfile();
  else if (!me.user.lextaleDone) showLextale();
  else showPlay();
}

// ---------- auth ----------

function showAuth() {
  const root = mount("tpl-auth");
  $(".auth-chests", root).innerHTML = config.chests.map((c) => chestSvg(c.look)).join("");
  const form = $(".auth-form", root);
  const invite = $(".invite", root);
  let mode = "register";

  function setMode(m) {
    mode = m;
    $$(".tab", root).forEach((t) => t.setAttribute("aria-selected", t.dataset.mode === m));
    invite.hidden = !(m === "register" && config.needsInvite);
    $(".register-only", root).hidden = m !== "register";
    form.password.autocomplete = m === "register" ? "new-password" : "current-password";
    $(".label", root).textContent = m === "register" ? "Los geht's" : "Weiterspielen";
    $(".form-error", root).textContent = "";
  }
  $$(".tab", root).forEach((t) => t.addEventListener("click", () => setMode(t.dataset.mode)));
  setMode("register");

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = $("button[type=submit]", form);
    const err = $(".form-error", root);
    err.textContent = "";
    const body = { username: form.username.value, password: form.password.value, invite: form.invite.value };
    if (!body.username.trim()) return (err.textContent = "Such dir zuerst einen Nickname aus");
    if (body.password.length < 4) return (err.textContent = "Das Passwort braucht mindestens 4 Zeichen");
    btn.disabled = true;
    const label = btn.innerHTML;
    btn.innerHTML = `<div class="spinner"></div>`;
    try {
      await api(mode === "register" ? "/api/register" : "/api/login", body);
      me = await api("/api/me");
      proceed();
    } catch (e) {
      err.textContent = e.message;
      btn.disabled = false;
      btn.innerHTML = label;
    }
  });
}

// ---------- intro ----------

function introHtml() {
  return config.intro.map((p) => `<p>${esc(p)}</p>`).join("");
}

function scaleListHtml() {
  return config.scale.map((s, i) => `<li><span class="num" style="--c: var(--s${scaleColor(i)})">${s.value}</span><span><b>${esc(s.label)}</b><small>${esc(s.hint || "")}</small></span></li>`).join("");
}

// Map scale position to one of the 5 colours, whatever the scale length.
const scaleColor = (i) => 1 + Math.round((i / Math.max(1, config.scale.length - 1)) * 4);

function showIntro() {
  const root = mount("tpl-intro");
  $(".intro-text", root).innerHTML = introHtml();
  $(".intro-chests", root).innerHTML = config.chests
    .map((c) => `<div>${chestSvg(c.look)}<small>${c.at} Wörter</small></div>`).join("");
  $(".scale-list", root).innerHTML = scaleListHtml();
  const box = $("input[name=consent]", root);
  const go = $(".go", root);
  $(".consent-text", root).textContent = config.consent;
  box.addEventListener("change", () => (go.disabled = !box.checked));
  go.addEventListener("click", async () => {
    go.disabled = true;
    try {
      await api("/api/consent", {});
      me.user.consented = true;
      proceed();
    } catch (e) {
      toast(e.message);
      go.disabled = false;
    }
  });
}

// ---------- profile ----------

function showProfile() {
  const root = mount("tpl-profile");
  $(".profile-intro", root).textContent = config.profile.intro || "";
  $("#languages", root).innerHTML = config.profile.languages.map((l) => `<option value="${esc(l)}">`).join("");
  const form = $("form", root);
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const err = $(".form-error", root);
    const age = Number(form.age.value);
    const language = form.native_language.value.trim();
    if (!Number.isInteger(age) || age < 16 || age > 99) return (err.textContent = "Bitte gib dein Alter an (16–99)");
    if (!language) return (err.textContent = "Bitte gib deine Muttersprache an");
    err.textContent = "";
    const btn = $("button[type=submit]", form);
    btn.disabled = true;
    try {
      me = await api("/api/profile", { age, native_language: language });
      proceed();
    } catch (e) {
      err.textContent = e.message;
      btn.disabled = false;
    }
  });
}

// ---------- LexTALE ----------

// Fixed order, no feedback, not speeded (the official procedure). Answers stay in memory and are sent
// once at the end, where the server scores them; reloading mid-test just starts it again.
let lextale = null; // { root, i, shownAt, answers }

function showLextale() {
  const root = mount("tpl-lextale");
  const items = config.lextale.items;
  $(".lx-lead", root).textContent = config.lextale.lead || "";
  $(".lx-instructions", root).innerHTML = config.lextale.intro.map((p) => `<p>${esc(p)}</p>`).join("");
  $(".lx-start", root).addEventListener("click", () => {
    $(".lx-intro", root).hidden = true;
    $(".lx-test", root).hidden = false;
    lextale = { root, i: 0, answers: [] };
    showLextaleItem();
  });
  $(".lx-yes", root).addEventListener("click", () => answerLextale(true));
  $(".lx-no", root).addEventListener("click", () => answerLextale(false));
  $(".lx-continue", root).addEventListener("click", () => proceed());
  $(".bar", root).setAttribute("aria-valuemax", items.length);
}

function showLextaleItem() {
  const { root, i } = lextale;
  const items = config.lextale.items;
  $(".lx-item", root).textContent = items[i];
  $(".bar-fill", root).style.width = `${(i / items.length) * 100}%`;
  $(".bar", root).setAttribute("aria-valuenow", i);
  lextale.shownAt = performance.now();
}

async function answerLextale(answer) {
  if (!lextale || lextale.busy) return;
  lextale.answers.push({ idx: lextale.i, answer, rt_ms: performance.now() - lextale.shownAt });
  vibrate(10);
  if (++lextale.i < config.lextale.items.length) return showLextaleItem();

  const { root } = lextale;
  lextale.busy = true;
  $$(".lx-buttons .btn", root).forEach((b) => (b.disabled = true));
  $(".bar-fill", root).style.width = "100%";
  try {
    const res = await api("/api/lextale", { answers: lextale.answers });
    me = res;
    lextale = null;
    $(".lx-test", root).hidden = true;
    $(".lx-done", root).hidden = false;
    $(".lx-score", root).textContent = `${res.score.toLocaleString("de")} %`;
  } catch (e) {
    if (e.status === 409) return api("/api/me").then((m) => { me = m; lextale = null; proceed(); }); // done on another device
    // Drop only the last answer, so answering it again resends everything without redoing the test.
    toast(e.message, 4000);
    lextale.busy = false;
    lextale.i--;
    lextale.answers.pop();
    $$(".lx-buttons .btn", root).forEach((b) => (b.disabled = false));
  }
}

document.addEventListener("keydown", (ev) => {
  if (!lextale || ev.repeat) return;
  const key = ev.key.toLowerCase();
  if (key === "j" || key === "y") answerLextale(true);
  else if (key === "n") answerLextale(false);
});

// ---------- play ----------

let play = null; // { root, item, shownAt, hiddenMs, hiddenSince, busy, canUndo }

document.addEventListener("visibilitychange", () => {
  if (!play) return;
  // Time spent in another app/tab doesn't count towards the response time.
  if (document.hidden) play.hiddenSince = performance.now();
  else if (play.hiddenSince != null) {
    play.hiddenMs += performance.now() - play.hiddenSince;
    play.hiddenSince = null;
  }
});

document.addEventListener("keydown", (ev) => {
  if (!play || document.querySelector(".modal, .sheet-backdrop")) return;
  const btn = $(`.rate[data-value="${ev.key}"]`, play.root);
  if (btn) btn.click();
});

function showPlay() {
  const root = mount("tpl-play");
  play = { root, item: null, busy: false, canUndo: false };
  $(".question", root).textContent = config.question;
  $(".scale", root).innerHTML = config.scale.map((s, i) => `
    <button class="rate" type="button" data-value="${s.value}" style="--c: var(--s${scaleColor(i)})">
      <span class="num">${s.value}</span>
      <span><b>${esc(s.label)}</b><small>${esc(s.hint || "")}</small></span>
    </button>`).join("");
  $$(".rate", root).forEach((b) => b.addEventListener("click", () => rate(Number(b.dataset.value), b)));
  $(".menu-btn", root).addEventListener("click", () => openSheet());
  $(".undo", root).addEventListener("click", undo);
  $(".next-chest", root).addEventListener("click", () => {
    const ready = unopened()[0];
    if (ready) openChestModal(ready.id).then(updateHud);
  });
  updateHud();
  showItem(me.next, false);

  // Chests unlocked but never opened (e.g. app closed mid-way): offer them right away.
  const ready = unopened()[0];
  if (ready) openChestModal(ready.id).then(updateHud);
}

function updateHud() {
  if (!play) return;
  const root = play.root;
  const n = me.count;
  const num = $(".count-num", root);
  if (num.textContent !== String(n)) {
    num.textContent = n;
    num.classList.remove("bump");
    void num.offsetWidth;
    num.classList.add("bump");
  }
  const next = config.chests.find((c) => c.at > n);
  const prevAt = [...config.chests].reverse().find((c) => c.at <= n)?.at ?? 0;
  let goal, from, to;
  if (next) {
    goal = `noch ${next.at - n}`;
    [from, to] = [prevAt, next.at];
  } else if (n < config.target) {
    goal = `noch ${config.target - n}`;
    [from, to] = [prevAt, config.target];
  } else {
    goal = "Bonusrunde! ✨";
    [from, to] = [0, 1];
  }
  $(".quest-goal", root).textContent = goal;
  const pct = to > from ? Math.min(100, ((n - from) / (to - from)) * 100) : 100;
  $(".bar-fill", root).style.width = `${pct}%`;
  const bar = $(".bar", root);
  bar.setAttribute("aria-valuenow", n);
  bar.setAttribute("aria-valuemax", to);

  const ready = unopened()[0];
  const icon = $(".next-chest", root);
  const shown = ready ? chestCfg(ready.id) : next;
  icon.innerHTML = shown ? chestSvg(shown.look, ready ? "" : "locked") : "";
  icon.classList.toggle("close", !!ready || (next && next.at - n <= 3));
  icon.style.cursor = ready ? "pointer" : "";
  $(".menu-btn .dot", root).hidden = !ready;
}

function showItem(item, animate = true) {
  const root = play.root;
  const card = $(".sentence-card", root);
  const sentence = $(".sentence", root);
  play.item = item;
  $$(".rate", root).forEach((b) => {
    b.disabled = !item;
    b.classList.remove("pressed", "was");
  });
  $(".undo", root).hidden = !play.canUndo;
  const prev = $(".previous", root);
  prev.hidden = true;

  if (!item) {
    sentence.innerHTML = `Du hast wirklich jedes einzelne Wort bewertet. 🤯<br>Tausend Dank!`;
    $(".question", root).textContent = "Alles erledigt";
  } else {
    sentence.replaceChildren(
      document.createTextNode(item.sentence.slice(0, item.start)),
      Object.assign(document.createElement("mark"), { textContent: item.sentence.slice(item.start, item.end) }),
      document.createTextNode(item.sentence.slice(item.end)),
    );
    if (item.previous != null) {
      const s = config.scale.find((x) => x.value === item.previous);
      prev.textContent = `Du hattest „${s ? s.label : item.previous}“ gewählt. Such dir nochmal was aus.`;
      prev.hidden = false;
      $(`.rate[data-value="${item.previous}"]`, root)?.classList.add("was");
    }
  }
  card.scrollTop = 0;
  const fade = () => card.classList.toggle("overflows", card.scrollTop + card.clientHeight < card.scrollHeight - 4);
  card.onscroll = fade;
  requestAnimationFrame(fade);
  if (animate) {
    card.classList.remove("out", "in");
    void card.offsetWidth;
    card.classList.add("in");
  }
  play.shownAt = performance.now();
  play.hiddenMs = 0;
  play.hiddenSince = document.hidden ? performance.now() : null;
}

function plusOne(btn) {
  const r = btn.getBoundingClientRect();
  const el = Object.assign(document.createElement("div"), { className: "plus-one", textContent: "+1" });
  el.style.left = `${r.right - 56}px`;
  el.style.top = `${r.top}px`;
  document.body.append(el);
  setTimeout(() => el.remove(), 900);
}

async function rate(value, btn) {
  if (!play || play.busy || !play.item) return;
  play.busy = true;
  const root = play.root;
  const item = play.item;
  const hidden = play.hiddenSince != null ? performance.now() - play.hiddenSince : 0;
  const rt = Math.round(performance.now() - play.shownAt - play.hiddenMs - hidden);
  $$(".rate", root).forEach((b) => (b.disabled = true));
  btn.classList.add("pressed");
  plusOne(btn);
  vibrate(12);

  const card = $(".sentence-card", root);
  card.classList.remove("in");
  card.classList.add("out");
  const before = me;
  try {
    const [next] = await Promise.all([api("/api/annotate", { item_id: item.id, rating: value, rt_ms: rt }), wait(200)]);
    me = next;
  } catch (e) {
    toast(e.status === 401 ? "Du wurdest abgemeldet. Bitte meld dich nochmal an." : e.message);
    if (e.status === 401) {
      play = null;
      return showAuth();
    }
    card.classList.remove("out");
    showItem(item);
    play.busy = false;
    return;
  }
  play.canUndo = true;
  updateHud();
  showItem(me.next);
  await celebrate(before, me);
  play.busy = false;
}

async function undo() {
  if (!play || play.busy) return;
  play.busy = true;
  try {
    me = await api("/api/undo", {});
    play.canUndo = false;
    updateHud();
    showItem(me.next);
  } catch (e) {
    toast(e.message);
  }
  play.busy = false;
}

// Decide what happens after an answer: chest > milestone > random cheer.
async function celebrate(before, after) {
  const newly = after.chests.filter((c) => c.unlocked && !c.opened && !before.chests.find((b) => b.id === c.id)?.unlocked);
  const crossed = (x) => before.count < x && after.count >= x;
  let big = false;
  for (const c of newly) {
    big = true;
    await openChestModal(c.id);
    updateHud();
  }
  if (crossed(config.target)) {
    await messageModal({
      emoji: "🏆",
      title: `${config.target} Wörter. Legende!`,
      body: "Du hast die ganze Jagd geschafft. Tausend Dank, das hilft mir bei meiner Bachelorarbeit wirklich enorm! Wenn du grad im Flow bist, mach gern weiter, jedes Wort zählt.",
      primary: "Weitermachen",
      secondary: "Meine Schätze anzeigen",
      onSecondary: () => openSheet("treasure"),
    });
  } else if (crossed(config.minimum)) {
    const last = config.chests[config.chests.length - 1];
    await messageModal({
      emoji: "💯",
      title: "Jetzt zählen deine Antworten!",
      body: `Du hast ${config.minimum} Wörter bewertet, damit sind deine Daten offiziell gültig für die Studie. Danke dir! ` +
        (last && last.at > after.count ? `Wenn du bis ${last.at} durchhältst, wartet die ${last.name} auf dich 👀` : ""),
      primary: "Weitermachen",
    });
  } else if (!big && after.count > before.count && after.count % config.cheers.every === 0) {
    cheer();
  }
}

// ---------- chest modal ----------

function rewardHtml(r) {
  const media = !r.media ? "" : r.media.type === "video"
    ? `<div class="media"><video src="${esc(r.media.src)}" controls playsinline preload="metadata"></video></div>`
    : `<div class="media"><img src="${esc(r.media.src)}" alt=""></div>`;
  const ticket = r.ticket != null ? `<div class="ticket">🎟️ Los Nr. ${String(r.ticket).padStart(3, "0")}</div>` : "";
  return `<div class="reward"><span class="emoji">${esc(r.emoji)}</span><h3>${esc(r.title)}</h3>
    <p>${esc(r.text)}</p>${media}${ticket}</div>`;
}

function openChestModal(chestId) {
  return new Promise((resolve) => {
    const cfg = chestCfg(chestId);
    const st = chestState(chestId);
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.innerHTML = `
      <h2>${esc(cfg.name)}${st.opened ? "" : " freigeschaltet!"}</h2>
      <p class="sub">${st.opened ? "Das war drin" : `Du hast ${cfg.at} Wörter bewertet`}</p>
      <div class="chest-stage" role="button" aria-label="Truhe öffnen">
        <div class="rays"></div>${chestSvg(cfg.look)}<div class="burst"></div>
      </div>
      <p class="tap-hint">Tipp 3× auf die Truhe, dann geht sie auf!</p>
      <div class="rewards"></div>
      <div class="actions" hidden><button class="btn primary big done" type="button">Weiter geht's</button></div>`;
    document.body.append(modal);
    const stage = $(".chest-stage", modal);
    const actions = $(".actions", modal);
    const hint = $(".tap-hint", modal);

    const close = () => {
      $$("video", modal).forEach((v) => v.pause());
      modal.remove();
      resolve();
    };
    $(".done", modal).addEventListener("click", close);

    const reveal = (rewards) => {
      stage.classList.add("open");
      hint.hidden = true;
      $(".rewards", modal).innerHTML = rewards.map(rewardHtml).join("");
      actions.hidden = false;
      const v = $("video", modal);
      if (v) v.play().catch(() => {});
    };

    if (st.opened) {
      stage.style.cursor = "default";
      reveal(st.rewards);
      return;
    }

    let taps = 0;
    let request = null;
    stage.addEventListener("click", async () => {
      if (taps >= 3) return;
      taps++;
      // Start the request on the first tap so the reveal feels instant.
      request ??= api(`/api/chests/${chestId}/open`, {});
      vibrate(taps < 3 ? 20 : [40, 40, 80]);
      if (taps < 3) {
        stage.className = `chest-stage shake-${taps}`;
        hint.textContent = taps === 1 ? "Fester!" : "Gleich hast du's!";
        return;
      }
      try {
        const res = await request;
        st.opened = true;
        st.rewards = res.rewards;
        stage.className = "chest-stage";
        confetti({ y: 0.4, count: 160 });
        reveal(res.rewards);
      } catch (e) {
        toast(e.message);
        taps = 0;
        request = null;
        hint.textContent = "Tipp 3× auf die Truhe, dann geht sie auf!";
      }
    });
  });
}

function messageModal({ emoji, title, body, primary, secondary, onSecondary }) {
  return new Promise((resolve) => {
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.innerHTML = `<div class="big-emoji">${esc(emoji)}</div><h2>${esc(title)}</h2><p class="body">${esc(body)}</p>
      <div class="actions"><button class="btn primary big p" type="button">${esc(primary)}</button>
      ${secondary ? `<button class="btn ghost s" type="button">${esc(secondary)}</button>` : ""}</div>`;
    document.body.append(modal);
    confetti({ y: 0.3, count: 200 });
    vibrate([30, 60, 30]);
    const close = () => { modal.remove(); resolve(); };
    $(".p", modal).addEventListener("click", close);
    $(".s", modal)?.addEventListener("click", () => { close(); onSecondary?.(); });
  });
}

// ---------- menu sheet ----------

function openSheet(tab = "treasure") {
  const node = $("#tpl-sheet").content.firstElementChild.cloneNode(true);
  document.body.append(node);
  $(".sheet-user", node).textContent = `Servus, ${me.user.username}! 👋`;
  const body = $(".sheet-body", node);
  const close = () => node.remove();
  node.addEventListener("click", (e) => e.target === node && close());
  $(".close", node).addEventListener("click", close);
  $(".logout", node).addEventListener("click", async () => {
    await api("/api/logout", {}).catch(() => {});
    close();
    play = null;
    me = null;
    showAuth();
  });
  const boardTab = $('[data-tab="board"]', node);
  boardTab.hidden = !config.cheers.leaderboard;

  async function show(which) {
    $$(".tab", node).forEach((t) => t.setAttribute("aria-selected", t.dataset.tab === which));
    if (which === "treasure") {
      body.innerHTML = config.chests.map((c) => {
        const st = chestState(c.id);
        const status = st.opened
          ? `Gewonnen: ${st.rewards.map((r) => esc(r.title)).join(" + ")}`
          : st.unlocked ? "Bereit! Zum Öffnen antippen 🎉"
          : `${me.count} / ${c.at} Wörter`;
        const bar = st.unlocked ? "" : `<div class="mini-bar"><i style="width:${Math.min(100, (me.count / c.at) * 100)}%"></i></div>`;
        return `<button class="chest-row ${st.unlocked && !st.opened ? "ready" : ""}" data-id="${c.id}" type="button" ${st.unlocked ? "" : "disabled"}>
          ${chestSvg(c.look, st.unlocked ? "" : "locked")}
          <span style="flex:1"><b>${esc(c.name)}</b><small>${status}</small>${bar}</span></button>`;
      }).join("");
      $$(".chest-row", body).forEach((row) => row.addEventListener("click", async () => {
        await openChestModal(row.dataset.id);
        updateHud();
        show("treasure");
      }));
    } else if (which === "board") {
      body.innerHTML = `<div class="boot" style="height:200px"><div class="spinner"></div></div>`;
      try {
        const { rows } = await api("/api/leaderboard");
        const medals = ["🥇", "🥈", "🥉"];
        body.innerHTML = rows.length ? `<ol class="board">${rows.map((r, i) => `
          <li class="${r.username === me.user.username ? "me" : ""}"><span class="rank">${medals[i] || i + 1}</span>
          <span class="name">${esc(r.username)}</span><span>${r.count}</span></li>`).join("")}</ol>`
          : `<p class="hint">Noch ist niemand da. Mach du den Anfang!</p>`;
      } catch (e) {
        body.innerHTML = `<p class="hint">${esc(e.message)}</p>`;
      }
    } else {
      body.innerHTML = `<div class="card help">${introHtml()}</div>
        <div class="card"><p class="eyebrow">Die Skala</p><ol class="scale-list">${scaleListHtml()}</ol></div>`;
    }
  }
  $$(".tab", node).forEach((t) => t.addEventListener("click", () => show(t.dataset.tab)));
  show(tab);
}

// ---------- fun: cheers ----------

let animBag = [];
let lastMsg = null;

function cheer() {
  if (!animBag.length) animBag = [...config.cheers.animations].sort(() => Math.random() - 0.5);
  const anim = animBag.pop();
  let msg;
  do msg = pick(config.cheers.messages); while (config.cheers.messages.length > 1 && msg === lastMsg);
  lastMsg = msg;
  vibrate([20, 40, 20]);
  const m = Object.assign(document.createElement("div"), { className: "cheer-msg", textContent: msg });
  fx.append(m);
  setTimeout(() => m.remove(), 2700);
  if (!reducedMotion()) (ANIMS[anim] || ANIMS.confetti)();
}

function sprite(cls, html, ms, style = {}) {
  const el = document.createElement("div");
  el.className = `sprite ${cls}`;
  el.innerHTML = html;
  Object.assign(el.style, style);
  fx.append(el);
  setTimeout(() => el.remove(), ms);
  return el;
}

// Spawn trailing particles (dust, smoke, snow) behind a moving sprite.
function trail(target, cls, emoji, every, total, offset = { x: 0, y: 0 }) {
  const start = performance.now();
  const iv = setInterval(() => {
    if (performance.now() - start > total || !target.isConnected) return clearInterval(iv);
    const r = target.getBoundingClientRect();
    sprite(cls, emoji, 1500, { left: `${r.left + offset.x}px`, top: `${r.top + offset.y}px`, bottom: "auto" });
  }, every);
}

const ANIMS = {
  cowboy() {
    const el = sprite("fx-cowboy", `<span class="lasso">Yeehaw! 🤠</span><span class="rider">🤠</span><span class="horse">🐎</span>`, 3500);
    trail(el, "fx-dust", "💨", 140, 3300, { x: 70, y: 40 });
  },
  rocket() {
    const el = sprite("fx-rocket", `<span class="body">🚀</span>`, 2700);
    trail(el, "fx-smoke", "☁️", 90, 2500, { x: 16, y: 60 });
  },
  confetti() {
    confetti({ y: 0.5, count: 220 });
  },
  skier() {
    const el = sprite("fx-skier", "⛷️", 3100);
    trail(el, "fx-snow", "❄️", 110, 3000, { x: 10, y: 40 });
  },
  cat() {
    sprite("fx-cat", `<span class="meow">miau?</span>🐈`, 4300);
  },
  ufo() {
    fx.append(Object.assign(document.createElement("div"), { className: "fx-beam" }));
    setTimeout(() => $(".fx-beam", fx)?.remove(), 3900);
    sprite("fx-cow", "🐄", 3900);
    sprite("fx-ufo", "🛸", 3900);
  },
  dino() {
    const w = innerWidth;
    [0.3, 0.62].forEach((f) => sprite("fx-cactus", "🌵", 3500, { left: `${w * f}px` }));
    sprite("fx-dino", `<span class="jump">🦖</span>`, 3500);
  },
  whale() {
    const water = Object.assign(document.createElement("div"), { className: "fx-water" });
    fx.append(water);
    setTimeout(() => water.remove(), 3500);
    sprite("fx-whale", "🐋", 3500);
    setTimeout(() => sprite("fx-splash", "💦", 1000, { right: "10px" }), 300);
    setTimeout(() => sprite("fx-splash", "💦", 1000, { left: "10px" }), 2900);
  },
  snackrain() {
    const snacks = ["🥨", "🍫", "🍪", "🧇", "🍬", "🍿", "🥤", "🍩", "🧀", "🥐"];
    for (let i = 0; i < 34; i++) {
      const dur = 1800 + Math.random() * 1400;
      sprite("fx-snack", pick(snacks), dur + 800, {
        left: `${Math.random() * 100}vw`,
        animationDuration: `${dur}ms`,
        animationDelay: `${Math.random() * 800}ms`,
      }).style.setProperty("--rot", `${(Math.random() - 0.5) * 900}deg`);
    }
  },
  train() {
    const el = sprite("fx-train", `<span class="choo">Tschu-tschu!</span>🚂🚃🚃🚃`, 3700);
    trail(el, "fx-smoke", "💨", 160, 2600, { x: 6, y: -20 });
  },
  disco() {
    const light = Object.assign(document.createElement("div"), { className: "fx-disco-light" });
    fx.append(light);
    setTimeout(() => light.remove(), 2900);
    sprite("fx-ball", "🪩", 2900);
    sprite("fx-dancer", "💃", 2900, { left: "8%" });
    sprite("fx-dancer", "🕺", 2900, { right: "8%", animationDelay: ".2s" });
  },
  balloon() {
    const colors = ["🎈", "🎈", "🎈", "🎉", "✨"];
    for (let i = 0; i < 14; i++) {
      const el = sprite("fx-balloon", pick(colors), 4200, {
        left: `${Math.random() * 90}vw`,
        animationDuration: `${2400 + Math.random() * 1500}ms`,
        animationDelay: `${Math.random() * 600}ms`,
      });
      el.style.setProperty("--dx", `${(Math.random() - 0.5) * 120}px`);
      el.style.setProperty("--rot", `${(Math.random() - 0.5) * 40}deg`);
    }
  },
};

// Minimal canvas confetti.
function confetti({ x = 0.5, y = 0.5, count = 150 } = {}) {
  if (reducedMotion()) return;
  const canvas = document.createElement("canvas");
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  // Above modals so chest openings get confetti too.
  canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:80";
  document.body.append(canvas);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const colors = ["#ff6b3d", "#ffd84d", "#2bb5a0", "#3d95c9", "#a2479e", "#ff8fb1", "#ffffff"];
  const parts = Array.from({ length: count }, () => {
    const a = Math.random() * Math.PI * 2;
    const v = 4 + Math.random() * 9;
    return {
      x: innerWidth * x, y: innerHeight * y,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 6,
      w: 6 + Math.random() * 6, h: 8 + Math.random() * 8,
      r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      c: pick(colors), life: 0,
    };
  });
  const start = performance.now();
  (function frame(t) {
    const elapsed = t - start;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.28;
      p.vx *= 0.985;
      p.vy *= 0.985;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - elapsed / 3200);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)));
      ctx.restore();
    }
    if (elapsed < 3200) requestAnimationFrame(frame);
    else canvas.remove();
  })(start);
}

boot();

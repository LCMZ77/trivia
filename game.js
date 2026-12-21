import * as LLM from "./llm.js";
import { MC, NUM } from "./questions.js";
import {
  HEX_R, PLAYER_COLORS, BASE_HP, buildRegions, hexPoints, score, isAlive, freeCandidates, attackCandidates,
  rankNum, duelOutcome, applyConquest, botAnswer, botBase, botExpand, botTarget, ownedBy
} from "./logic.js";

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rng = Math.random;

function esc(s) {
  const d = document.createElement("div");
  d.textContent = String(s);
  return d.innerHTML;
}

const SAVE_KEY = "triviador-v1";

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(SAVE_KEY)) || {};
  } catch (e) {
    return {};
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      name0: $("name0").value,
      name1: $("name1").value,
      diff: $("diff").value,
      flip: $("flip").checked,
      model: $("model").value,
      useAi: $("useAi").checked,
      aiShare: $("aiShare").value
    }));
  } catch (e) {}
}

const S = {
  players: [],
  regions: [],
  level: "mid",
  flip: true,
  useAi: false,
  aiShare: 40,
  usedMc: new Set(),
  usedNum: new Set(),
  pending: null,
  running: false
};

const EXPANSION_ROUNDS = 3;
const BATTLE_ROUNDS = 5;

function showScreen(id) {
  for (const s of ["menu", "board", "duel", "end"]) $(s).classList.toggle("hidden", s !== id);
}

function pickFromBank(kind) {
  const pool = kind === "mc" ? MC : NUM;
  const used = kind === "mc" ? S.usedMc : S.usedNum;
  let left = pool.filter((_, i) => !used.has(i));
  if (!left.length) {
    used.clear();
    left = pool.slice();
  }
  const q = left[Math.floor(rng() * left.length)];
  used.add(pool.indexOf(q));
  return q;
}

function nextQuestion(kind) {
  if (S.useAi && LLM.isReady() && rng() * 100 < S.aiShare) {
    const q = LLM.take(kind);
    if (q) return q;
  }
  return pickFromBank(kind);
}

function buildMap() {
  const svg = $("map");
  svg.innerHTML = "";
  for (const r of S.regions) {
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("class", "hexg");
    g.dataset.id = r.id;
    g.innerHTML =
      '<polygon class="hex" points="' + hexPoints(r.cx, r.cy, HEX_R - 1) + '"></polygon>' +
      '<text class="nm" x="' + r.cx + '" y="' + (r.cy + 3) + '">' + esc(r.name) + "</text>" +
      '<text class="big" x="' + r.cx + '" y="' + (r.cy - 9) + '"></text>';
    g.addEventListener("pointerup", () => onRegionTap(r.id));
    svg.appendChild(g);
  }
  paintMap();
}

function paintMap() {
  const groups = $("map").querySelectorAll(".hexg");
  groups.forEach(g => {
    const r = S.regions[Number(g.dataset.id)];
    const poly = g.querySelector("polygon");
    const nm = g.querySelector(".nm");
    const big = g.querySelector(".big");
    poly.style.fill = r.owner === null ? "#2b3957" : S.players[r.owner].hex;
    nm.setAttribute("class", "nm" + (r.owner === null ? " free" : ""));
    big.setAttribute("class", "big big");
    big.textContent = r.base ? "🏰" + "♥".repeat(r.hp) : "";
  });
}

function highlight(ids) {
  const set = new Set(ids);
  $("map").querySelectorAll(".hexg").forEach(g => {
    const id = Number(g.dataset.id);
    g.classList.toggle("pick", set.has(id));
    g.classList.toggle("dim", ids.length > 0 && !set.has(id));
  });
}

function onRegionTap(id) {
  if (!S.pending || !S.pending.cands.has(id)) return;
  const p = S.pending;
  S.pending = null;
  highlight([]);
  p.resolve(id);
}

function renderHud(activeId) {
  $("hud").innerHTML = S.players.map(p => {
    const n = ownedBy(S.regions, p.id).length;
    const out = n === 0 && S.started ? " (ieșit)" : "";
    return '<div class="chip' + (activeId === p.id ? " active" : "") + '" style="color:' + p.hex + ';border-color:' +
      (activeId === p.id ? p.hex : "var(--line)") + '"><b>' + esc(p.name) + out + "</b><span>" +
      score(S.regions, p.id) + " pct · " + n + " reg.</span></div>";
  }).join("");
}

function setBanner(text, pid) {
  const b = $("banner");
  b.textContent = text;
  b.style.borderColor = pid === undefined || pid === null ? "var(--line)" : S.players[pid].hex;
  renderHud(pid);
}

function pickRegion(p, cands, text, chooser) {
  showScreen("board");
  setBanner(text, p.id);
  highlight(cands);
  paintMap();
  if (p.bot) {
    return sleep(1100).then(() => {
      highlight([]);
      return chooser(cands);
    });
  }
  return new Promise(resolve => {
    S.pending = { cands: new Set(cands), resolve };
  });
}

function answerText(q, v) {
  if (v === null || v === undefined) return "fără răspuns";
  return q.type === "mc" ? String.fromCharCode(65 + v) + ") " + q.options[v] : String(v);
}

function askQuestion(q, participants, judge) {
  return new Promise(resolve => {
    showScreen("duel");
    $("panelB").classList.toggle("flip", S.flip);
    const started = performance.now();
    const limit = q.type === "mc" ? 15000 : 25000;
    const results = {};
    const humans = participants.filter(id => !S.players[id].bot);
    const bots = participants.filter(id => S.players[id].bot);
    bots.forEach(id => {
      results[id] = botAnswer(q, S.level, rng);
    });
    const answered = new Set();
    let finished = false;
    const buffers = { 0: "", 1: "" };
    const panels = { 0: $("panelA"), 1: $("panelB") };

    const mid = $("mid");
    mid.innerHTML =
      '<div class="cat">' + esc(q.cat) + '</div><div class="timer"><i id="tbar"></i></div><div class="small" id="midnote"></div>';
    $("midnote").textContent = bots.length ? S.players[bots[0]].name + " se gândește…" : "";

    for (const h of [0, 1]) {
      const panel = panels[h];
      const pl = S.players[h];
      const inGame = humans.includes(h);
      panel.classList.toggle("off", !inGame);
      panel.style.borderColor = inGame ? pl.hex : "var(--line)";
      let body = "";
      if (!inGame) {
        body = '<div class="state" style="margin:auto">' + (isAlive(S.regions, h) ? "Nu răspunzi la această întrebare. Privește." : "Ai ieșit din joc.") + "</div>";
      } else if (q.type === "mc") {
        body = '<div class="answers">' + q.options.map((o, i) =>
          '<button data-i="' + i + '"><b>' + String.fromCharCode(65 + i) + ".</b> " + esc(o) + "</button>").join("") + "</div>";
      } else {
        const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "✓"];
        body = '<div class="numdisp" data-disp>&nbsp;</div><div class="keypad">' +
          keys.map(k => '<button data-k="' + k + '"' + (k === "✓" ? ' class="primary"' : "") + ">" + k + "</button>").join("") + "</div>";
      }
      panel.innerHTML =
        '<div class="who" style="color:' + pl.hex + '"><span>' + esc(pl.name) + "</span><span>" +
        (q.src === "ai" ? "🤖 AI" : "") + '</span></div><div class="q">' + esc(q.q) + "</div>" + body +
        '<div class="state" data-state></div>';
      if (!inGame) continue;
      const submit = value => {
        if (finished || answered.has(h)) return;
        answered.add(h);
        results[h] = { value, time: performance.now() - started };
        panel.querySelector("[data-state]").textContent = "Răspuns trimis ✓";
        panel.querySelectorAll("button").forEach(b => (b.disabled = true));
        if (q.type === "mc") {
          const chosen = panel.querySelector('button[data-i="' + value + '"]');
          if (chosen) chosen.classList.add("chosen");
        }
        if (humans.every(x => answered.has(x))) finish();
      };
      if (q.type === "mc") {
        panel.querySelectorAll("button[data-i]").forEach(b => {
          b.addEventListener("pointerup", () => submit(Number(b.dataset.i)));
        });
      } else {
        const disp = panel.querySelector("[data-disp]");
        panel.querySelectorAll("button[data-k]").forEach(b => {
          b.addEventListener("pointerup", () => {
            const k = b.dataset.k;
            if (answered.has(h)) return;
            if (k === "⌫") buffers[h] = buffers[h].slice(0, -1);
            else if (k === "✓") {
              if (buffers[h].length) submit(Number(buffers[h]));
              return;
            } else if (buffers[h].length < 7) buffers[h] += k;
            disp.innerHTML = buffers[h] || "&nbsp;";
          });
        });
      }
    }

    const timer = setInterval(() => {
      const left = Math.max(0, 1 - (performance.now() - started) / limit);
      const bar = $("tbar");
      if (bar) {
        bar.style.width = left * 100 + "%";
        bar.style.background = left < 0.25 ? "var(--bad)" : "var(--c0)";
      }
      if (left <= 0) finish();
    }, 100);

    function finish() {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      for (const h of humans) if (!results[h]) results[h] = { value: null, time: limit };
      for (const id of participants) {
        const r = results[id];
        if (q.type === "mc") r.correct = r.value === q.correct;
      }
      const verdict = judge ? judge(results) : "";
      reveal(verdict);
    }

    function reveal(verdict) {
      const correctText = q.type === "mc" ? String.fromCharCode(65 + q.correct) + ") " + q.options[q.correct] : String(q.answer);
      let lines = "";
      if (q.type === "num") {
        const order = rankNum(results, q.answer);
        lines = order.map((o, i) =>
          '<div style="color:' + S.players[o.pid].hex + '">' + (i + 1) + ". " + esc(S.players[o.pid].name) + ": " +
          esc(answerText(q, o.value)) + (o.diff === Infinity ? "" : " (diferență " + o.diff + ")") + "</div>").join("");
      } else {
        lines = participants.map(id => {
          const r = results[id];
          return '<div style="color:' + S.players[id].hex + '">' + (r.correct ? "✓ " : "✗ ") + esc(S.players[id].name) + ": " +
            esc(answerText(q, r.value)) + "</div>";
        }).join("");
      }
      mid.innerHTML =
        '<div class="cat">' + esc(q.cat) + "</div><div><b>Răspuns corect: " + esc(correctText) + "</b></div>" +
        '<div class="res">' + lines + "</div>" +
        (verdict ? "<div><b>" + esc(verdict) + "</b></div>" : "") +
        (q.src === "ai" ? '<div class="tag">🤖 Întrebare generată de AI, poate conține greșeli.</div>' : "") +
        '<button class="primary" id="goOn">Continuă</button>';
      for (const h of humans) {
        const panel = panels[h];
        panel.querySelector("[data-state]").textContent = "";
        if (q.type === "mc") {
          panel.querySelectorAll("button[data-i]").forEach(b => {
            const i = Number(b.dataset.i);
            b.classList.remove("chosen");
            if (i === q.correct) b.classList.add("right");
            else if (results[h].value === i) b.classList.add("wrong");
          });
        } else {
          const r = results[h];
          panel.querySelector("[data-state]").textContent = r.value === null ? "Timp expirat" : "Răspunsul tău: " + r.value;
        }
      }
      $("goOn").addEventListener("pointerup", () => {
        $("mid").innerHTML = "";
        resolve(results);
      }, { once: true });
    }
  });
}

async function pickBases() {
  const order = [0, 1, 2];
  for (const id of order) {
    const p = S.players[id];
    const cands = S.regions.filter(r => r.owner === null).map(r => r.id);
    const rid = await pickRegion(p, cands, p.name + ": alege-ți baza (🏰)", c => botBase(S.regions, c, rng));
    const r = S.regions[rid];
    r.owner = id;
    r.base = true;
    r.hp = BASE_HP;
    paintMap();
    renderHud(null);
  }
}

async function expansionRound(n) {
  setBanner("Cucerire, runda " + n + " din " + EXPANSION_ROUNDS + ": întrebare cu număr", null);
  await sleep(700);
  const q = nextQuestion("num");
  const alive = S.players.filter(p => isAlive(S.regions, p.id)).map(p => p.id);
  const order = [];
  const results = await askQuestion(q, alive, res => {
    const rk = rankNum(res, q.answer);
    order.length = 0;
    rk.forEach(x => order.push(x.pid));
    return S.players[rk[0].pid].name + " alege primul";
  });
  const picks = [2, 1, 1];
  for (let i = 0; i < order.length; i++) {
    const p = S.players[order[i]];
    for (let k = 0; k < picks[i]; k++) {
      const cands = freeCandidates(S.regions, p.id);
      if (!cands.length) return;
      const rid = await pickRegion(p, cands, p.name + ": alege un teritoriu (" + (k + 1) + "/" + picks[i] + ")", c => botExpand(S.regions, c, p.id, rng));
      S.regions[rid].owner = p.id;
      paintMap();
      renderHud(null);
    }
  }
}

function aliveCount() {
  return S.players.filter(p => isAlive(S.regions, p.id)).length;
}

async function battleRound(n) {
  const order = S.players
    .filter(p => isAlive(S.regions, p.id))
    .sort((a, b) => score(S.regions, a.id) - score(S.regions, b.id));
  for (const p of order) {
    if (!isAlive(S.regions, p.id)) continue;
    const cands = attackCandidates(S.regions, p.id);
    if (!cands.length) continue;
    const tid = await pickRegion(p, cands, "Bătălia " + n + " din " + BATTLE_ROUNDS + ": " + p.name + " atacă", c => botTarget(S.regions, c, p.id, rng));
    const target = S.regions[tid];
    const def = S.players[target.owner];
    const q = nextQuestion("mc");
    let outcome = "defender";
    await askQuestion(q, [p.id, def.id], res => {
      outcome = duelOutcome(res[p.id], res[def.id]);
      return outcome === "attacker" ? p.name + " câștigă duelul" : def.name + " apără " + target.name;
    });
    if (outcome === "attacker") {
      const kind = applyConquest(S.regions, tid, p.id);
      paintMap();
      showScreen("board");
      if (kind === "hit") setBanner(p.name + " lovește baza din " + target.name + "!", p.id);
      else if (kind === "base") setBanner(p.name + " cucerește baza din " + target.name + "!", p.id);
      else setBanner(p.name + " cucerește " + target.name, p.id);
      await sleep(1600);
    } else {
      showScreen("board");
      setBanner(def.name + " a apărat " + target.name, def.id);
      await sleep(1200);
    }
    if (aliveCount() <= 1) return true;
  }
  return false;
}

function endScreen() {
  const ranking = S.players
    .map(p => ({ p, pts: score(S.regions, p.id), n: ownedBy(S.regions, p.id).length }))
    .sort((a, b) => b.pts - a.pts);
  const medals = ["🥇", "🥈", "🥉"];
  $("end").innerHTML =
    "<h2>Final</h2><div>" + esc(ranking[0].p.name) + " câștigă!</div>" +
    '<div class="pod">' + ranking.map((r, i) =>
      '<div style="border-color:' + r.p.hex + ';color:' + r.p.hex + '"><span>' + medals[i] + " " + esc(r.p.name) +
      "</span><span>" + r.pts + " pct · " + r.n + " reg.</span></div>").join("") + "</div>" +
    '<button class="primary" id="again" style="min-width:200px">Joc nou</button>';
  showScreen("end");
  $("again").addEventListener("pointerup", () => {
    S.running = false;
    showScreen("menu");
  }, { once: true });
}

async function runGame() {
  S.running = true;
  S.started = false;
  showScreen("board");
  buildMap();
  renderHud(null);
  await pickBases();
  S.started = true;
  for (let i = 1; i <= EXPANSION_ROUNDS; i++) await expansionRound(i);
  for (let i = 1; i <= BATTLE_ROUNDS; i++) {
    const over = await battleRound(i);
    if (over) break;
  }
  endScreen();
}

function startGame() {
  saveSettings();
  S.players = [
    { id: 0, name: $("name0").value.trim() || "Jucător 1", hex: PLAYER_COLORS[0], bot: false },
    { id: 1, name: $("name1").value.trim() || "Jucător 2", hex: PLAYER_COLORS[1], bot: false },
    { id: 2, name: "Robo", hex: PLAYER_COLORS[2], bot: true }
  ];
  S.regions = buildRegions();
  S.level = $("diff").value;
  S.flip = $("flip").checked;
  S.useAi = $("useAi").checked;
  S.aiShare = Number($("aiShare").value);
  LLM.setEnabled(S.useAi);
  runGame();
}

function initMenu() {
  const saved = loadSettings();
  const sel = $("model");
  sel.innerHTML = Object.keys(LLM.MODELS).map(k => '<option value="' + k + '">' + esc(LLM.MODELS[k].label) + "</option>").join("");
  if (saved.name0) $("name0").value = saved.name0;
  if (saved.name1) $("name1").value = saved.name1;
  if (saved.diff) $("diff").value = saved.diff;
  if (typeof saved.flip === "boolean") $("flip").checked = saved.flip;
  if (saved.model && LLM.MODELS[saved.model]) sel.value = saved.model;
  if (saved.aiShare) $("aiShare").value = saved.aiShare;
  $("useAi").checked = !!saved.useAi;
  $("aiShareVal").textContent = $("aiShare").value + "%";

  $("aiShare").addEventListener("input", () => {
    $("aiShareVal").textContent = $("aiShare").value + "%";
    saveSettings();
  });
  $("useAi").addEventListener("change", () => {
    LLM.setEnabled($("useAi").checked);
    saveSettings();
  });
  sel.addEventListener("change", () => {
    saveSettings();
    LLM.checkCache(sel.value);
  });
  $("loadAi").addEventListener("click", async () => {
    saveSettings();
    const ok = await LLM.loadModel(sel.value);
    if (ok) {
      $("useAi").checked = true;
      LLM.setEnabled(true);
      saveSettings();
    }
  });
  $("start").addEventListener("click", startGame);

  LLM.onChange(s => {
    const btn = $("loadAi");
    $("aiBar").style.width = (s.status === "loading" ? s.progress * 100 : s.ready ? 100 : 0) + "%";
    const loading = s.status === "loading";
    btn.disabled = loading || s.ready;
    if (s.ready) btn.textContent = "Model activ ✓";
    else if (loading) btn.textContent = s.progress < 1 ? "Se descarcă…" : "Se inițializează…";
    else if (s.cached) btn.textContent = "Pornește modelul (e deja pe telefon)";
    else btn.textContent = "Descarcă și pornește modelul AI";
    let t = "Model oprit.";
    if (loading) t = s.progress < 1 ? "Se descarcă: " + Math.round(s.progress * 100) + "%" : "Se încarcă în memorie…";
    else if (s.ready) t = "Gata ✓ Rezervă: " + s.mc + " grilă, " + s.num + " numerice. Generate: " + s.ok + " bune, " + s.bad + " respinse.";
    else if (s.status === "error") t = "Eroare: " + s.last;
    else if (s.cached) t = "Modelul este salvat pe telefon.";
    $("aiStatus").textContent = t;
  });

  LLM.checkCache(sel.value).then(cached => {
    if (cached && saved.useAi) LLM.loadModel(sel.value).then(ok => ok && LLM.setEnabled(true));
  });
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

initMenu();

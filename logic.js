export const HEX_R = 36;
export const HEX_W = Math.sqrt(3) * HEX_R;

const LAYOUT = [
  [1, 0, "Maramureș"], [2, 0, "Bucovina"], [3, 0, "Botoșani"],
  [0, 1, "Crișana"], [1, 1, "Cluj"], [2, 1, "Mureș"], [3, 1, "Neamț"], [4, 1, "Iași"],
  [0, 2, "Banat"], [1, 2, "Sibiu"], [2, 2, "Brașov"], [3, 2, "Vrancea"], [4, 2, "Galați"],
  [1, 3, "Oltenia"], [2, 3, "Muntenia"], [3, 3, "Dobrogea"]
];

export const PLAYER_COLORS = ["#38bdf8", "#fbbf24", "#f472b6"];
export const BASE_HP = 2;
export const REGION_POINTS = 100;
export const BASE_BONUS = 200;

export function buildRegions() {
  const regions = LAYOUT.map((l, id) => ({
    id,
    name: l[2],
    col: l[0],
    row: l[1],
    cx: HEX_W / 2 + l[0] * HEX_W + (l[1] % 2 ? HEX_W / 2 : 0),
    cy: HEX_R + l[1] * 1.5 * HEX_R,
    owner: null,
    base: false,
    hp: 0,
    nb: []
  }));
  for (const a of regions) {
    for (const b of regions) {
      if (a.id === b.id) continue;
      const d = Math.hypot(a.cx - b.cx, a.cy - b.cy);
      if (d < HEX_W * 1.05) a.nb.push(b.id);
    }
  }
  return regions;
}

export function hexPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = ((60 * i - 30) * Math.PI) / 180;
    pts.push((cx + r * Math.cos(a)).toFixed(1) + "," + (cy + r * Math.sin(a)).toFixed(1));
  }
  return pts.join(" ");
}

export function ownedBy(regions, pid) {
  return regions.filter(r => r.owner === pid);
}

export function score(regions, pid) {
  let s = 0;
  for (const r of regions) {
    if (r.owner !== pid) continue;
    s += REGION_POINTS;
    if (r.base) s += BASE_BONUS;
  }
  return s;
}

export function isAlive(regions, pid) {
  return regions.some(r => r.owner === pid);
}

export function freeCandidates(regions, pid) {
  const free = regions.filter(r => r.owner === null);
  const adj = free.filter(r => r.nb.some(n => regions[n].owner === pid));
  return (adj.length ? adj : free).map(r => r.id);
}

export function attackCandidates(regions, pid) {
  const out = new Set();
  for (const r of regions) {
    if (r.owner !== pid) continue;
    for (const n of r.nb) {
      const o = regions[n].owner;
      if (o !== null && o !== pid) out.add(n);
    }
  }
  return [...out];
}

export function rankNum(results, answer) {
  return Object.keys(results)
    .map(k => {
      const r = results[k];
      const diff = r.value === null || r.value === undefined ? Infinity : Math.abs(r.value - answer);
      return { pid: Number(k), value: r.value, diff, time: r.time };
    })
    .sort((a, b) => (a.diff === b.diff ? a.time - b.time : a.diff - b.diff));
}

export function duelOutcome(att, def) {
  if (att.correct && !def.correct) return "attacker";
  if (att.correct && def.correct) return att.time <= def.time ? "attacker" : "defender";
  return "defender";
}

export function applyConquest(regions, targetId, attackerId) {
  const t = regions[targetId];
  if (t.base && t.hp > 1) {
    t.hp -= 1;
    return "hit";
  }
  const wasBase = t.base;
  t.owner = attackerId;
  if (wasBase) t.hp = 1;
  return wasBase ? "base" : "taken";
}

export const BOT_LEVELS = {
  easy: { mc: 0.45, num: 0.45, speed: 1.3 },
  mid: { mc: 0.65, num: 0.2, speed: 1 },
  hard: { mc: 0.85, num: 0.07, speed: 0.75 }
};

export function botAnswer(q, level, rng) {
  const L = BOT_LEVELS[level] || BOT_LEVELS.mid;
  const time = (2500 + rng() * 6500) * L.speed;
  if (q.type === "mc") {
    if (rng() < L.mc) return { value: q.correct, time };
    const wrong = [0, 1, 2, 3].filter(i => i !== q.correct);
    return { value: wrong[Math.floor(rng() * wrong.length)], time };
  }
  const spread = Math.max(1, Math.abs(q.answer) * L.num);
  const guess = Math.round(q.answer + (rng() * 2 - 1) * spread);
  return { value: Math.max(0, guess), time };
}

export function botBase(regions, cands, rng) {
  const bases = regions.filter(r => r.base);
  let best = cands[0];
  let bestScore = -1;
  for (const id of cands) {
    const r = regions[id];
    const d = bases.length ? Math.min(...bases.map(b => Math.hypot(b.cx - r.cx, b.cy - r.cy))) : 100;
    const sc = d + rng() * 20 + r.nb.length * 4;
    if (sc > bestScore) {
      bestScore = sc;
      best = id;
    }
  }
  return best;
}

export function botExpand(regions, cands, pid, rng) {
  let best = cands[0];
  let bestScore = -1;
  for (const id of cands) {
    const r = regions[id];
    const mine = r.nb.filter(n => regions[n].owner === pid).length;
    const free = r.nb.filter(n => regions[n].owner === null).length;
    const sc = mine * 3 + free + rng() * 2;
    if (sc > bestScore) {
      bestScore = sc;
      best = id;
    }
  }
  return best;
}

export function botTarget(regions, cands, pid, rng) {
  let best = cands[0];
  let bestScore = -1;
  for (const id of cands) {
    const r = regions[id];
    const around = r.nb.filter(n => regions[n].owner === pid).length;
    const sc = (r.base ? 5 - r.hp * 2 : 1) + around * 1.5 + rng() * 3;
    if (sc > bestScore) {
      bestScore = sc;
      best = id;
    }
  }
  return best;
}

export function shuffleMc(q, rnd) {
  if (q.type !== "mc") return q;
  const idx = [0, 1, 2, 3];
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  const options = idx.map(i => q.options[i]);
  return { ...q, options, correct: idx.indexOf(q.correct) };
}

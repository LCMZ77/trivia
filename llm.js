import { Wllama } from "./vendor/wllama.js";

export const MODELS = {
  mic: {
    label: "Qwen2.5 0.5B (aprox. 490 MB, rapid)",
    url: "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf"
  },
  mare: {
    label: "Qwen2.5 1.5B (aprox. 1.1 GB, mai bun, mai lent)",
    url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf"
  }
};

const TOPICS = [
  "geografia României", "istoria României", "istoria universală", "astronomie și spațiu", "biologie și animale",
  "fizică", "chimie", "informatică și programare", "electronică", "matematică", "literatura română",
  "muzică și artă", "sport", "geografia lumii", "inventatori și invenții", "corpul uman"
];

const SYS_MC = "Ești un creator de întrebări de cultură generală în limba română. Răspunzi doar cu un obiect JSON, fără alt text. " +
  "Format: {\"q\":\"întrebarea\",\"a\":\"răspunsul corect\",\"w\":[\"greșit 1\",\"greșit 2\",\"greșit 3\"]}. " +
  "Exemplu: {\"q\":\"Care este capitala Italiei?\",\"a\":\"Roma\",\"w\":[\"Milano\",\"Napoli\",\"Torino\"]}";

const SYS_NUM = "Ești un creator de întrebări de cultură generală în limba română. Răspunzi doar cu un obiect JSON, fără alt text. " +
  "Răspunsul este un singur număr întreg. Format: {\"q\":\"întrebarea\",\"a\":număr}. " +
  "Exemplu: {\"q\":\"În ce an a început Primul Război Mondial?\",\"a\":1914}";

const state = {
  wllama: null,
  status: "idle",
  progress: 0,
  modelKey: "mic",
  ready: false,
  cached: false,
  enabled: false,
  queueMc: [],
  queueNum: [],
  seen: new Set(),
  generating: false,
  stats: { ok: 0, bad: 0, last: "" },
  listeners: new Set(),
  supported: typeof WebAssembly === "object"
};

function emit() {
  state.listeners.forEach(fn => {
    try { fn(snapshot()); } catch (e) {}
  });
}

function snapshot() {
  return {
    status: state.status,
    progress: state.progress,
    modelKey: state.modelKey,
    ready: state.ready,
    cached: state.cached,
    enabled: state.enabled,
    mc: state.queueMc.length,
    num: state.queueNum.length,
    ok: state.stats.ok,
    bad: state.stats.bad,
    last: state.stats.last
  };
}

export function onChange(fn) {
  state.listeners.add(fn);
  fn(snapshot());
  return () => state.listeners.delete(fn);
}

function getEngine() {
  if (!state.wllama) {
    const quiet = { debug() {}, log() {}, warn() {}, error() {} };
    state.wllama = new Wllama({ default: "./vendor/wllama.wasm" }, { allowOffline: true, logger: quiet });
  }
  return state.wllama;
}

export async function checkCache(modelKey) {
  state.modelKey = modelKey;
  try {
    const models = await getEngine().modelManager.getModels();
    const url = MODELS[modelKey].url;
    state.cached = models.some(m => m.url === url && m.size > 0);
  } catch (e) {
    state.cached = false;
  }
  emit();
  return state.cached;
}

export async function loadModel(modelKey) {
  if (state.status === "loading") return false;
  state.modelKey = modelKey;
  state.status = "loading";
  state.progress = 0;
  state.ready = false;
  emit();
  try {
    const engine = getEngine();
    if (engine.isModelLoaded()) await engine.exit();
    state.wllama = null;
    const fresh = getEngine();
    await fresh.loadModelFromUrl(MODELS[modelKey].url, {
      n_ctx: 1024,
      useCache: true,
      progressCallback: ({ loaded, total }) => {
        state.progress = total ? loaded / total : 0;
        emit();
      }
    });
    state.ready = true;
    state.cached = true;
    state.status = "ready";
    emit();
    pump();
    return true;
  } catch (e) {
    state.ready = false;
    state.status = "error";
    state.stats.last = String(e && e.message ? e.message : e);
    emit();
    return false;
  }
}

export function setEnabled(on) {
  state.enabled = !!on;
  emit();
  if (on) pump();
}

function extractJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    return null;
  }
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function validateMc(obj, topic) {
  if (!obj || typeof obj.q !== "string" || typeof obj.a !== "string" || !Array.isArray(obj.w)) return null;
  const q = obj.q.trim();
  const a = obj.a.trim();
  const w = obj.w.map(x => String(x).trim()).filter(x => x.length > 0);
  if (q.length < 12 || q.length > 220 || !q.endsWith("?")) return null;
  if (a.length < 1 || a.length > 70) return null;
  const set = new Set([a.toLowerCase()]);
  const wrong = [];
  for (const x of w) {
    if (x.length > 70) return null;
    if (set.has(x.toLowerCase())) continue;
    set.add(x.toLowerCase());
    wrong.push(x);
  }
  if (wrong.length < 3) return null;
  const options = shuffle([a, wrong[0], wrong[1], wrong[2]]);
  return { type: "mc", cat: topic, q, options, correct: options.indexOf(a), src: "ai" };
}

export function validateNum(obj, topic) {
  if (!obj || typeof obj.q !== "string") return null;
  const q = obj.q.trim();
  const digits = String(obj.a).replace(/[^\d-]/g, "");
  const a = typeof obj.a === "number" ? obj.a : digits.length ? Number(digits) : NaN;
  if (q.length < 12 || q.length > 220 || !q.endsWith("?")) return null;
  if (!Number.isFinite(a) || Math.abs(a) > 1e9) return null;
  return { type: "num", cat: topic, q, answer: Math.round(a), src: "ai" };
}

async function generate(kind) {
  const engine = state.wllama;
  const topic = TOPICS[Math.floor(Math.random() * TOPICS.length)];
  const user = kind === "mc"
    ? "Creează o întrebare grilă, cu un singur răspuns corect, despre: " + topic + ". Nivel: mediu."
    : "Creează o întrebare al cărei răspuns este un singur număr (an, cantitate sau măsură) despre: " + topic + ". Nivel: mediu.";
  const res = await engine.createChatCompletion({
    messages: [
      { role: "system", content: kind === "mc" ? SYS_MC : SYS_NUM },
      { role: "user", content: user }
    ],
    max_tokens: 150,
    temperature: 0.8,
    top_k: 40,
    top_p: 0.9
  });
  const text = res.choices[0].message.content || "";
  const obj = extractJson(text);
  const q = kind === "mc" ? validateMc(obj, topic) : validateNum(obj, topic);
  if (!q || state.seen.has(q.q)) {
    state.stats.bad++;
    return;
  }
  state.seen.add(q.q);
  state.stats.ok++;
  state.stats.last = q.q;
  (kind === "mc" ? state.queueMc : state.queueNum).push(q);
}

async function pump() {
  if (state.generating || !state.ready || !state.enabled) return;
  state.generating = true;
  try {
    let fails = 0;
    while (state.ready && state.enabled && fails < 8 && (state.queueMc.length < 5 || state.queueNum.length < 3)) {
      let kind = "mc";
      if (state.queueMc.length >= 5) kind = "num";
      else if (state.queueNum.length < 3 && state.queueMc.length > state.queueNum.length + 1) kind = "num";
      const before = state.stats.ok;
      try {
        await generate(kind);
      } catch (e) {
        state.stats.bad++;
        await new Promise(r => setTimeout(r, 1500));
      }
      fails = state.stats.ok > before ? 0 : fails + 1;
      emit();
    }
  } finally {
    state.generating = false;
  }
}

export function take(kind) {
  const q = kind === "mc" ? state.queueMc : state.queueNum;
  const item = q.shift() || null;
  emit();
  pump();
  return item;
}

export function available(kind) {
  return (kind === "mc" ? state.queueMc : state.queueNum).length;
}

export function isReady() {
  return state.ready && state.enabled;
}

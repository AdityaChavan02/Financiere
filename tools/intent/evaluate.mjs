/**
 * Measures how well the decision model does on phrasings it has NOT seen. Three tests:
 *   family  : whole phrasings (templates) are held out, in every language
 *   cross   : trained on English and Hinglish only, tested on Hindi and Marathi
 *   fewshot : trained on only 3 phrasings per intent and language (about twenty examples an intent), tested on the rest
 * and compares three ways of deciding: character n-gram matching (no meaning), nearest neighbour on meaning vectors,
 * and a trained layer on meaning vectors with an "I am not sure" threshold.
 *
 *   node tools/intent/evaluate.mjs <models dir> <embedding cache file>
 */
import { build } from "./generate.mjs";
import { embedder } from "./embed.mjs";
import { INTENTS } from "./catalogue.mjs";

const [modelsDir, cache] = process.argv.slice(2);
const data = build({ perTemplate: 8, seed: 7 });
console.log(`${data.length} utterances, ${INTENTS.length} intents, ${new Set(data.map((d) => d.family)).size} phrasings`);

const embed = await embedder(modelsDir, cache);
const t0 = Date.now();
for (const d of data) d.v = await embed(d.text);
embed.flush();
console.log(`embedded in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

const classes = [...new Set(data.map((d) => d.intent))];
const idx = new Map(classes.map((c, i) => [c, i]));
const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

// ---- trained layer: softmax regression on the meaning vectors
function train(rows, { epochs = 80, lr = 0.5, l2 = 1e-4, seed = 3 } = {}) {
  const D = rows[0].v.length;
  const K = classes.length;
  const W = Array.from({ length: K }, () => new Float64Array(D));
  const b = new Float64Array(K);
  let s = seed;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const order = rows.map((_, i) => i);
  for (let e = 0; e < epochs; e++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const rate = lr / (1 + e * 0.05);
    for (let o = 0; o < order.length; o += 32) {
      const gW = Array.from({ length: K }, () => new Float64Array(D));
      const gb = new Float64Array(K);
      const batch = order.slice(o, o + 32);
      for (const n of batch) {
        const r = rows[n];
        const z = W.map((w, k) => dot(w, r.v) * 20 + b[k]);
        const m = Math.max(...z);
        const ex = z.map((x) => Math.exp(x - m));
        const sum = ex.reduce((a, x) => a + x, 0);
        const y = idx.get(r.intent);
        for (let k = 0; k < K; k++) {
          const g = ex[k] / sum - (k === y ? 1 : 0);
          gb[k] += g;
          for (let d = 0; d < D; d++) gW[k][d] += g * r.v[d] * 20;
        }
      }
      for (let k = 0; k < K; k++) {
        b[k] -= (rate * gb[k]) / batch.length;
        for (let d = 0; d < D; d++) W[k][d] -= rate * (gW[k][d] / batch.length + l2 * W[k][d]);
      }
    }
  }
  return (v) => {
    const z = W.map((w, k) => dot(w, v) * 20 + b[k]);
    const m = Math.max(...z);
    const ex = z.map((x) => Math.exp(x - m));
    const sum = ex.reduce((a, x) => a + x, 0);
    const p = ex.map((x) => x / sum);
    let best = 0;
    for (let k = 1; k < K; k++) if (p[k] > p[best]) best = k;
    return { intent: classes[best], p: p[best] };
  };
}

// ---- nearest neighbour on meaning vectors
const knn = (rows) => (v) => {
  let best = null;
  let bs = -2;
  for (const r of rows) {
    const s = dot(r.v, v);
    if (s > bs) {
      bs = s;
      best = r;
    }
  }
  return { intent: best.intent, p: bs };
};

// ---- character trigrams: matches letters, not meaning
const grams = (t) => {
  const s = ` ${t.toLowerCase()} `;
  const m = new Map();
  for (let i = 0; i < s.length - 2; i++) m.set(s.slice(i, i + 3), (m.get(s.slice(i, i + 3)) ?? 0) + 1);
  return m;
};
const cos = (a, b) => {
  let d = 0;
  let na = 0;
  let nb = 0;
  for (const [k, x] of a) {
    na += x * x;
    const y = b.get(k);
    if (y) d += x * y;
  }
  for (const y of b.values()) nb += y * y;
  return d / Math.sqrt(na * nb || 1);
};
const chars = (rows) => {
  const g = rows.map((r) => ({ r, g: grams(r.text) }));
  return (_v, text) => {
    const q = grams(text);
    let best = null;
    let bs = -1;
    for (const x of g) {
      const s = cos(q, x.g);
      if (s > bs) {
        bs = s;
        best = x.r;
      }
    }
    return { intent: best.intent, p: bs };
  };
};

function score(name, decide, test) {
  let right = 0;
  let wrongAction = 0; // an action chosen where the answer was "none": the costly mistake
  const per = {};
  const answers = test.map((d) => {
    const a = decide(d.v, d.text);
    const ok = a.intent === d.intent;
    if (ok) right++;
    if (d.intent === "none" && a.intent !== "none") wrongAction++;
    per[d.lang] ??= [0, 0];
    per[d.lang][1]++;
    if (ok) per[d.lang][0]++;
    return { ...a, ok, d };
  });
  const noneTotal = test.filter((d) => d.intent === "none").length;
  const langs = Object.entries(per).map(([l, [r, n]]) => `${l} ${((100 * r) / n).toFixed(1)}%`).join("  ");
  console.log(`  ${name.padEnd(28)} ${((100 * right) / test.length).toFixed(1).padStart(5)}%   (${langs})   action-for-"none": ${wrongAction}/${noneTotal}`);
  return answers;
}

function abstain(answers) {
  // the "not sure" rule: answer only when confident, otherwise ask. Report accuracy of what is answered.
  const rows = [0.5, 0.7, 0.8, 0.9, 0.95, 0.98].map((th) => {
    const a = answers.filter((x) => x.p >= th);
    return `${th}: answers ${((100 * a.length) / answers.length).toFixed(0)}% of requests, ${a.length ? ((100 * a.filter((x) => x.ok).length) / a.length).toFixed(2) : "-"}% right`;
  });
  console.log("    when it only answers if confident enough:\n      " + rows.join("\n      "));
}

// ---- the three tests
function split(rule) {
  const train = [];
  const test = [];
  for (const d of data) (rule(d) ? test : train).push(d);
  return { train, test };
}
const templateIndex = (d) => Number(d.family.split("|")[2]);

console.log("\nTEST 1: unseen phrasings (a third of the phrasings of every intent and language held out)");
{
  const { train, test } = split((d) => templateIndex(d) % 3 === 2);
  console.log(`  train ${train.length}, test ${test.length}`);
  score("character matching", chars(train), test);
  score("meaning, nearest neighbour", knn(train), test);
  const head = train && train.length ? train : [];
  const model = train.length ? train : [];
  const m = trainWithTimer(model);
  const a = score("meaning + trained layer", m, test);
  abstain(a);
  confusions(a);
}
console.log("\nTEST 2: unseen languages (trained on English and Hinglish only, tested on Hindi and Marathi)");
{
  const { train, test } = split((d) => d.lang === "hi" || d.lang === "mr");
  console.log(`  train ${train.length}, test ${test.length}`);
  score("meaning, nearest neighbour", knn(train), test);
  const a = score("meaning + trained layer", trainWithTimer(train), test);
  abstain(a);
}
console.log("\nTEST 3: very few examples (3 phrasings per intent and language, about 20 examples an intent)");
{
  const { train, test } = split((d) => templateIndex(d) >= 3);
  console.log(`  train ${train.length}, test ${test.length}`);
  score("character matching", chars(train), test);
  score("meaning, nearest neighbour", knn(train), test);
  const a = score("meaning + trained layer", trainWithTimer(train), test);
  abstain(a);
}

function trainWithTimer(rows) {
  const t = Date.now();
  const m = train(rows);
  console.log(`    (trained in ${((Date.now() - t) / 1000).toFixed(1)} s)`);
  return m;
}
function confusions(answers) {
  const c = new Map();
  for (const x of answers) if (!x.ok) c.set(`${x.d.intent} -> ${x.intent}`, (c.get(`${x.d.intent} -> ${x.intent}`) ?? 0) + 1);
  const top = [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log("    most common mistakes: " + (top.map(([k, n]) => `${k} (${n})`).join("; ") || "none"));
}
